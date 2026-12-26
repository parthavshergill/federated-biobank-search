import type { KeyObject } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { QueryRequest, signTask, SiteAnswer, SiteManifest } from "@fbs/contracts";
import { Hono } from "hono";
import { z } from "zod";
import type { HubStore } from "./store.ts";

export interface HubConfig {
  store: HubStore;
  signingKey: KeyObject;
  /** How long sites have to answer before they show as "no reply". */
  deadlineSeconds: number;
  /** How long a site's request for work is held open when there is none. */
  pollSeconds: number;
}

export function createApp({ store, signingKey, deadlineSeconds, pollSeconds }: HubConfig): Hono {
  const app = new Hono();

  // Researcher side. No sign-in yet: put it behind one before exposing it.
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/api/sites", async (c) => c.json(await store.listSites()));

  app.post("/api/queries", async (c) => {
    const request = QueryRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!request.success) return c.json({ error: z.prettifyError(request.error) }, 400);
    return c.json({ id: await store.ask(request.data, deadlineSeconds) }, 202);
  });

  app.get("/api/queries/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const result = id.success ? await store.result(id.data) : undefined;
    return result ? c.json(result) : c.json({ error: "no such query" }, 404);
  });

  // Hospital side. Sites call in; the hub never calls out.
  const site = new Hono<{ Variables: { siteId: string } }>();
  site.use(async (c, next) => {
    const token = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const siteId = token && (await store.siteForToken(token));
    if (!siteId) return c.json({ error: "unknown site token" }, 401);
    c.set("siteId", siteId);
    await next();
  });

  site.put("/manifest", async (c) => {
    await store.saveManifest(c.get("siteId"), SiteManifest.parse(await c.req.json()));
    return c.body(null, 204);
  });

  site.get("/tasks/next", async (c) => {
    const until = Date.now() + pollSeconds * 1000;
    while (!c.req.raw.signal.aborted) {
      const task = await store.claimTask(c.get("siteId"));
      if (task) return c.json(signTask(task, signingKey));
      if (Date.now() >= until) break;
      await sleep(300);
    }
    return c.body(null, 204);
  });

  site.post("/tasks/:id/answer", async (c) => {
    const accepted = await store.saveAnswer(
      c.get("siteId"), z.uuid().parse(c.req.param("id")), SiteAnswer.parse(await c.req.json()),
    );
    return c.json({ accepted });
  });

  site.onError((error, c) => {
    if (error instanceof z.ZodError) return c.json({ error: z.prettifyError(error) }, 400);
    throw error;
  });
  app.route("/site", site);
  return app;
}
