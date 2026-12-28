import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { before, test } from "node:test";
import { openTask, type QueryRequest, type QueryResult, type QueryTimeline, type SiteManifest, type Stock } from "@fbs/contracts";
import { platformAddOns } from "../src/add-ons.ts";
import { createApp } from "../src/app.ts";
import type { SiteStatus } from "../src/hub.ts";
import { memoryDoorbell } from "../src/doorbell.ts";
import { memoryStore } from "../src/stores/memory.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const request: QueryRequest = {
  requester: "r@example.org",
  purpose: "feasibility",
  query: {
    version: 5, intendedUse: ["academic-research"],
    has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
      specimenGroups: [{ types: [plasma], timing: { when: "before", event: { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] } } }],
  },
};
const manifest = (name: string, dated: boolean): SiteManifest => ({
  contractVersion: 2, name, dataAsOf: "2026-12-01", addOns: [], terms: [],
  capabilities: ["diagnosis", "specimen-type", "specimen-date", ...(dated ? ["measurement" as const] : [])],
});
const answered = { status: "answered", patients: 40, specimens: 90, dataAsOf: "2026-12-01" };

test("hub", async (t) => {
  const hub = generateKeyPairSync("ed25519");
  let now = Date.now();
  const clock = { now: () => new Date(now), sleep: async (ms: number) => void (now += ms) };
  const store = memoryStore();
  const sites = { a: "token-a", b: "token-b", c: "token-c", "never-connected": "token-d" };
  const config = { store, clock, doorbell: memoryDoorbell(clock), signingKey: hub.privateKey, sites, addOns: platformAddOns, deadlineSeconds: 20, pollSeconds: 0 };
  const app = createApp(config);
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
    return res.status === 204 ? undefined : openTask(await res.json() as never, siteId, hub.publicKey, clock.now());
  };

  before(async () => {
    await call("PUT", "/site/manifest", "token-a", manifest("A", true));
    await call("PUT", "/site/manifest", "token-b", manifest("B", true));
    await call("PUT", "/site/manifest", "token-c", manifest("C", false));
  });

  await t.test("one question reaches each site once and ends with every site in a named state", async () => {
    const id = await ask();
    assert.deepEqual(statuses(await result(id)), ["waiting", "waiting", "waiting"]);

    const task = (await next("token-a", "a"))!;
    assert.deepEqual(task.request, request);
    assert.equal(await next("token-a", "a"), undefined);
    const res = await call("POST", `/site/tasks/${task.id}/answer`, "token-a", answered);
    assert.deepEqual(await res.json(), { accepted: true });

    const partial = await result(id);
    assert.deepEqual(statuses(partial), ["answered", "waiting", "waiting"]);
    assert.equal(partial.complete, false);

    const late = (await next("token-b", "b"))!;
    await clock.sleep(20_000);
    assert.deepEqual(await (await call("POST", `/site/tasks/${late.id}/answer`, "token-b", answered)).json(), { accepted: false });
    const final = await result(id);
    assert.deepEqual(statuses(final), ["answered", "no-reply", "no-reply"]);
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

  await t.test("a site's request for work is held open until a question arrives", async () => {
    const waiting = createApp({
      ...config, pollSeconds: 25,
      clock: { ...clock, sleep: async (ms) => { await clock.sleep(ms); if (ms > 0) await ask(); } },
    });
    const res = await waiting.request("/site/tasks/next", { headers: { authorization: "Bearer token-b" } });
    assert.equal(res.status, 200);
  });

  await t.test("a passing problem is retried after a pause, and counts as failed if time runs out", async () => {
    const reply = async (task: { id: string }, body: unknown) =>
      (await (await call("POST", `/site/tasks/${task.id}/answer`, "token-a", body)).json()) as { accepted: boolean };
    const recovers = await ask();
    const task = (await next("token-a", "a"))!;
    assert.deepEqual(await reply(task, { status: "try-again" }), { accepted: true });
    const pending = await result(recovers);
    assert.equal(pending.sites[0]!.status, "retrying");
    assert.equal(pending.complete, false);
    assert.equal(await next("token-a", "a"), undefined);
    await clock.sleep(5_000);
    assert.equal((await next("token-a", "a"))!.id, task.id);
    assert.deepEqual(await reply(task, answered), { accepted: true });
    assert.equal((await result(recovers)).sites[0]!.status, "answered");

    const givesUp = await ask();
    await reply((await next("token-a", "a"))!, { status: "try-again" });
    await clock.sleep(20_000);
    assert.deepEqual(statuses(await result(givesUp)), ["failed", "no-reply", "no-reply"]);
  });

  await t.test("the timeline shows when a site took, answered and traced a question", async () => {
    const id = await ask();
    const asked = clock.now().toISOString();
    const timeline = async () => (await (await call("GET", `/api/queries/${id}/timeline`)).json()) as QueryTimeline;
    await clock.sleep(100);
    const task = (await next("token-a", "a"))!;
    const claimedAt = clock.now().toISOString();
    const audit = { at: claimedAt, task, reply: answered };
    const trace = { steps: [{ name: "cohort", kind: "sql", text: "SELECT 1", start: 0, ms: 5 }], audit };
    const path = `/site/tasks/${task.id}/trace`;
    assert.deepEqual(await (await call("POST", path, "token-a", trace)).json(), { accepted: false });
    await clock.sleep(100);
    const answeredAt = clock.now().toISOString();
    await call("POST", `/site/tasks/${task.id}/answer`, "token-a", answered);
    assert.equal((await call("POST", path, "token-a", { ...trace, steps: [{ ...trace.steps[0], rows: 7 }] })).status, 400);
    for (const other of [{ id: randomUUID() }, { siteId: "b" }]) {
      const wrong = { ...trace, audit: { ...audit, task: { ...task, ...other } } };
      assert.deepEqual(await (await call("POST", path, "token-a", wrong)).json(), { accepted: false });
    }
    assert.deepEqual(await (await call("POST", path, "token-a", trace)).json(), { accepted: true });
    const none = { claimedAt: null, answeredAt: null, trace: null, tracedAt: null };
    assert.deepEqual(await timeline(), {
      askedAt: asked,
      sites: [{ siteId: "a", claimedAt, answeredAt, trace, tracedAt: answeredAt }, { siteId: "b", ...none }, { siteId: "c", ...none }],
    });
    assert.ok(!JSON.stringify(await result(id)).includes("cohort"));
  });

  await t.test("a site counts as connected until it has been silent for longer than a held request", async () => {
    await next("token-a", "a");
    const status = async () => ((await (await call("GET", "/api/sites")).json()) as SiteStatus[]).find((s) => s.siteId === "a")!;
    await clock.sleep(10_000);
    assert.deepEqual([(await status()).connected, (await status()).lastContactMs], [true, 10_000]);
    await clock.sleep(1);
    assert.equal((await status()).connected, false);
    await clock.sleep(20_000);
    await next("token-a", "a");
    assert.equal((await status()).connected, true);
  });

  await t.test("a site taken off the list is locked out and no longer asked", async () => {
    const { a: _, ...rest } = sites;
    const smaller = createApp({ ...config, sites: rest });
    assert.equal((await smaller.request("/site/tasks/next", { headers: { authorization: "Bearer token-a" } })).status, 401);
    const listed = (await (await smaller.request("/api/sites")).json()) as { siteId: string }[];
    assert.deepEqual(listed.map((s) => s.siteId), ["b", "c"]);
  });

  await t.test("stock can be browsed without asking a hospital, and only that hospital can change it", async () => {
    const stock: Stock = { version: "0000000000000001", dataAsOf: "2026-12-01", uses: [["academic-research"]], specimenTypes: [plasma], mostPerPatient: [5], cohorts: [{ event: null, patients: [[40]], specimens: [[70]] }], breakdowns: [] };
    const listed = async () => (await call("GET", "/api/stock")).json();
    const version = async () => (await call("GET", "/site/stock/version", "token-a")).json();
    assert.deepEqual([await listed(), await version()], [[], { version: null }]);
    assert.equal((await call("PUT", "/site/stock", "wrong", stock)).status, 401);
    // An exact count, or anything about one patient.
    assert.equal((await call("PUT", "/site/stock", "token-a", { ...stock, cohorts: [{ event: null, patients: [[40]], specimens: [[71]] }] })).status, 400);
    assert.equal((await call("PUT", "/site/stock", "token-a", { ...stock, mrns: [1] })).status, 400);
    assert.equal((await call("PUT", "/site/stock", "token-a", stock)).status, 204);
    assert.deepEqual([await listed(), await version()], [[{ siteId: "a", stock }], { version: stock.version }]);
    const { a: _, ...rest } = sites;
    assert.deepEqual(await (await createApp({ ...config, sites: rest }).request("/api/stock")).json(), []);
    await call("PUT", "/site/stock", "token-a", null);
    assert.deepEqual(await listed(), []);
  });

  await t.test("a malformed question is refused", async () => {
    assert.equal((await call("POST", "/api/queries", undefined, { ...request, query: { sql: "select 1" } })).status, 400);
    assert.equal((await call("GET", "/api/queries/nope")).status, 404);
  });
});
