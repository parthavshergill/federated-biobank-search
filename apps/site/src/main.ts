import { createPublicKey } from "node:crypto";
import { runAgent } from "./agent.ts";
import { buildStore } from "./build.ts";
import { loadPack } from "./pack.ts";
import { Site } from "./site.ts";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const command = process.argv[2];
if (command === "build") {
  await buildStore({ packDir: env("PACK_DIR"), nativeDir: env("NATIVE_DIR"), storePath: env("STORE_PATH") });
  console.log("store built, all checks passed");
} else if (command === "serve") {
  const pack = await loadPack(env("PACK_DIR"));
  const site = await Site.openFile(env("STORE_PATH"), pack);
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort());
  await runAgent(site, {
    siteId: pack.siteId,
    hubUrl: env("HUB_URL"),
    token: env("SITE_TOKEN"),
    hubPublicKey: createPublicKey({ key: Buffer.from(env("HUB_PUBLIC_KEY"), "base64"), format: "der", type: "spki" }),
    auditPath: env("AUDIT_PATH"),
  }, stop.signal);
  process.exit(0);
} else {
  console.error("usage: main.ts build | serve");
  process.exit(2);
}
