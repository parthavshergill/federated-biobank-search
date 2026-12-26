import { createHash, randomUUID, type KeyObject } from "node:crypto";
import {
  missingCapabilities, signTask, summarize,
  type Clock, type QueryRequest, type QueryResult, type SignedTask, type SiteManifest, type SiteReply,
} from "@fbs/contracts";
import type { Doorbell } from "./doorbell.ts";
import type { ConnectedSite, DataStore } from "./store.ts";

/** A task handed to a site that then goes quiet is offered again after this long. */
const CLAIM_MS = 10_000;
/** Pause before a task goes back to a site that said "try-again". */
const RETRY_MS = 5_000;
/** How often to look in the mailbox without a ring, for returned tasks and missed rings. */
const RECHECK_MS = 5_000;

export interface HubConfig {
  store: DataStore;
  doorbell: Doorbell;
  clock: Clock;
  signingKey: KeyObject;
  /** The hospitals allowed in, as site id to token. Removing one locks it out. */
  sites: Record<string, string>;
  /** How long sites have to answer before they show as "no reply". */
  deadlineSeconds: number;
  /** How long a site's request for work is held open when there is none. */
  pollSeconds: number;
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
    await this.#config.store.saveManifest(siteId, manifest);
  }

  async listSites(): Promise<ConnectedSite[]> {
    return (await this.#config.store.listSites()).filter((s) => Object.hasOwn(this.#config.sites, s.siteId));
  }

  /** Records the question and leaves one task for every site that has connected. */
  async ask(request: QueryRequest): Promise<string> {
    const { store, doorbell, clock, deadlineSeconds } = this.#config;
    const id = randomUUID();
    const createdAt = clock.now();
    const tasks = (await this.listSites()).map(({ siteId, manifest }) => {
      // The manifest already settles some answers; don't bother the site for those.
      const missing = missingCapabilities(request.query, manifest.capabilities);
      return { id: randomUUID(), siteId, retries: 0, answer: missing.length > 0 ? { status: "cannot-answer" as const, missing } : null };
    });
    await store.saveQuery({ id, request, createdAt, expiresAt: new Date(createdAt.getTime() + deadlineSeconds * 1000), tasks });
    // The question is safely stored, so a bell that fails only delays the sites.
    await Promise.allSettled(tasks.filter((t) => !t.answer).map((t) => doorbell.ring(t.siteId)));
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

  /** Waits a while for work for this site, then gives up. */
  async nextTask(siteId: string, signal: AbortSignal): Promise<SignedTask | undefined> {
    const { store, doorbell, clock, signingKey, pollSeconds } = this.#config;
    const until = clock.now().getTime() + pollSeconds * 1000;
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
}
