import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { createPrivateKey, randomBytes, randomUUID } from "node:crypto";
import { systemClock } from "@fbs/contracts";
import { platformAddOns } from "@fbs/hub/add-ons";
import { createApp } from "@fbs/hub/app";
import { memoryDoorbell, type Doorbell } from "@fbs/hub/doorbell";
import { parseSites } from "@fbs/hub/hub";
import { createSearchApp } from "@fbs/search/app";
import { httpHubClient } from "@fbs/search/hub-client";
import { limiter, type Limiter } from "@fbs/search/limiter";
import { pubmed } from "@fbs/search/literature";
import { claude } from "@fbs/search/model";
import { d1Requests } from "./d1-requests.ts";
import { d1Store } from "./d1-store.ts";

// Everything specific to Cloudflare lives in this folder. The hub runs in the
// Worker itself, on D1. Each hospital is a container whose only way out is the hub.

const IDLE_MS = 10 * 60 * 1000;

let app: ReturnType<typeof createApp> | undefined;
const hub = (env: Env) => (app ??= createApp({
  store: d1Store(env.DB),
  doorbell: {
    ring: (siteId) => env.MAILBOX_BELL.getByName(siteId).ring(siteId),
    wait: (siteId, ms) => env.MAILBOX_BELL.getByName(siteId).wait(siteId, ms),
  },
  clock: systemClock,
  signingKey: createPrivateKey({ key: Buffer.from(env.HUB_PRIVATE_KEY, "base64"), format: "der", type: "pkcs8" }),
  sites: parseSites(env.SITES),
  addOns: platformAddOns,
  deadlineSeconds: 30,
  pollSeconds: 25,
}));

let searchApp: ReturnType<typeof createSearchApp> | undefined;
const search = (env: Env & { ANTHROPIC_API_KEY?: string }) => (searchApp ??= createSearchApp({
  hub: httpHubClient((path, init) => hub(env).request(path, init)),
  // Set by hand in the dashboard, and optional: without it the page says search is off.
  model: env.ANTHROPIC_API_KEY ? claude({ apiKey: env.ANTHROPIC_API_KEY }) : undefined,
  literature: pubmed(),
  clock: systemClock,
  limiter: { take: (visitor) => env.SEARCH_LIMIT.getByName("all").take(visitor) },
  requests: d1Requests(env.DB),
  assets: (request) => env.ASSETS.fetch(request),
  visitor: (request) => request.headers.get("cf-connecting-ip") ?? "unknown",
}));

/** A single one counts every search, so the daily cap holds across all copies of the Worker. */
export class SearchLimit extends DurableObject<Env> implements Limiter {
  readonly #limiter = limiter(systemClock, this.ctx.storage.kv);
  take(visitor: string) {
    return this.#limiter.take(visitor);
  }
}

/**
 * One per site. The question and the waiting site usually reach different copies
 * of the Worker, and this is where they meet. Kept apart from Hospital so that a
 * waiting site doesn't count as activity and keep its own container awake.
 */
export class MailboxBell extends DurableObject<Env> implements Doorbell {
  readonly #bell = memoryDoorbell(systemClock);
  ring(siteId: string): Promise<void> {
    return this.#bell.ring(siteId);
  }
  wait(siteId: string, ms: number): Promise<void> {
    return this.#bell.wait(siteId, ms);
  }
}

/** The only host a hospital container can reach. */
export class HubGateway extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith("/site/")) return new Response(null, { status: 404 });
    return hub(this.env).fetch(request);
  }
}

/** The other host a container can reach: its own hospital's audit log. Entries can be added, not read or changed. */
export class HospitalAudit extends WorkerEntrypoint<Env, { siteId: string }> {
  override async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const key = `${this.ctx.props.siteId}/${new Date().toISOString()}-${randomUUID()}.json`;
    await this.env.AUDIT.put(key, await request.text(), { httpMetadata: { contentType: "application/json" } });
    return new Response(null, { status: 204 });
  }
}

/** One hospital's container. The object's name is the site id. */
export class Hospital extends DurableObject<Env> {
  async wake(): Promise<void> {
    const { container, id, storage } = this.ctx;
    const image = container?.images[id.name!];
    const token = parseSites(this.env.SITES)[id.name!];
    if (!container || !image || !token) throw new Error(`no image or token for ${id.name}`);
    // Two requests arriving together must not both try to start it.
    await this.ctx.blockConcurrencyWhile(async () => {
      // Each deployment brings new keys, so a container from the last one has to go.
      if (container.running && storage.kv.get("version") !== this.env.VERSION.id) await container.destroy();
      if (!container.running) {
        await container.interceptOutboundHttp("hub", this.ctx.exports.HubGateway);
        await container.interceptOutboundHttp("audit", this.ctx.exports.HospitalAudit({ props: { siteId: id.name! } }));
        // Kept for good: a new secret would mean new noise, and two noisy answers say more than one.
        let noiseSecret = storage.kv.get<string>("noiseSecret");
        if (!noiseSecret) storage.kv.put("noiseSecret", noiseSecret = randomBytes(32).toString("hex"));
        container.start({
          image,
          // Two CPUs. On the quarter of one that "basic" has, a query on the largest hospital takes up to five seconds.
          instance: "standard-3",
          enableInternet: false,
          env: { HUB_URL: "http://hub", HUB_PUBLIC_KEY: this.env.HUB_PUBLIC_KEY, SITE_TOKEN: token, NOISE_SECRET: noiseSecret },
        });
        storage.kv.put("version", this.env.VERSION.id);
      }
      await container.setInactivityTimeout(IDLE_MS);
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    // ctx.access is set only when Cloudflare Access has signed the visitor in.
    // With REQUIRE_LOGIN on, forgetting to turn Access on can't expose the hub.
    if (env.REQUIRE_LOGIN && !ctx.access) return new Response("Turn on Cloudflare Access for this Worker.", { status: 403 });
    // Hospitals use HubGateway. Their endpoints are never public.
    const { pathname } = new URL(request.url);
    const forSearch = ["/", "/search", "/catalog", "/api/search", "/api/catalog"].includes(pathname) || pathname.startsWith("/catalog/") || pathname.startsWith("/assets/") || pathname.startsWith("/api/requests");
    if (pathname !== "/console" && !forSearch && !pathname.startsWith("/api/")) return new Response(null, { status: 404 });

    // Sites sleep when idle and can't be called, so wake them when someone is here. An open
    // console rereads the site list every few seconds, which must not keep them up all day.
    if (pathname !== "/api/sites") ctx.waitUntil(Promise.all(Object.keys(parseSites(env.SITES)).map((id) =>
      env.HOSPITAL.getByName(id).wake().catch((error: Error) => console.error(`${id} did not start: ${error.message}`)))));
    return (forSearch ? search(env) : hub(env)).fetch(request);
  },
} satisfies ExportedHandler<Env>;
