import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Writes a local .env with throwaway keys. Leaves an existing one alone.
const root = join(import.meta.dirname, "../..");
const file = join(root, ".env");
if (!existsSync(file)) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const lines = [
    `HUB_PRIVATE_KEY=${privateKey.export({ format: "der", type: "pkcs8" }).toString("base64")}`,
    `HUB_PUBLIC_KEY=${publicKey.export({ format: "der", type: "spki" }).toString("base64")}`,
    ...readdirSync(join(root, "sites")).map((id) => `${id.toUpperCase().replaceAll("-", "_")}_TOKEN=${randomBytes(24).toString("hex")}`),
  ];
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  console.log("wrote .env");
}
