import { createPrivateKey } from "node:crypto";
import { serve } from "@hono/node-server";
import { Pool } from "pg";
import { createApp } from "./app.ts";
import { HubStore } from "./store.ts";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const store = new HubStore(new Pool({ connectionString: env("DATABASE_URL") }));
await store.migrate();
// SITES is "id:token,id:token". Adding a hospital is one more entry.
for (const entry of env("SITES").split(",")) {
  const [id, token] = entry.split(":");
  if (!id || !token) throw new Error("SITES must look like id:token,id:token");
  await store.registerSite(id, token);
}

const app = createApp({
  store,
  signingKey: createPrivateKey({ key: Buffer.from(env("HUB_PRIVATE_KEY"), "base64"), format: "der", type: "pkcs8" }),
  deadlineSeconds: Number(process.env.DEADLINE_SECONDS ?? 20),
  pollSeconds: 25,
});
const port = Number(process.env.PORT ?? 8080);
const server = serve({ fetch: app.fetch, port }, () => console.log(`hub listening on ${port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
