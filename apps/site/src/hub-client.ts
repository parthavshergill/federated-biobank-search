import { SignedTask, type SiteManifest, type SiteReply, type Stock, type Trace } from "@fbs/contracts";

/** The site's side of the hub's mailbox. */
export interface HubClient {
  introduce(manifest: SiteManifest): Promise<void>;
  /** Waits for the next question. Undefined when none came. */
  nextTask(): Promise<SignedTask | undefined>;
  reply(taskId: string, reply: SiteReply): Promise<void>;
  sendTrace(taskId: string, trace: Trace): Promise<void>;
  /** The version of the stock summary that the hub has from this hospital. */
  stockVersion(): Promise<string | undefined>;
  /** null takes back what is there. */
  sendStock(stock: Stock | null): Promise<void>;
}

export interface HttpHubConfig {
  url: string;
  token: string;
  stop: AbortSignal;
  fetch: (url: string, init: RequestInit) => Response | Promise<Response>;
}

export function httpHubClient({ url, token, stop, fetch }: HttpHubConfig): HubClient {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(path, url).href, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.any([stop, AbortSignal.timeout(60_000)]),
    });
    if (!res.ok) throw new Error(`hub answered ${res.status} to ${method} ${path}`);
    return res;
  };
  return {
    async introduce(manifest) {
      await call("PUT", "/site/manifest", manifest);
    },
    async nextTask() {
      const res = await call("GET", "/site/tasks/next");
      return res.status === 204 ? undefined : SignedTask.parse(await res.json());
    },
    async reply(taskId, reply) {
      await call("POST", `/site/tasks/${taskId}/answer`, reply);
    },
    async sendTrace(taskId, trace) {
      await call("POST", `/site/tasks/${taskId}/trace`, trace);
    },
    async stockVersion() {
      const { version } = await (await call("GET", "/site/stock/version")).json() as { version: string | null };
      return version ?? undefined;
    },
    async sendStock(stock) {
      await call("PUT", "/site/stock", stock);
    },
  };
}
