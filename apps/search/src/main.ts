import { systemClock } from "@fbs/contracts";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { createSearchApp } from "./app.ts";
import { httpHubClient } from "./hub-client.ts";
import { memoryLimiter } from "./limiter.ts";
import { claude } from "./model.ts";
import { pubmed } from "./literature.ts";
import { memoryRequests } from "./requests.ts";

// Search as a process of its own, next to any hub it can reach.
const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL, HUB_URL = "http://localhost:8080", PORT = "8081" } = process.env;

// Made by `pnpm build`.
const files = new Hono().use(serveStatic({ root: `${import.meta.dirname}/../dist` }));

const app = createSearchApp({
  hub: httpHubClient((path, init) => fetch(new URL(path, HUB_URL), init)),
  model: apiKey ? claude({ apiKey, ...(baseURL && { baseURL }) }) : undefined,
  literature: pubmed(),
  clock: systemClock,
  limiter: memoryLimiter(systemClock),
  requests: memoryRequests(),
  assets: (request) => files.fetch(request),
  // For local use. A shared deployment should tell visitors apart here.
  visitor: () => "local",
});
serve({ fetch: app.fetch, port: Number(PORT) }, () => console.log(`search on http://localhost:${PORT}/`));
