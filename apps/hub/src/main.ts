import { createPrivateKey } from "node:crypto";
import { systemClock } from "@fbs/contracts";
import { serve } from "@hono/node-server";
import { Pool } from "pg";
import { platformAddOns } from "./add-ons.ts";
import { createApp } from "./app.ts";
import { memoryDoorbell } from "./doorbell.ts";
import { parseSites } from "./hub.ts";
import type { DataStore } from "./store.ts";
import { memoryStore } from "./stores/memory.ts";
import { postgresStore } from "./stores/postgres.ts";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

/** The URL picks the provider. */
function openStore(url: string): Promise<DataStore> | DataStore {
  if (url === "memory:") return memoryStore();
  if (/^postgres(ql)?:/.test(url)) return postgresStore(new Pool({ connectionString: url }));
  throw new Error("DATABASE_URL must be a postgres:// URL or memory:");
}

const app = createApp({
  store: await openStore(env("DATABASE_URL")),
  doorbell: memoryDoorbell(systemClock),
  clock: systemClock,
  signingKey: createPrivateKey({ key: Buffer.from(env("HUB_PRIVATE_KEY"), "base64"), format: "der", type: "pkcs8" }),
  sites: parseSites(env("SITES")),
  addOns: platformAddOns,
  deadlineSeconds: Number(process.env.DEADLINE_SECONDS ?? 20),
  pollSeconds: 25,
});
const port = Number(process.env.PORT ?? 8080);
const server = serve({ fetch: app.fetch, port }, () => console.log(`hub listening on ${port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
