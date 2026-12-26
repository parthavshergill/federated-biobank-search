import assert from "node:assert/strict";
import { test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import type { Query } from "@fbs/contracts";
import { checkStore, createCanonicalSchema } from "../src/build.ts";
import type { SitePack } from "../src/pack.ts";
import { TemporaryError } from "../src/agent.ts";
import { noLedger } from "../src/privacy.ts";
import { runQuery, runQueryInSteps } from "../src/runner.ts";
import { Site } from "../src/site.ts";
import { tracer } from "../src/tracer.ts";

const BREAST = 2000000002, LUNG = 2000000003, BLOOD = 2000000102, PLASMA = 2000000103, SERUM = 2000000104, METS = 2000000201;
const plasma = { system: "SNOMED", code: "119361006" } as const;
const breast = { system: "SNOMED", code: "254837009" } as const;

const beforeAndAfter: Query = {
  version: 1,
  diagnoses: [breast],
  indexEvent: "distant-metastasis",
  specimenGroups: [
    { types: [plasma], timing: "before-index-event" },
    { types: [plasma], timing: "after-index-event" },
  ],
};

const pack: SitePack = {
  siteId: "test",
  name: "Test",
  capabilities: ["diagnosis", "specimen-type", "specimen-date", "distant-metastasis-date"],
  synthetic: false,
  release: { epsilon: 0.5, minCount: 20, maxSpecimensPerPatient: 3, budget: null },
};

/** Specimens are [id, person, concept, date, available, parent]. Everyone's metastasis is dated 2020-06-01. */
async function openSite(specimens: [number, number, number, string, boolean, number | null][], overrides: Partial<SitePack> = {}) {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await createCanonicalSchema(db);
  await db.run(`
    INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');
    INSERT INTO person VALUES (1), (2), (3), (4);
    INSERT INTO condition_occurrence VALUES
      (1, 1, ${BREAST}, '2019-01-01'), (2, 2, ${BREAST}, '2019-01-01'), (3, 3, ${LUNG}, '2019-01-01'), (4, 4, ${BREAST}, '2019-01-01');
    INSERT INTO measurement VALUES
      (1, 1, ${METS}, '2020-06-01', 1), (2, 1, ${METS}, '2022-01-01', 1), (3, 2, ${METS}, '2020-06-01', 2), (4, 3, ${METS}, '2020-06-01', 3)`);
  for (const [id, person, concept, date, available, parent] of specimens) {
    await db.run(`INSERT INTO specimen VALUES (${id}, ${person}, ${concept}, '${date}')`);
    await db.run(`INSERT INTO specimen_inventory VALUES (${id}, ${parent}, ${available})`);
  }
  const site = await Site.open(db, { ...pack, ...overrides }, { noise: () => 0.5, ledger: noLedger });
  /** The exact counts, before the release gate. */
  const count = async (query: Query) => Object.values(await runQuery(db, query, pack.release.maxSpecimensPerPatient));
  return { db, site, count };
}

test("before and after needs both sides of the first metastasis in the same patient", async () => {
  const { db, count } = await openSite([
    [1, 1, PLASMA, "2020-01-01", true, null],
    [2, 1, PLASMA, "2021-01-01", false, null], // after the first metastasis, before the second record
    [3, 1, SERUM, "2020-01-01", true, null],
    [4, 2, PLASMA, "2020-01-01", true, null],
    [5, 2, PLASMA, "2020-06-01", true, null], // same day: neither before nor after
    [6, 3, PLASMA, "2020-01-01", true, null], // lung, both sides
    [7, 3, PLASMA, "2021-01-01", true, null],
    [8, 4, PLASMA, "2020-01-01", true, null], // no metastasis on record
    [9, 4, PLASMA, "2021-01-01", true, null],
  ]);
  await checkStore(db);
  assert.deepEqual(await count(beforeAndAfter), [1, 2, 1]);
  // The broader diagnosis picks up the lung patient too.
  const anyCancer = { ...beforeAndAfter, diagnoses: [{ system: "SNOMED", code: "363346000" } as const] };
  assert.deepEqual(await count(anyCancer), [2, 4, 3]);
});

test("working in traced steps gives the same answer, twice in a row, and shows the question but no data", async () => {
  const { db, site } = await openSite([
    [1, 1, PLASMA, "2020-01-01", true, null], [2, 1, PLASMA, "2021-01-01", false, null], [3, 2, PLASMA, "2020-01-01", true, null],
  ]);
  for (let i = 0; i < 2; i++) {
    let ms = 0;
    const trace = tracer(() => ms++);
    assert.deepEqual(await site.answer(beforeAndAfter, trace.step), await site.answer(beforeAndAfter));
    assert.deepEqual(trace.steps.map((s) => s.name), ["codes", "cohort", "index_event", "group_0", "group_1", "matched", "matched_specimens", "release"]);
    const cohort = trace.steps[1]!;
    assert.match(cohort.text, /c\.concept_code = '254837009'/);
    assert.doesNotMatch(cohort.text, /\$\d/);
    assert.deepEqual([cohort.start, cohort.ms], [3, 1]);
    assert.deepEqual(await runQueryInSteps(db, beforeAndAfter, 3, trace.step), { patients: 1, specimens: 2, availableSpecimens: 1 });
  }
});

test("a tube that was split is not counted, its aliquots are, and nothing counts twice", async () => {
  const { count } = await openSite([
    [1, 1, PLASMA, "2020-01-01", true, null],
    [2, 1, PLASMA, "2020-01-01", true, 1],
    [3, 1, PLASMA, "2020-01-01", true, 1],
    [4, 1, BLOOD, "2020-01-01", true, null],
  ]);
  const any = { types: [plasma] };
  assert.deepEqual(await count({ version: 1, diagnoses: [breast], specimenGroups: [any] }), [1, 2, 2]);
  assert.deepEqual(await count({ version: 1, diagnoses: [breast], specimenGroups: [any, any] }), [1, 2, 2]);
});

test("a site says so when it can't answer, instead of returning zero", async () => {
  const noDates = await openSite([], { capabilities: ["diagnosis", "specimen-type", "specimen-date"] });
  assert.deepEqual(await noDates.site.answer(beforeAndAfter), { status: "cannot-answer", missing: ["distant-metastasis-date"] });
  const { site } = await openSite([]);
  const unknown = { ...beforeAndAfter, diagnoses: [{ system: "SNOMED", code: "999999999" } as const] };
  assert.deepEqual(await site.answer(unknown), { status: "cannot-answer", missing: ["code"] });
  assert.equal((await site.answer(beforeAndAfter)).status, "too-few"); // none at all, but the site won't say so
});

test("one patient adds only so many specimens", async () => {
  const { count } = await openSite([1, 2, 3, 4, 5].map((id) => [id, 1, PLASMA, "2020-01-01", id > 1, null]));
  assert.deepEqual(await count({ version: 1, diagnoses: [breast], specimenGroups: [{ types: [plasma] }] }), [1, 3, 3]);
});

test("mapping checks catch specimens that belong to nobody", async () => {
  const { db } = await openSite([[1, 99, PLASMA, "2020-01-01", true, null]]);
  await assert.rejects(checkStore(db), /specimens belong to a person \(1\)/);
});

test("running out of memory is temporary, a broken store is not", async () => {
  const { db, site } = await openSite([[1, 1, PLASMA, "2020-01-01", true, null]]);
  await db.run("DROP TABLE specimen");
  await assert.rejects(site.answer(beforeAndAfter), (error) => !(error instanceof TemporaryError));
  db.runAndReadAll = () => Promise.reject(new Error("Out of Memory Error: failed to allocate block"));
  await assert.rejects(site.answer(beforeAndAfter), TemporaryError);
});
