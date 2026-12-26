import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Writes throwaway keys to .env, or to the file named on the command line. Keeps what is there and adds a token
// for any new site pack.
const root = join(import.meta.dirname, "../..");
const file = process.argv[2] ?? join(root, ".env");
const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
const has = (name: string) => lines.some((l) => l.startsWith(`${name}=`));

if (!has("HUB_PRIVATE_KEY")) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  lines.push(
    `HUB_PRIVATE_KEY=${privateKey.export({ format: "der", type: "pkcs8" }).toString("base64")}`,
    `HUB_PUBLIC_KEY=${publicKey.export({ format: "der", type: "spki" }).toString("base64")}`,
  );
}
for (const id of readdirSync(join(root, "sites"))) {
  const name = `${id.toUpperCase().replaceAll("-", "_")}_TOKEN`;
  if (!has(name)) lines.push(`${name}=${randomBytes(24).toString("hex")}`);
  // Seeds the hospital's privacy noise. Only that hospital may know it.
  const noise = name.replace(/TOKEN$/, "NOISE_SECRET");
  if (!has(noise)) lines.push(`${noise}=${randomBytes(32).toString("hex")}`);
}
// The hub takes every token in one setting.
const tokens = readdirSync(join(root, "sites")).map((id) => {
  const name = `${id.toUpperCase().replaceAll("-", "_")}_TOKEN=`;
  return `${id}:${lines.find((l) => l.startsWith(name))!.slice(name.length)}`;
});
lines.splice(lines.findIndex((l) => l.startsWith("SITES=")) >>> 0, 1, `SITES=${tokens.join(",")}`);
writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
