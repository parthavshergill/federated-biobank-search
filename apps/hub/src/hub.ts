import { createHash, randomUUID, type KeyObject } from "node:crypto";
import {
  signTask, summarize,
  type AddOn, type Clock, type OfferedAddOn, type QueryRequest, type QueryResult, type QueryTimeline, type SignedTask,
  type SiteManifest, type SiteReply, type SiteStock, type Stock, type Trace,
} from "@fbs/contracts";
import type { Doorbell } from "./doorbell.ts";
import type { DataStore } from "./store.ts";

/** A task handed to a site that then goes quiet is offered again after this long. */
const CLAIM_MS = 10_000;
/** Pause before a task goes back to a site that said "try-again". */
const RETRY_MS = 5_000;
/** How often to look in the mailbox without a ring, for returned tasks and missed rings. */
const RECHECK_MS = 5_000;
/** A connected site calls again as soon as its held request ends, so a longer silence than this means it is gone. */
const SILENCE_MS = 10_000;

export interface HubConfig {
  store: DataStore;
  doorbell: Doorbell;
  clock: Clock;
  signingKey: KeyObject;
  /** The hospitals allowed in, as site id to token. Removing one locks it out. */
  sites: Record<string, string>;
  /** What the platform offers at extra cost, next to the hospitals' own. */
  addOns: AddOn[];
  /** How long sites have to answer before they show as "no reply". */
  deadlineSeconds: number;
  /** How long a site's request for work is held open when there is none. */
  pollSeconds: number;
}

export interface SiteStatus {
  siteId: string;
  manifest: SiteManifest;
  connected: boolean;
  /** Milliseconds since the site last called, so readers need no clock of their own. */
  lastContactMs: number;
}

