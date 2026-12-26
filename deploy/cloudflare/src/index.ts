import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

// Everything specific to Cloudflare lives in this folder. The Worker starts the
// containers, checks sign-in, and gives each hospital one route: to the hub.

const IDLE_MS = 10 * 60 * 1000;

/** Keeps one container running the image of the current deployment. */
abstract class ManagedContainer extends DurableObject<Env> {
  protected abstract launch(container: Container): Promise<void>;

  protected async ensureRunning(): Promise<Container> {
    const container = this.ctx.container;
    if (!container) throw new Error("no container is bound to this class");
    // Two requests arriving together must not both try to start it.
    return this.ctx.blockConcurrencyWhile(async () => {
      // Each deployment brings new keys, so a container from the last one has to go.
      if (container.running && this.ctx.storage.kv.get("version") !== this.env.VERSION.id) await container.destroy();
      if (!container.running) {
        await this.launch(container);
        this.ctx.storage.kv.put("version", this.env.VERSION.id);
      }
      await container.setInactivityTimeout(IDLE_MS);
      return container;
    });
  }
}

export class Hub extends ManagedContainer {
  protected async launch(container: Container): Promise<void> {
    const { env } = this;
    container.start({
      enableInternet: true, // to reach Postgres
      env: {
        DATABASE_URL: env.DATABASE_URL,
        HUB_PRIVATE_KEY: env.HUB_PRIVATE_KEY,
        SITES: `academic:${env.ACADEMIC_TOKEN},regional:${env.REGIONAL_TOKEN},cancer-center:${env.CANCER_CENTER_TOKEN}`,
      },
    });
    const port = container.getTcpPort(8080);
    for (let attempt = 0; attempt < 100; attempt++) {
      const ready = await port.fetch("http://hub/healthz").then((r) => r.ok, () => false);
      if (ready) return;
      await scheduler.wait(200);
    }
    throw new Error("the hub did not start; see the container logs");
  }

  override async fetch(request: Request): Promise<Response> {
    const container = await this.ensureRunning();
    return container.getTcpPort(8080).fetch(request);
  }
}

/** The only host a hospital container can reach. */
export class HubGateway extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith("/site/")) return new Response(null, { status: 404 });
    return this.env.HUB.getByName("hub").fetch(request);
  }
}

abstract class SiteContainer extends ManagedContainer {
  protected abstract readonly token: string;

  protected async launch(container: Container): Promise<void> {
    await container.interceptOutboundHttp("hub", this.ctx.exports.HubGateway);
    container.start({
      enableInternet: false,
      env: { HUB_URL: "http://hub", HUB_PUBLIC_KEY: this.env.HUB_PUBLIC_KEY, SITE_TOKEN: this.token },
    });
  }

  async wake(): Promise<void> {
    await this.ensureRunning();
  }
}

export class Academic extends SiteContainer {
  protected readonly token = this.env.ACADEMIC_TOKEN;
}
export class Regional extends SiteContainer {
  protected readonly token = this.env.REGIONAL_TOKEN;
}
export class CancerCenter extends SiteContainer {
  protected readonly token = this.env.CANCER_CENTER_TOKEN;
}

export default {
  async fetch(request, env, ctx) {
    // Set only when Cloudflare Access has signed the visitor in. Without it the
    // Worker stays shut, so forgetting to turn Access on can't expose the hub.
    if (!ctx.access) return new Response("Turn on Cloudflare Access for this Worker.", { status: 403 });
    // Hospitals use HubGateway. Their endpoints are never public.
    if (!new URL(request.url).pathname.startsWith("/api/")) return new Response(null, { status: 404 });

    // Sites sleep when idle and can't be called, so wake them when someone is here.
    ctx.waitUntil(Promise.allSettled([env.ACADEMIC, env.REGIONAL, env.CANCER_CENTER].map((s) => s.getByName("site").wake())));
    return env.HUB.getByName("hub").fetch(request);
  },
} satisfies ExportedHandler<Env>;
