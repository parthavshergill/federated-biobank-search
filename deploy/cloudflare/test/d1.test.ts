import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { testStore } from "@fbs/hub/store-contract";
import { getPlatformProxy } from "wrangler";
import { d1Store } from "../src/d1-store.ts";

const root = join(import.meta.dirname, "..");

// Runs against the D1 engine that ships with wrangler. No account needed.
testStore("d1", async (t) => {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(root, "wrangler.jsonc"), persist: false, remoteBindings: false,
  });
  t.after(dispose);
  for (const file of (await readdir(join(root, "migrations"))).sort()) {
    const sql = (await readFile(join(root, "migrations", file), "utf8")).replaceAll(/^--.*$/gm, "");
    await env.DB.batch(sql.split(";").filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
  }
  return d1Store(env.DB);
});