/** Reads "id:token,id:token", the form both the Node and the Cloudflare hub are configured in. */
export function parseSites(text: string): Record<string, string> {
  return Object.fromEntries(text.split(",").map((entry) => {
    const [id, token] = entry.split(":");
    if (!id || !token) throw new Error("SITES must look like id:token,id:token");
    return [id, token];
  }));
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** The hub's rules, apart from HTTP and storage. */
export class Hub {
  readonly #config: HubConfig;
  readonly #siteByTokenHash: Map<string, string>;

  constructor(config: HubConfig) {
    this.#config = config;
    // Looked up by hash, so response time says nothing about how close a guess was.
    this.#siteByTokenHash = new Map(Object.entries(config.sites).map(([id, token]) => [hash(token), id]));
  }

  siteForToken(token: string): string | undefined {
    return this.#siteByTokenHash.get(hash(token));
  }

  async connect(siteId: string, manifest: SiteManifest): Promise<void> {
    await this.#config.store.saveManifest(siteId, manifest, this.#config.clock.now());
  }

  async listSites(): Promise<SiteStatus[]> {
    const { store, clock, sites, pollSeconds } = this.#config;
    const now = clock.now().getTime();
    return (await store.listSites()).filter((s) => Object.hasOwn(sites, s.siteId)).map(({ siteId, manifest, lastSeenAt }) => {
      const lastContactMs = Math.max(0, now - lastSeenAt.getTime());
      return { siteId, manifest, connected: lastContactMs <= pollSeconds * 1000 + SILENCE_MS, lastContactMs };
    });
  }

  async publishStock(siteId: string, stock: Stock | null): Promise<void> {
    await this.#config.store.saveStock(siteId, stock);
  }

  async stockVersion(siteId: string): Promise<string | null> {
    return (await this.#config.store.listStock()).find((s) => s.siteId === siteId)?.stock.version ?? null;
  }

  /** What the hospitals last published of their stock. Asks them nothing, so it works while they sleep. */
  async listStock(): Promise<SiteStock[]> {
    return (await this.#config.store.listStock()).filter((s) => Object.hasOwn(this.#config.sites, s.siteId));
  }

  /** Everything on offer at extra cost, the platform's own first. */
  async listAddOns(): Promise<OfferedAddOn[]> {
    return [
      ...this.#config.addOns.map((a) => ({ ...a, siteId: null, offeredBy: "The platform" })),
      // A manifest saved by an earlier version has no list until its site calls again.
      ...(await this.listSites()).flatMap(({ siteId, manifest }) => (manifest.addOns ?? []).map((a) => ({ ...a, siteId, offeredBy: manifest.name }))),
    ];
  }

  /** Records the question and leaves one task for every site that has connected. */
  async ask(request: QueryRequest): Promise<string> {
    const { store, doorbell, clock, deadlineSeconds } = this.#config;
    const id = randomUUID();
    const createdAt = clock.now();
    const tasks = (await this.listSites()).map(({ siteId }) =>
      ({ id: randomUUID(), siteId, retries: 0, answer: null, answeredAt: null, claimedAt: null, trace: null, tracedAt: null }));
    await store.saveQuery({ id, request, createdAt, expiresAt: new Date(createdAt.getTime() + deadlineSeconds * 1000), tasks });
    // The question is safely stored, so a bell that fails only delays the sites.
    await Promise.allSettled(tasks.map((t) => doorbell.ring(t.siteId)));
    return id;
  }

  async result(queryId: string): Promise<QueryResult | undefined> {
    const { store, clock } = this.#config;
    const [query, sites] = await Promise.all([store.getQuery(queryId), store.listSites()]);
    if (!query) return undefined;
    const names = new Map(sites.map((s) => [s.siteId, s.manifest.name]));
    const expired = query.expiresAt <= clock.now();
    const open = (retries: number) => ({
      status: retries > 0 ? (expired ? "failed" as const : "retrying" as const) : expired ? "no-reply" as const : "waiting" as const,
    });
    return summarize(queryId, query.tasks.map(({ siteId, answer, retries }) => ({
      siteId, name: names.get(siteId) ?? siteId, ...(answer ?? open(retries)),
    })));
  }

  async timeline(queryId: string): Promise<QueryTimeline | undefined> {
    const query = await this.#config.store.getQuery(queryId);
    const iso = (at: Date | null) => at && at.toISOString();
    return query && {
      askedAt: query.createdAt.toISOString(),
      sites: query.tasks.map(({ siteId, claimedAt, answeredAt, trace, tracedAt }) => ({
        siteId, claimedAt: iso(claimedAt), answeredAt: iso(answeredAt), trace, tracedAt: iso(tracedAt),
      })),
    };
  }

  /** Waits a while for work for this site, then gives up. */
  async nextTask(siteId: string, signal: AbortSignal): Promise<SignedTask | undefined> {
    const { store, doorbell, clock, signingKey, pollSeconds } = this.#config;
    const until = clock.now().getTime() + pollSeconds * 1000;
    await store.seeSite(siteId, clock.now());
    while (!signal.aborted) {
      const now = clock.now();
      const task = await store.claimTask(siteId, now, new Date(now.getTime() + CLAIM_MS));
      if (task) {
        const { id, expiresAt, request } = task;
        return signTask({ id, siteId, expiresAt: expiresAt.toISOString(), request }, signingKey);
      }
      const left = until - now.getTime();
      if (left <= 0) return undefined;
      await doorbell.wait(siteId, Math.min(left, RECHECK_MS));
    }
    return undefined;
  }

  async reply(siteId: string, taskId: string, reply: SiteReply): Promise<boolean> {
    const { store, clock } = this.#config;
    const now = clock.now();
    return reply.status === "try-again"
      ? store.releaseTask(siteId, taskId, now, new Date(now.getTime() + RETRY_MS))
      : store.saveAnswer(siteId, taskId, reply, now);
  }

  async trace(siteId: string, taskId: string, trace: Trace): Promise<boolean> {
    const about = trace.audit?.task;
    if (about && (about.id !== taskId || about.siteId !== siteId)) return false;
    return this.#config.store.saveTrace(siteId, taskId, trace, this.#config.clock.now());
  }
}
