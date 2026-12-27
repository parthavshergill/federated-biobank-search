import type { OfferedAddOn, Query, QueryResult, SiteManifest, SiteStock } from "@fbs/contracts";

/** What search needs from the hub. It is an ordinary client with no special access. */
export interface HubClient {
  /** Puts the question to every hospital and returns its id. */
  ask(query: Query): Promise<string>;
  result(id: string): Promise<QueryResult | undefined>;
  addOns(): Promise<OfferedAddOn[]>;
  sites(): Promise<{ siteId: string; manifest: SiteManifest }[]>;
  /** What the hospitals last published of their stock. */
  stock(): Promise<SiteStock[]>;
}

/** `request` takes a path, so it can be a remote hub, one in this process, or a test. */
export function httpHubClient(request: (path: string, init?: RequestInit) => Response | Promise<Response>): HubClient {
  return {
    async ask(query) {
      const res = await request("/api/queries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Hospitals see these. The researcher's own words stay here.
        body: JSON.stringify({ query, requester: "search page, not signed in", purpose: "feasibility search" }),
      });
      if (!res.ok) throw new Error(`the hub refused a question: ${res.status}`);
      return ((await res.json()) as { id: string }).id;
    },
    async result(id) {
      const res = await request(`/api/queries/${encodeURIComponent(id)}`);
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`the hub did not return a result: ${res.status}`);
      return (await res.json()) as QueryResult;
    },
    async addOns() {
      const res = await request("/api/add-ons");
      if (!res.ok) throw new Error(`the hub did not return the add-ons: ${res.status}`);
      return (await res.json()) as OfferedAddOn[];
    },
    async sites() {
      const res = await request("/api/sites");
      if (!res.ok) throw new Error(`the hub did not return the hospitals: ${res.status}`);
      return (await res.json()) as { siteId: string; manifest: SiteManifest }[];
    },
    async stock() {
      const res = await request("/api/stock");
      if (!res.ok) throw new Error(`the hub did not return the stock: ${res.status}`);
      return (await res.json()) as SiteStock[];
    },
  };
}
