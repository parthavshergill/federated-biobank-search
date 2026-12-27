import { Query } from "@fbs/contracts";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { stream } from "hono/streaming";
import { z } from "zod";
import { run, search, Turn, type SearchConfig, type SearchEvent } from "./agent.ts";
import type { Limiter } from "./limiter.ts";
import { NewRequest, saveRequest, type RequestStore } from "./requests.ts";

const history = z.array(Turn).max(10);
/** For the language model. */
const Question = z.strictObject({
  question: z.string().trim().min(1).max(1_000), history,
  /** Off keeps the question away from PubMed, for a goal that is itself confidential. */
  literature: z.boolean().default(true),
});
/** To run as it is. */
const Direct = z.strictObject({ query: Query, history });

export interface SearchAppConfig extends Omit<SearchConfig, "model"> {
  /** Missing until someone sets an API key. The page then says that search is off. */
  model: SearchConfig["model"] | undefined;
  limiter: Limiter;
  requests: RequestStore;
  /** Serves the built page and its files. Whoever hosts this knows where they are. */
  assets(request: Request): Response | Promise<Response>;
  /** Who is asking, for the limiter. */
  visitor(request: Request): string;
}

/** The search page and its one endpoint, which streams a SearchEvent per line. */
export function createSearchApp({ model, limiter, visitor, requests, assets, ...config }: SearchAppConfig): Hono {
  const app = new Hono();
  app.on("GET", ["/", "/search", "/assets/*"], secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"], connectSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["data:"], baseUri: ["'none'"], frameAncestors: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"], fontSrc: ["https://fonts.gstatic.com"],
    },
  }), async (c) => {
    const { pathname, origin } = new URL(c.req.url);
    const file = await assets(new Request(new URL(pathname === "/search" ? "/" : pathname, origin), c.req.raw));
    // A copy, because the headers above can't be added to a fetched response.
    return new Response(file.body, file);
  });

  app.post("/api/search", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const ask = (body && typeof body === "object" && "query" in body ? Direct : Question).safeParse(body);
    // A page left open since before the query format changed sends queries we no longer read.
    if (ask.error?.issues.some((i) => i.path[0] === "history")) return c.json({ error: "This conversation is out of date. Please reload the page to start a new search." }, 400);
    if (!ask.success) return c.json({ error: z.prettifyError(ask.error) }, 400);
    const { data } = ask;
    let events: (signal: AbortSignal) => AsyncIterable<SearchEvent>;
    if ("query" in data) {
      // Costs nothing beyond what the hub's own public endpoint allows, so the limits below don't apply.
      events = (signal) => run(config, data.history, data.query, signal);
    } else {
      if (!model) return c.json({ error: "Search is not switched on yet." }, 503);
      const allowed = await limiter.take(visitor(c.req.raw));
      if (allowed === "slow-down") return c.json({ error: "Too many questions at once. Please wait a minute." }, 429);
      if (allowed === "day-full") return c.json({ error: "Today's limit for searches is used up. It resets at midnight UTC." }, 429);
      events = (signal) => search({ ...config, model }, data.history, data.question, data.literature, signal);
    }

    c.header("content-type", "application/x-ndjson");
    c.header("cache-control", "no-store");
    return stream(c, async (out) => {
      const gone = new AbortController();
      out.onAbort(() => gone.abort());
      const send = (event: SearchEvent) => out.write(`${JSON.stringify(event)}\n`);
      try {
        for await (const event of events(gone.signal)) await send(event);
      } catch (error) {
        if (gone.signal.aborted) return;
        console.error("search failed", error);
        await send({ type: "error", message: "The search did not finish. Please try again." });
      }
    });
  });

  app.post("/api/requests", async (c) => {
    const input = NewRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!input.success) return c.json({ error: z.prettifyError(input.error) }, 400);
    const saved = await saveRequest({ ...config, requests }, input.data);
    return typeof saved === "string" ? c.json({ error: saved }, 400) : c.json(saved, 201);
  });
  app.get("/api/requests/:reference", async (c) => {
    const found = await requests.get(c.req.param("reference"));
    return found ? c.json(found) : c.json({ error: "no such request" }, 404);
  });
  return app;
}
