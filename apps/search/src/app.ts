import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { stream } from "hono/streaming";
import { z } from "zod";
import { search, Turn, type SearchConfig, type SearchEvent } from "./agent.ts";
import type { Limiter } from "./limiter.ts";
import { page } from "./page.ts";

const Ask = z.strictObject({ question: z.string().trim().min(1).max(1_000), history: z.array(Turn).max(10) });

export interface SearchAppConfig extends Omit<SearchConfig, "model"> {
  /** Missing until someone sets an API key. The page then says that search is off. */
  model: SearchConfig["model"] | undefined;
  limiter: Limiter;
  /** Who is asking, for the limiter. */
  visitor(request: Request): string;
}

/** The search page and its one endpoint, which streams a SearchEvent per line. */
export function createSearchApp({ model, limiter, visitor, ...config }: SearchAppConfig): Hono {
  const app = new Hono();
  app.get("/search", secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"], connectSrc: ["'self'"], scriptSrc: ["'unsafe-inline'"], baseUri: ["'none'"], frameAncestors: ["'none'"],
      styleSrc: ["'unsafe-inline'", "https://fonts.googleapis.com"], fontSrc: ["https://fonts.gstatic.com"],
    },
  }), (c) => c.html(page));

  app.post("/api/search", async (c) => {
    const ask = Ask.safeParse(await c.req.json().catch(() => undefined));
    // A page left open since before the query format changed sends queries we no longer read.
    if (ask.error?.issues.some((i) => i.path[0] === "history")) return c.json({ error: "This conversation is out of date. Please reload the page to start a new search." }, 400);
    if (!ask.success) return c.json({ error: z.prettifyError(ask.error) }, 400);
    if (!model) return c.json({ error: "Search is not switched on yet." }, 503);
    const allowed = await limiter.take(visitor(c.req.raw));
    if (allowed === "slow-down") return c.json({ error: "Too many questions at once. Please wait a minute." }, 429);
    if (allowed === "day-full") return c.json({ error: "Today's limit for searches is used up. It resets at midnight UTC." }, 429);

    c.header("content-type", "application/x-ndjson");
    c.header("cache-control", "no-store");
    return stream(c, async (out) => {
      const gone = new AbortController();
      out.onAbort(() => gone.abort());
      const send = (event: SearchEvent) => out.write(`${JSON.stringify(event)}\n`);
      try {
        for await (const event of search({ ...config, model }, ask.data.history, ask.data.question, gone.signal)) await send(event);
      } catch (error) {
        if (gone.signal.aborted) return;
        console.error("search failed", error);
        await send({ type: "error", message: "The search did not finish. Please try again." });
      }
    });
  });
  return app;
}
