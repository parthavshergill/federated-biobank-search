import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { after, before, test } from "node:test";
import { openTask, type QueryRequest, type QueryResult, type SiteManifest } from "@fbs/contracts";
import { Pool } from "pg";
import { createApp } from "../src/app.ts";
import { HubStore } from "../src/store.ts";

const url = process.env.TEST_DATABASE_URL;
const plasma = { system: "SNOMED", code: "119361006" } as const;
const request: QueryRequest = {
  requester: "r@example.org",
  purpose: "feasibility",
  query: {
    version: 1,
    diagnoses: [{ system: "SNOMED", code: "254837009" }],
    indexEvent: "distant-metastasis",
    specimenGroups: [{ types: [plasma], timing: "before-index-event" }],
  },
};
const manifest = (name: string, dated: boolean): SiteManifest => ({
  contractVersion: 1, name, dataAsOf: "2026-12-01",
  capabilities: ["diagnosis", "specimen-type", "specimen-date", ...(dated ? ["distant-metastasis-date" as const] : [])],
});
const answered = { status: "answered", patients: 40, specimens: 90, availableSpecimens: 50, dataAsOf: "2026-12-01" };

test("hub", { skip: !url && "set TEST_DATABASE_URL to an empty Postgres database" }, async (t) => {
  const hub = generateKeyPairSync("ed25519");
  const pool = new Pool({ connectionString: url });
  const store = new HubStore(pool);
  const app = createApp({ store, signingKey: hub.privateKey, deadlineSeconds: 1, pollSeconds: 0 });
  const call = (method: string, path: string, token?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const ask = async () => ((await (await call("POST", "/api/queries", undefined, request)).json()) as { id: string }).id;
  const result = async (id: string) => (await (await call("GET", `/api/queries/${id}`)).json()) as QueryResult;
  const statuses = (r: QueryResult) => r.sites.map((s) => s.status);
  const next = async (token: string, siteId: string) => {
    const res = await call("GET", "/site/tasks/next", token);
    return res.status === 204 ? undefined : openTask(await res.json() as never, siteId, hub.publicKey);
  };

  before(async () => {
    await pool.query("DROP TABLE IF EXISTS tasks, queries, sites");
    await store.migrate();
    for (const id of ["a", "b", "c", "never-connected"]) await store.registerSite(id, `token-${id}`);
    await call("PUT", "/site/manifest", "token-a", manifest("A", true));
    await call("PUT", "/site/manifest", "token-b", manifest("B", true));
    await call("PUT", "/site/manifest", "token-c", manifest("C", false));
  });
  after(() => pool.end());

  await t.test("one question reaches each able site once and ends with every site in a named state", async () => {
    const id = await ask();
    assert.deepEqual(statuses(await result(id)), ["waiting", "waiting", "cannot-answer"]);

    const task = (await next("token-a", "a"))!;
    assert.deepEqual(task.request, request);
    assert.equal(await next("token-a", "a"), undefined);
    const res = await call("POST", `/site/tasks/${task.id}/answer`, "token-a", answered);
    assert.deepEqual(await res.json(), { accepted: true });

    const partial = await result(id);
    assert.deepEqual(statuses(partial), ["answered", "waiting", "cannot-answer"]);
    assert.equal(partial.complete, false);

    const late = (await next("token-b", "b"))!;
    await new Promise((r) => setTimeout(r, 1100));
    assert.deepEqual(await (await call("POST", `/site/tasks/${late.id}/answer`, "token-b", answered)).json(), { accepted: false });
    const final = await result(id);
    assert.deepEqual(statuses(final), ["answered", "no-reply", "cannot-answer"]);
    assert.equal(final.complete, true);
    assert.deepEqual(final.total, { patientsUpTo: 40, specimens: 90, sitesCounted: 1, sitesAsked: 3 });
  });

  await t.test("a site cannot answer for another, overwrite an answer, or send more than counts", async () => {
    await ask();
    const task = (await next("token-a", "a"))!;
    const path = `/site/tasks/${task.id}/answer`;
    assert.equal((await call("POST", path, "wrong", answered)).status, 401);
    assert.deepEqual(await (await call("POST", path, "token-b", answered)).json(), { accepted: false });
    assert.equal((await call("POST", path, "token-a", { ...answered, mrns: [1] })).status, 400);
    assert.deepEqual(await (await call("POST", path, "token-a", answered)).json(), { accepted: true });
    assert.deepEqual(await (await call("POST", path, "token-a", answered)).json(), { accepted: false });
  });

  await t.test("a malformed question is refused", async () => {
    assert.equal((await call("POST", "/api/queries", undefined, { ...request, query: { sql: "select 1" } })).status, 400);
    assert.equal((await call("GET", "/api/queries/nope")).status, 404);
  });
});
