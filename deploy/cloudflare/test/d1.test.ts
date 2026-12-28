import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { testStore } from "@fbs/hub/store-contract";
import { getPlatformProxy } from "wrangler";
import { d1Requests } from "../src/d1-requests.ts";
import { d1Store } from "../src/d1-store.ts";

const root = join(import.meta.dirname, "..");

// Runs against the D1 engine that ships with wrangler. No account needed.
async function database(t: TestContext): Promise<D1Database> {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(root, "wrangler.jsonc"), persist: false, remoteBindings: false,
  });
  t.after(dispose);
  for (const file of (await readdir(join(root, "migrations"))).sort()) {
    const sql = (await readFile(join(root, "migrations", file), "utf8")).replaceAll(/^--.*$/gm, "");
    await env.DB.batch(sql.split(";").filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
  }
  return env.DB;
}

testStore("d1", async (t) => d1Store(await database(t as TestContext)));

test("d1 keeps a specimen request", async (t) => {
  const requests = d1Requests(await database(t));
  const line = { queryId: "q", query: { version: 5 as const, intendedUse: ["academic-research" as const], specimenGroups: [] }, sites: [{ siteId: "north", patients: 10 }] };
  const request = { reference: "R-22222222", createdAt: "2026-01-01T00:00:00.000Z", lines: [line], addOns: [], estimateUsd: 850, unpriced: [] };
  await requests.save(request);
  assert.deepEqual(await requests.get(request.reference), request);
  assert.equal(await requests.get("R-33333333"), undefined);
  // An edited request replaces the saved one.
  const edited = { ...request, lines: [line, line], estimateUsd: 1700 };
  await requests.save(edited);
  assert.deepEqual(await requests.get(request.reference), edited);
});
