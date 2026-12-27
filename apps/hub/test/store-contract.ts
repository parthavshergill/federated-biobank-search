import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import type { QueryRequest, SiteAnswer, SiteManifest, Stock, Trace } from "@fbs/contracts";
import type { DataStore, StoredQuery } from "../src/store.ts";

const request: QueryRequest = {
  requester: "r@example.org",
  purpose: "feasibility",
  query: {
    version: 5, intendedUse: ["academic-research"],
    has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
    specimenGroups: [{ types: [{ system: "SNOMED", code: "119361006" }] }],
  },
};
const answer: SiteAnswer = { status: "answered", patients: 40, specimens: 90, dataAsOf: "2026-12-01" };
const trace: Trace = { steps: [{ name: "cohort", kind: "sql", text: "SELECT 1", start: 0.5, ms: 12.25 }] };
const manifest = (name: string): SiteManifest => ({ contractVersion: 2, name, dataAsOf: "2026-12-01", capabilities: ["diagnosis"], addOns: [], terms: [] });

const start = Date.UTC(2026, 0, 1);
const at = (seconds: number) => new Date(start + seconds * 1000);
const question = (expiresIn: number, answers: Record<string, SiteAnswer | null>): StoredQuery => ({
  id: randomUUID(), request, createdAt: at(0), expiresAt: at(expiresIn),
  tasks: Object.entries(answers).map(([siteId, answer]) => ({
    id: randomUUID(), siteId, answer, retries: 0, claimedAt: null, answeredAt: answer && at(0), trace: null, tracedAt: null,
  })),
});

