import { QueryRequest, SiteAnswer, SiteManifest } from "@fbs/contracts";
import { Hono } from "hono";
import { z } from "zod";
import { Hub, type HubConfig } from "./hub.ts";
import { page } from "./page.ts";

/** The hub over HTTP. Runs anywhere that speaks fetch: Node, a Worker, or a test. */
export function createApp(config: HubConfig): Hono {
  const hub = new Hub(config);
  const app = new Hono();

  // Researcher side. No sign-in yet: put it behind one before exposing it.
  app.get("/", (c) => c.html(page));
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/api/sites", async (c) => c.json(await hub.listSites()));

  app.post("/api/queries", async (c) => {
    const request = QueryRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!request.success) return c.json({ error: z.prettifyError(request.error) }, 400);
    return c.json({ id: await hub.ask(request.data) }, 202);
  });

  app.get("/api/queries/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const result = id.success ? await hub.result(id.data) : undefined;
    return result ? c.json(result) : c.json({ error: "no such query" }, 404);
  });

  // Hospital side. Sites call in; the hub never calls out.
  const site = new Hono<{ Variables: { siteId: string } }>();
  site.use(async (c, next) => {
    const token = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const siteId = token && hub.siteForToken(token);
    if (!siteId) return c.json({ error: "unknown site token" }, 401);
    c.set("siteId", siteId);
    await next();
  });

  site.put("/manifest", async (c) => {
    await hub.connect(c.get("siteId"), SiteManifest.parse(await c.req.json()));
    return c.body(null, 204);
  });

  site.get("/tasks/next", async (c) => {
    const task = await hub.nextTask(c.get("siteId"), c.req.raw.signal);
    return task ? c.json(task) : c.body(null, 204);
  });

  site.post("/tasks/:id/answer", async (c) => {
    const accepted = await hub.answer(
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
