import { createPublicKey } from "node:crypto";
import { systemClock } from "@fbs/contracts";
import { runAgent } from "./agent.ts";
import { fileAuditLog, httpAuditLog } from "./audit.ts";
import { buildStore } from "./build.ts";
import { httpHubClient } from "./hub-client.ts";
import { loadPack } from "./pack.ts";
import { fileLedger, keyedNoise, noLedger } from "./privacy.ts";
import { Site } from "./site.ts";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const command = process.argv[2];
if (command === "build") {
  const loaded = await buildStore({
    packDir: env("PACK_DIR"), nativeDir: env("NATIVE_DIR"), storePath: env("STORE_PATH"), linkPath: env("LINK_PATH"),
    vocabularyDir: process.env.VOCABULARY_DIR,
  });
  if (process.env.AUDIT_PATH) await fileAuditLog(process.env.AUDIT_PATH).append({ at: new Date().toISOString(), loaded });
  console.log(`store built, all checks passed: ${loaded.specimens} specimens, ${loaded.withheld} withheld for consent`);
} else if (command === "serve") {
  const pack = await loadPack(env("PACK_DIR"));
  const { budget } = pack.release;
  const answerer = await Site.followFile(env("STORE_PATH"), pack, {
    noise: keyedNoise(env("NOISE_SECRET")),
    ledger: budget === null ? noLedger : await fileLedger(env("LEDGER_PATH"), budget),
  });
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort());
  await runAgent({
    siteId: pack.siteId,
    answerer,
    hub: httpHubClient({ url: env("HUB_URL"), token: env("SITE_TOKEN"), stop: stop.signal, fetch }),
    hubPublicKey: createPublicKey({ key: Buffer.from(env("HUB_PUBLIC_KEY"), "base64"), format: "der", type: "spki" }),
    audit: process.env.AUDIT_URL ? httpAuditLog(process.env.AUDIT_URL, fetch) : fileAuditLog(env("AUDIT_PATH")),
    clock: systemClock,
    traceTimer: pack.synthetic ? () => performance.now() : undefined,
  }, stop.signal);
  process.exit(0);
} else {
  console.error("usage: main.ts build | serve");
  process.exit(2);
}