/** What every DataStore must do. `open` returns an empty store. */
export function testStore(name: string, open: (t: TestContext) => Promise<DataStore>, options: { skip?: string | false } = {}): void {
  test(`${name} store`, options, async (t) => {
    const store = await open(t);
    for (const id of ["b", "a", "c"]) await store.saveManifest(id, manifest("old"), at(0));

    await t.test("keeps the latest manifest of each site and when it last called", async () => {
      await store.saveManifest("a", manifest("new"), at(1));
      await store.seeSite("b", at(2));
      await store.seeSite("unknown", at(2));
      assert.deepEqual(await store.listSites(), [
        { siteId: "a", manifest: manifest("new"), lastSeenAt: at(1) },
        { siteId: "b", manifest: manifest("old"), lastSeenAt: at(2) },
        { siteId: "c", manifest: manifest("old"), lastSeenAt: at(0) },
      ]);
    });

    await t.test("keeps the latest stock of each site until it is taken back", async () => {
      const stock = (version: string): Stock => ({
        version, dataAsOf: "2026-12-01", uses: [["academic-research"]], specimenTypes: [{ system: "SNOMED", code: "119361006" }], breakdowns: [],
        mostPerPatient: [5], cohorts: [{ event: null, patients: [[40]], specimens: [[70]] }],
      });
      assert.deepEqual(await store.listStock(), []);
      for (const [id, version] of [["b", "old"], ["a", "old"], ["b", "new"]] as const) await store.saveStock(id, stock(version));
      assert.deepEqual(await store.listStock(), [{ siteId: "a", stock: stock("old") }, { siteId: "b", stock: stock("new") }]);
      await store.saveStock("a", null);
      await store.saveStock("a", null);
      assert.deepEqual((await store.listStock()).map((s) => s.siteId), ["b"]);
    });

    await t.test("returns a question as it was saved", async () => {
      const query = question(20, { b: null, a: answer });
      await store.saveQuery(query);
      assert.deepEqual(await store.getQuery(query.id), { ...query, tasks: query.tasks.toReversed() });
      assert.equal(await store.getQuery(randomUUID()), undefined);
      const unasked = question(20, {});
      await store.saveQuery(unasked);
      assert.deepEqual(await store.getQuery(unasked.id), unasked);
      const task = query.tasks[0]!;
      assert.equal(await store.saveAnswer("b", task.id, answer, at(1)), true);
    });

    await t.test("hands out open tasks soonest first, once, and again only when the hold is over", async () => {
      const later = question(30, { a: null });
      const sooner = question(20, { a: null, b: answer });
      await store.saveQuery(later);
      await store.saveQuery(sooner);
      const claim = (now: number) => store.claimTask("a", at(now), at(now + 10));
      assert.deepEqual(await claim(0), { id: sooner.tasks[0]!.id, expiresAt: sooner.expiresAt, request });
      assert.equal((await claim(1))?.id, later.tasks[0]!.id);
      assert.equal(await claim(9), undefined);
      assert.equal((await claim(10))?.id, sooner.tasks[0]!.id);
      assert.equal(await store.claimTask("b", at(0), at(10)), undefined); // already answered
      assert.equal((await claim(25))?.id, later.tasks[0]!.id); // the other one has expired
      assert.equal(await claim(30), undefined);
    });

    await t.test("takes one answer, from the right site, in time", async () => {
      const query = question(20, { a: null, b: null });
      await store.saveQuery(query);
      const [a, b] = query.tasks.map((t) => t.id) as [string, string];
      assert.equal(await store.saveAnswer("b", a, answer, at(1)), false);
      assert.equal(await store.saveAnswer("a", a, answer, at(1)), true);
      assert.equal(await store.saveAnswer("a", a, { status: "declined" }, at(1)), false);
      assert.equal(await store.saveAnswer("b", b, answer, at(20)), false);
      assert.deepEqual((await store.getQuery(query.id))!.tasks.map((t) => t.answer), [answer, null]);
    });

    await t.test("keeps when a task was last handed out and answered, and one trace of an answered task", async () => {
      const query = question(20, { a: null });
      await store.saveQuery(query);
      const task = query.tasks[0]!;
      assert.equal((await store.claimTask("a", at(1), at(5)))?.id, task.id);
      assert.equal((await store.claimTask("a", at(5), at(9)))?.id, task.id);
      assert.equal(await store.saveTrace("a", task.id, trace, at(6)), false); // not answered yet
      assert.equal(await store.saveAnswer("a", task.id, answer, at(7)), true);
      assert.equal(await store.saveTrace("b", task.id, trace, at(8)), false);
      assert.equal(await store.saveTrace("a", task.id, trace, at(8)), true);
      assert.equal(await store.saveTrace("a", task.id, trace, at(9)), false);
      assert.deepEqual((await store.getQuery(query.id))!.tasks, [{ ...task, answer, claimedAt: at(5), answeredAt: at(7), trace, tracedAt: at(8) }]);
    });

    await t.test("counts retries and holds the task back until the pause is over", async () => {
      const query = question(20, { a: null });
      await store.saveQuery(query);
      const { id } = query.tasks[0]!;
      const claim = (now: number) => store.claimTask("a", at(now), at(now + 10));
      assert.equal((await claim(0))?.id, id);
      assert.equal(await store.releaseTask("b", id, at(1), at(6)), false);
      assert.equal(await store.releaseTask("a", id, at(1), at(6)), true);
      assert.equal(await claim(5), undefined);
      assert.equal((await claim(6))?.id, id);
      assert.equal(await store.releaseTask("a", id, at(20), at(25)), false); // expired
      assert.equal((await store.getQuery(query.id))!.tasks[0]!.retries, 1);
      assert.equal(await store.saveAnswer("a", id, answer, at(7)), true);
      assert.equal(await store.releaseTask("a", id, at(8), at(9)), false); // answered
    });

    await t.test("gives one task to only one of several callers", async () => {
      await store.saveQuery(question(20, { c: null }));
      const claims = await Promise.all(Array.from({ length: 8 }, () => store.claimTask("c", at(0), at(10))));
      assert.equal(claims.filter(Boolean).length, 1);
    });
  });
}
