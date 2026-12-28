import assert from "node:assert/strict";
import { test } from "node:test";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { ANY_SPECIMEN, Breakdown, breakdownGroups, Stock, stockQuery, type Code, type EventType, type Query, type RecordedEvent, type SiteAnswer, type SpecimenGroup, type Timing, type Use } from "@fbs/contracts";
import { checkStore, createCanonicalSchema } from "../src/build.ts";
import type { SitePack } from "../src/pack.ts";
import { TemporaryError } from "../src/agent.ts";
import { keyedNoise, noLedger, type Charge } from "../src/privacy.ts";
import { runQuery, runStock } from "../src/runner.ts";
import { GROUPS_PER_PATIENT } from "../src/gate.ts";
import { plainGroups, Site } from "../src/site.ts";
import { tracer, untraced } from "../src/tracer.ts";

const snomed = (code: string): Code => ({ system: "SNOMED", code });
const plasma = snomed("119361006"), serum = snomed("119364003"), tissue = snomed("119376003");
const event = (type: EventType, ...codes: Code[]): RecordedEvent => ({ type, codes });
const breast = event("diagnosis", snomed("254837009"));
const metastasis = event("measurement", snomed("399409002"));
const a1c: Code = { system: "LOINC", code: "4548-4" };

const beforeAndAfter: Query = {
  version: 5, intendedUse: ["academic-research"], has: [breast],
  specimenGroups: [{ types: [plasma], timing: { when: "before", event: metastasis } }, { types: [plasma], timing: { when: "after", event: metastasis } }],
};
const ask = (group: Partial<SpecimenGroup>, rest: Partial<Query> = {}): Query => ({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], ...group }], ...rest });

const runSplit = async (db: DuckDBConnection, query: Query, notOffered: Code[], by: Breakdown, dataAsOf: string) => (await runQuery(db, query, notOffered, untraced, { by, dataAsOf })).byValue!;

const pack: SitePack = {
  siteId: "test",
  name: "Test",
  capabilities: ["diagnosis", "treatment", "procedure", "measurement", "observation", "reference-range", "observation-treatment", "sex", "donor-age", "specimen-type", "specimen-date", "body-site", "volume", "freeze-thaw-cycles", "hours-to-processing", "tube-type", "preservation", "tissue-status", "tumor-origin", "tumor-percent", "rna-integrity", "cell-viability", "cell-count", "analyses"],
  recordsOnly: {},
  doesNotRecord: {},
  recordsValues: {},
  collectsOnly: {},
  measuresOnly: {},
  alwaysPermitted: [],
  addOns: [],
  terms: [],
  synthetic: false,
  release: { epsilon: 0.5, minCount: 20, budget: null },
};

interface Tube { id: number; person: number; type?: string; on?: string; available?: boolean; parent?: number; site?: string; age?: number; ml?: number; thaws?: number; hours?: number; tube?: string; kept?: string; status?: string; analyses?: string[]; uses?: Use[] }

/** People 1 to 5. 1, 2 and 4 have breast cancer, 3 lung cancer, 5 is a healthy donor. */
async function openSite(tubes: Tube[], overrides: Partial<SitePack> = {}) {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await createCanonicalSchema(db);
  await db.run(`
    INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');
    INSERT INTO person VALUES (1, 8532), (2, 8532), (3, 8507), (4, 8532), (5, 0);
    INSERT INTO condition_occurrence
      SELECT i, p, concept_for('SNOMED', c), DATE '2019-01-01' FROM (VALUES (1, 1, '254837009'), (2, 2, '408643008'), (3, 3, '254637007'), (4, 4, '254837009')) t(i, p, c);
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
      SELECT i, p, concept_for('SNOMED', '399409002'), d::DATE, NULL, NULL FROM (VALUES (1, 1, '2020-06-01'), (2, 1, '2022-01-01'), (3, 2, '2020-06-01'), (4, 3, '2020-06-01')) t(i, p, d);
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
      SELECT i, p, concept_for('LOINC', '4548-4'), d::DATE, v, NULL FROM (VALUES (5, 1, '2019-01-01', 5.5), (6, 1, '2021-01-01', 8.0), (7, 2, '2021-01-01', 6.0)) t(i, p, d, v);
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id) VALUES (8, 1, concept_for('LOINC', '16112-5'), '2019-01-01', NULL, 45884084), (9, 2, concept_for('LOINC', '16112-5'), '2019-01-01', NULL, 45878583);
    INSERT INTO drug_exposure VALUES (1, 1, concept_for('RxNorm', '224905'), '2021-03-01'), (2, 1, concept_for('RxNorm', '224905'), '2020-03-01');
    INSERT INTO procedure_occurrence VALUES (1, 2, concept_for('SNOMED', '172043006'), '2020-03-01');
    INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date) VALUES (1, 5, concept_for('SNOMED', '102512003'), '2020-01-01')`);
  const or = (value: string | number | undefined) => value ?? "NULL", text = (value?: string) => (value ? `'${value}'` : "NULL");
  for (const t of tubes) {
    await db.run(`
      INSERT INTO specimen SELECT ${t.id}, ${t.person}, concept_for('SNOMED', '${t.type ?? plasma.code}'), '${t.on ?? "2020-01-01"}', concept_for('SNOMED', '${t.site ?? ""}');
      INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, donor_age, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status) VALUES (${t.id}, ${or(t.parent)}, ${t.available ?? true}, ${or(t.age)}, ${or(t.ml)}, ${or(t.thaws)}, ${or(t.hours)}, ${text(t.tube)}, ${text(t.kept)}, ${text(t.status)})`);
    for (const a of t.analyses ?? []) await db.run(`INSERT INTO specimen_analysis VALUES (${t.id}, '${a}')`);
    await db.run(`INSERT INTO specimen_consent VALUES (${t.id}, 'test', '2026-12-01')`);
    for (const use of t.uses ?? ["academic-research"]) await db.run(`INSERT INTO specimen_permitted_use VALUES (${t.id}, '${use}')`);
  }
  const site = await Site.open(db, { ...pack, ...overrides }, { noise: () => 0.5, ledger: noLedger });
  /** The exact number, before the release gate. */
  const patients = async (query: Query) => (await runQuery(db, query, [])).patients;
  return { db, site, patients };
}

test("before and after needs both sides of the first event in the same patient", async () => {
  const { db, patients } = await openSite([
    { id: 1, person: 1 },
    { id: 2, person: 1, on: "2021-01-01" }, // after the first metastasis, before the second record
    { id: 3, person: 1, type: serum.code },
    { id: 4, person: 2 },
    { id: 5, person: 2, on: "2020-06-01" }, // same day: neither before nor after
    { id: 6, person: 3 }, // lung, both sides
    { id: 7, person: 3, on: "2021-01-01" },
    { id: 8, person: 4 }, // no metastasis on record
    { id: 9, person: 4, on: "2021-01-01" },
  ]);
  await checkStore(db);
  assert.deepEqual(await patients(beforeAndAfter), 1);
  // The broader diagnosis picks up the lung patient too.
  assert.deepEqual(await patients({ ...beforeAndAfter, has: [event("diagnosis", snomed("363346000"))] }), 2);
  // The same shape works for any event: here the first dose of a drug, on 2020-03-01.
  const drug = event("treatment", { system: "RxNorm", code: "224905" });
  assert.deepEqual(await patients(ask({}, { has: [breast], specimenGroups: (["before", "after"] as const).map((when) => ({ types: [plasma], timing: { when, event: drug } })) })), 1);
  // 306 days after and 60 days before.
  const near = (when: "before" | "after", withinDays: 14 | 30 | 60 | 180 | 365) => patients(ask({ timing: { when, event: drug, withinDays } }));
  assert.deepEqual([await near("after", 180), await near("after", 365)], [0, 1]);
  assert.deepEqual([await near("before", 30), await near("before", 60)], [0, 1]);
  // An index event with a value is the first one that reaches it.
  const high: RecordedEvent = { ...event("measurement", a1c), value: { min: 6.5, unit: "%" } };
  assert.equal(await patients(ask({ timing: { when: "after", event: high } })), 0);
  assert.equal(await patients(ask({ timing: { when: "after", event: event("measurement", a1c) } })), 1);
});

test("any mix of events, sex and none at all picks the right patients", async () => {
  const { patients } = await openSite([1, 2, 3, 4, 5].map((n) => ({ id: n, person: n })));
  const who = (rest: Partial<Query>) => patients(ask({}, rest));
  const er: RecordedEvent = event("measurement", { system: "LOINC", code: "16112-5" });
  assert.equal(await who({}), 5);
  assert.equal(await who({ sex: "female" }), 3);
  assert.equal(await who({ sex: "male" }), 1); // unknown is neither
  assert.equal(await who({ has: [event("observation", snomed("102512003"))] }), 1);
  assert.equal(await who({ has: [breast], lacks: [event("procedure", snomed("172043006"))] }), 2);
  assert.equal(await who({ lacks: [breast, metastasis] }), 1);
  assert.equal(await who({ has: [breast, metastasis], sex: "female" }), 2);
  assert.equal(await who({ has: [{ ...er, result: "positive" }] }), 1);
  assert.equal(await who({ has: [er] }), 2);
  assert.equal(await who({ has: [{ ...event("measurement", a1c), value: { max: 6, unit: "%" } }] }), 2);
  assert.equal(await who({ has: [{ ...event("measurement", a1c), value: { min: 5.8, max: 7, unit: "%" } }] }), 1);
  assert.equal(await who({ has: [metastasis] }), 3);
});

test("events can be alternatives, and can be placed around other events", async () => {
  const { patients } = await openSite([1, 2, 3, 4, 5].map((n) => ({ id: n, person: n })));
  const who = (rest: Partial<Query>) => patients(ask({}, rest));
  const drug = event("treatment", { system: "RxNorm", code: "224905" }), surgery = event("procedure", snomed("172043006")), healthy = event("observation", snomed("102512003")), lab = event("measurement", a1c);
  assert.equal(await who({ hasAnyOf: [[drug, surgery]] }), 2);
  assert.equal(await who({ hasAnyOf: [[drug, surgery], [healthy, metastasis]] }), 2);
  assert.equal(await who({ has: [breast], hasAnyOf: [[drug, healthy]] }), 1);
  // Metastasis was on 2020-06-01 for 1, 2 and 3, and again on 2022-01-01 for 1. Person 1 took the drug on 2020-03-01 and 2021-03-01, 2 had surgery on 2020-03-01.
  assert.equal(await who({ has: [{ ...metastasis, timing: { when: "after", event: drug } }] }), 1);
  assert.equal(await who({ has: [{ ...surgery, timing: { when: "before", event: metastasis, withinDays: 90 } }] }), 0); // 92 days
  assert.equal(await who({ has: [{ ...surgery, timing: { when: "around", event: metastasis, withinDays: 180 } }] }), 1);
  assert.equal(await who({ hasAnyOf: [[{ ...drug, timing: { when: "before", event: metastasis } }, { ...surgery, timing: { when: "before", event: metastasis } }]] }), 2);
  // None in that time, so whoever lacks the other event has none either.
  assert.equal(await who({ lacks: [{ ...drug, timing: { when: "before", event: metastasis } }] }), 4);
  assert.equal(await who({ has: [drug], lacks: [{ ...drug, timing: { when: "after", event: metastasis } }] }), 0);
  assert.equal(await who({ has: [{ ...lab, value: { min: 6.5, unit: "%" }, timing: { when: "after", event: lab } }] }), 1);
});

test("a specimen can be placed around the first, the last or any of several events", async () => {
  // The drug was given on 2020-03-01 and 2021-03-01.
  const drug = event("treatment", { system: "RxNorm", code: "224905" });
  const n = async (on: string, timing: Omit<Timing, "event">) => (await openSite([{ id: 1, person: 1, on }])).patients(ask({ timing: { ...timing, event: drug } }));
  assert.deepEqual([await n("2020-06-01", { when: "after" }), await n("2020-06-01", { when: "after", occurrence: "last" }), await n("2021-06-01", { when: "after", occurrence: "last" })], [1, 0, 1]);
  assert.deepEqual([await n("2021-02-20", { when: "before", withinDays: 14 }), await n("2021-02-20", { when: "before", occurrence: "any", withinDays: 14 })], [0, 1]);
  assert.deepEqual([await n("2020-03-01", { when: "before" }), await n("2020-03-01", { when: "around", withinDays: 7 }), await n("2020-03-08", { when: "around", withinDays: 7 }), await n("2020-03-09", { when: "around", withinDays: 7 })], [0, 1, 1, 0]);
});

test("specimens can be asked for from one day", async () => {
  const { patients } = await openSite([
    { id: 1, person: 1, ml: 1 }, { id: 2, person: 1, type: tissue.code, on: "2020-01-01" },
    { id: 3, person: 2, ml: 1 }, { id: 4, person: 2, type: tissue.code, on: "2020-01-02" }, { id: 5, person: 2, ml: 1, on: "2020-01-02" }, { id: 6, person: 2, ml: 1, on: "2020-01-02" },
    { id: 7, person: 3, ml: 1 }, { id: 8, person: 3, type: tissue.code, on: "2020-01-02" },
  ]);
  const need = (sameDay: true | undefined, ...groups: Partial<SpecimenGroup>[]) => patients({ ...ask({}, { sameDay }), specimenGroups: groups.map((g) => ({ types: [plasma], ...g })) });
  assert.deepEqual([await need(undefined, {}, { types: [tissue] }), await need(true, {}, { types: [tissue] })], [3, 2]);
  assert.deepEqual([await need(undefined, { tubes: 2 }), await need(true, { tubes: 2 }), await need(true, { tubes: 3 })], [1, 1, 0]);
  assert.deepEqual([await need(undefined, { minTotalVolumeMl: 5 }), await need(true, { minTotalVolumeMl: 2 }), await need(true, { minTotalVolumeMl: 1 })], [0, 1, 3]);
});

test("specimen filters leave out what wasn't recorded", async () => {
  const { patients } = await openSite([
    { id: 1, person: 1, age: 64, ml: 1, thaws: 0, hours: 2, tube: "edta", kept: "frozen", analyses: ["proteomics", "rna-sequencing"] },
    { id: 2, person: 2, age: 65, ml: 0.5, thaws: 2, hours: 8, tube: "cfdna-stabilizer", kept: "frozen", analyses: ["proteomics"] },
    { id: 3, person: 3 },
    { id: 4, person: 4, type: "441652008", site: "76752008", age: 90, kept: "formalin-fixed", status: "tumor" },
  ]);
  const n = (group: Partial<SpecimenGroup>) => patients(ask(group));
  assert.deepEqual([await n({}), await n({ donorAge: { from: 65 } }), await n({ donorAge: { under: 65 } })], [3, 1, 1]);
  assert.deepEqual([await n({ collectionYear: { from: 2020, under: 2021 } }), await n({ collectionYear: { from: 2021 } }), await n({ collectionYear: { under: 2020 } })], [3, 0, 0]);
  assert.deepEqual([await n({ minVolumeMl: 0.5 }), await n({ maxFreezeThawCycles: 1 }), await n({ maxHoursToProcessing: 4 })], [2, 1, 1]);
  assert.deepEqual([await n({ tubeTypes: ["edta"] }), await n({ tubeTypes: ["edta", "cfdna-stabilizer", "heparin"] }), await n({ tubeTypes: ["heparin"] })], [1, 2, 0]);
  assert.deepEqual([await n({ preservations: ["frozen"] }), await n({ types: [tissue], tissueStatuses: ["tumor"], preservations: ["formalin-fixed"] }), await n({ types: [tissue], tissueStatuses: ["normal"] })], [2, 1, 0]);
  assert.deepEqual([await n({ analyses: ["proteomics"] }), await n({ analyses: ["proteomics", "rna-sequencing"] })], [2, 1]);
  assert.deepEqual([await n({ types: [tissue], bodySites: [snomed("76752008")] }), await n({ types: [tissue], bodySites: [snomed("71854001")] })], [1, 0]);
});

test("working in traced steps gives the same answer, twice in a row, and shows the question but no data", async () => {
  const { db, site } = await openSite([{ id: 1, person: 1, ml: 1 }, { id: 2, person: 1, on: "2021-01-01", ml: 1 }, { id: 3, person: 2 }]);
  const full: Query = {
    ...beforeAndAfter, sex: "female", lacks: [event("observation", snomed("77176002"))],
    specimenGroups: beforeAndAfter.specimenGroups.map((g) => ({ ...g, minVolumeMl: 0.5, timing: { ...g.timing!, withinDays: 365 } })),
  };
  for (const query of [beforeAndAfter, full]) {
    let ms = 0;
    const trace = tracer(() => ms++);
    assert.deepEqual(await site.answer(query, trace.step), await site.answer(query));
    assert.deepEqual(trace.steps.map((s) => s.name), ["codes", "cohort", "event_0", "group_0", "group_1", "matched", "matched_specimens", "release"]);
    const cohort = trace.steps[1]!;
    assert.match(cohort.text, /'SNOMED', '254837009'/);
    assert.doesNotMatch(trace.steps.slice(1).map((s) => s.text).join(), /\$\d/);
    assert.deepEqual([cohort.start, cohort.ms], [3, 1]);
    assert.deepEqual(await runQuery(db, query, [], trace.step), { patients: 1 });
  }
});

test("everyone counted has enough separate tubes in stock for every group", async () => {
  const day = { before: "2020-01-01", after: "2021-01-01" };
  const block = "441652008";
  const { patients } = await openSite([
    // 1 has three tubes, one of them large. 2 has used up what came after. 3 split a tube and some of it is left. 4 has none left of the tube, only one aliquot.
    { id: 1, person: 1, on: day.before, ml: 5 }, { id: 2, person: 1, on: day.after, ml: 1 }, { id: 3, person: 1, on: day.after, ml: 1 },
    { id: 4, person: 2, on: day.before, ml: 5 }, { id: 5, person: 2, on: day.after, available: false },
    { id: 6, person: 3, ml: 1 }, { id: 7, person: 3, parent: 6, ml: 1 },
    { id: 8, person: 4, available: false }, { id: 9, person: 4, parent: 8, ml: 1 }, { id: 10, person: 4, type: block },
  ]);
  const need = (...groups: Partial<SpecimenGroup>[]) => patients({ ...ask({}), specimenGroups: groups.map((g) => ({ types: [plasma], ...g })) });
  assert.deepEqual([await need({}), await need({ tubes: 2 }), await need({ tubes: 3 }), await need({ tubes: 4 })], [4, 2, 1, 0]);
  assert.equal(await patients(beforeAndAfter), 1);
  // One tube can't fill two places: 1 and 3 have another beside it, and only 1 has a large one.
  assert.equal(await need({}, { maxFreezeThawCycles: 5 }), 0, "nobody's handling is on record");
  assert.equal(await need({}, { minVolumeMl: 1 }), 2);
  assert.equal(await need({ minVolumeMl: 5 }, { minVolumeMl: 1 }), 1);
  assert.equal(await need({ minVolumeMl: 5 }, { minVolumeMl: 5 }), 0);
  // Three groups that pass two at a time but not all together.
  assert.equal(await need({ minVolumeMl: 1 }, { minVolumeMl: 1 }, { minVolumeMl: 0.5, tubes: 2 }), 0);
  assert.equal(await need({}, { types: [snomed(block)] }), 1);
  assert.equal(await need({ types: [plasma, snomed(block)] }, { types: [snomed(block)] }), 1);
});

test("the matching of tubes to groups agrees with trying every way", async () => {
  // Every person has a random set of tubes; each tube fits a random set of three groups, told apart by volume and handling.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const people = Array.from({ length: 5 }, () => Array.from({ length: random(6) }, () => ({ ml: [0.1, 1, 5][random(3)]!, thaws: random(3) })));
  const { patients } = await openSite(people.flatMap((tubes, p) => tubes.map((t, i) => ({ id: p * 10 + i + 1, person: p + 1, ...t }))));
  for (let i = 0; i < 60; i++) {
    const groups = Array.from({ length: 1 + random(4) }, () => ({ min: [undefined, 1, 5][random(3)] as 1 | 5 | undefined, max: [undefined, 0, 1][random(3)] as 0 | 1 | undefined, tubes: [undefined, 2, 3][random(3)] as 2 | 3 | undefined }));
    const places = groups.flatMap((g) => Array.from({ length: g.tubes ?? 1 }, () => g));
    const fill = (left: (typeof people)[number], [place, ...rest]: typeof places): boolean =>
      !place || left.some((t, at) => t.ml >= (place.min ?? 0) && t.thaws <= (place.max ?? 9) && fill(left.filter((_, j) => j !== at), rest));
    const query: Query = { ...ask({}), specimenGroups: groups.map((g) => ({ types: [plasma], ...(g.min && { minVolumeMl: g.min }), ...(g.max !== undefined && { maxFreezeThawCycles: g.max }), ...(g.tubes && { tubes: g.tubes }) })) };
    const expected = people.filter((tubes) => fill(tubes, places)).length;
    assert.equal(await patients(query), expected, JSON.stringify(groups));
    assert.equal(await patients({ ...query, specimenGroups: plainGroups(query.specimenGroups) }), expected, "written plainly");
  }
});

/** Whatever else an event or a specimen can be asked, on people 1 to 3 with one tube of plasma each on 2020-01-01. */
async function openDetailed(overrides: Partial<SitePack> = {}) {
  const opened = await openSite([1, 2, 3].map((n) => ({ id: n, person: n })), overrides);
  await opened.db.run(`
    UPDATE measurement SET range_low = 4, range_high = 5.6 WHERE measurement_concept_id = concept_for('LOINC', '4548-4') AND person_id = 1;
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, range_low, range_high)
      VALUES (20, 3, concept_for('LOINC', '4548-4'), '2021-01-01', 3.5, 4, 5.6), (21, 2, concept_for('LOINC', '4548-4'), '2021-02-01', 5.6, 4, 5.6);
    INSERT INTO observation VALUES (20, 1, concept_for('SNOMED', '1371415000'), '2021-06-01', concept_for('RxNorm', '224905')), (21, 2, concept_for('SNOMED', '1371415000'), '2021-06-01', NULL);
    UPDATE specimen_inventory SET tissue_status = 'tumor', tumor_origin = 'metastasis', tumor_percent = 30, rna_integrity = 7.2, viability_percent = 85, cells_millions = 5 WHERE specimen_id = 1;
    UPDATE specimen_inventory SET tissue_status = 'tumor', tumor_origin = 'primary', tumor_percent = 29.9 WHERE specimen_id = 2`);
  return opened;
}
const a1cResult = (result: RecordedEvent["result"]): RecordedEvent => ({ ...event("measurement", a1c), result });
const progression = event("observation", snomed("1371415000")), trastuzumab: Code = { system: "RxNorm", code: "224905" };

test("above and below normal follow the range that came with each result", async () => {
  const { db, patients } = await openDetailed();
  await checkStore(db);
  const who = (rest: Partial<Query>) => patients(ask({}, rest));
  assert.equal(await who({ has: [a1cResult("above-normal")] }), 1); // 8.0. The end of the range is still normal, and 6.0 came without a range
  assert.equal(await who({ has: [a1cResult("below-normal")] }), 1);
  assert.equal(await who({ lacks: [a1cResult("above-normal")] }), 2);
});

test("a response or progression can be the one on a named treatment", async () => {
  const { patients } = await openDetailed();
  const who = (rest: Partial<Query>) => patients(ask({}, rest));
  assert.equal(await who({ has: [progression] }), 2);
  assert.equal(await who({ has: [{ ...progression, onTreatment: [trastuzumab] }] }), 1);
  assert.equal(await who({ has: [{ ...progression, onTreatment: [{ system: "RxNorm", code: "6809" }] }] }), 0);
  assert.equal(await patients(ask({ timing: { when: "before", event: { ...progression, onTreatment: [trastuzumab] } } })), 1);
});

test("a window can start some time away from the event", async () => {
  const { patients } = await openDetailed();
  // The tube is 365 days after the diagnosis on 2019-01-01, and 152 days before the first metastasis on 2020-06-01.
  const near = (timing: Timing) => patients(ask({ timing }, { has: [breast] }));
  const cancer = event("diagnosis", snomed("363346000"));
  assert.deepEqual([await near({ when: "after", event: cancer, atLeastDays: 365 }), await near({ when: "after", event: cancer, atLeastDays: 730 })], [2, 0]);
  assert.deepEqual([await near({ when: "before", event: metastasis, atLeastDays: 90 }), await near({ when: "before", event: metastasis, atLeastDays: 180 })], [2, 0]);
  assert.deepEqual([await near({ when: "before", event: metastasis, atLeastDays: 90, withinDays: 180 }), await near({ when: "before", event: metastasis, atLeastDays: 30, withinDays: 90 })], [2, 0]);
});

test("tumor content and the state of RNA and cells are asked of single specimens", async () => {
  const { db, patients } = await openDetailed();
  await checkStore(db);
  const counts = async (...groups: Partial<SpecimenGroup>[]) => {
    const found: number[] = [];
    for (const group of groups) found.push(await patients(ask(group)));
    return found;
  };
  assert.deepEqual(await counts({ tumorOrigins: ["primary"] }, { tumorOrigins: ["metastasis"] }, { tumorOrigins: ["primary", "metastasis"] }), [1, 1, 2]);
  assert.deepEqual(await counts({ minTumorPercent: 20 }, { minTumorPercent: 30 }, { minRnaIntegrity: 7 }, { minRnaIntegrity: 8 }), [2, 1, 1, 0]);
  assert.deepEqual(await counts({ minViabilityPercent: 80 }, { minViabilityPercent: 90 }, { minCellsMillions: 5 }, { minCellsMillions: 10 }), [1, 0, 1, 0]);
});

test("a mutation is under its gene and a drug under its class, though they come from other code systems", async () => {
  const { db, patients } = await openSite([1, 2, 3].map((n) => ({ id: n, person: n })));
  await db.run(`
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_concept_id) VALUES (30, 3, concept_for('ClinVar', '12578'), '2020-01-01', 45884084);
    INSERT INTO drug_exposure VALUES (30, 3, concept_for('RxNorm', '1991302'), '2020-01-01')`);
  const who = (...has: RecordedEvent[]) => patients(ask({}, { has }));
  const kras = (system: Code["system"], code: string): RecordedEvent => ({ ...event("measurement", { system, code }), result: "positive" });
  assert.equal(await who(kras("ClinVar", "12578")), 1);
  assert.equal(await who(kras("LOINC", "21702-6")), 1);
  assert.equal(await who(event("treatment", { system: "MED-RT", code: "N0000178480" })), 1);
});

test("a condition the site can't check is named, and the count is an upper limit without it", async () => {
  // Enough people to show: 1 to 5 as above, and 100 more with breast cancer, 40 of them smokers.
  const { db } = await openSite([]);
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 200) r(i);
    INSERT INTO condition_occurrence SELECT i, i, concept_for('SNOMED', '254837009'), DATE '2019-01-01' FROM range(100, 200) r(i);
    INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date) SELECT i, i, concept_for('SNOMED', '77176002'), DATE '2019-01-01' FROM range(100, 140) r(i);
    INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id) SELECT i, i, concept_for('LOINC', '4548-4'), DATE '2019-06-01', 7.0, NULL FROM range(100, 160) r(i);
    INSERT INTO specimen SELECT i, i, concept_for('SNOMED', '119361006'), DATE '2020-01-01', NULL FROM range(100, 200) r(i);
    INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, donor_age, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status) SELECT specimen_id, NULL, true, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM specimen;
    INSERT INTO specimen_permitted_use SELECT specimen_id, 'academic-research' FROM specimen`);
  const charges: Charge[][] = [];
  const open = (settings: Partial<SitePack>) => Site.open(db, { ...pack, ...settings }, { noise: () => 0.5, ledger: { spend: async (c) => { charges.push(c); return true; } } });
  const all = pack.capabilities, without = (...gone: string[]) => ({ capabilities: all.filter((c) => !gone.includes(c)) });
  const smoker = event("observation", snomed("77176002")), ductal = event("diagnosis", snomed("408643008")), lab = event("measurement", a1c);
  /** What it couldn't check, and how many patients at most. */
  const said = async (settings: Partial<SitePack>, query: Query) => {
    const answer = await (await open(settings)).answer(query);
    if (answer.status !== "indeterminate") return [answer.status, "patients" in answer ? answer.patients : null];
    return [answer.undetermined.map((u) => [u.path, u.why, u.code?.code, ...(u.usedInstead ?? []).map((c) => c.code)].filter(Boolean).join(" ")), answer.upTo && answer.upTo.patients];
  };
  assert.deepEqual(await said({}, ask({}, { has: [breast], lacks: [smoker] })), ["answered", 60]);

  // An exclusion or a detail that isn't recorded is left out.
  assert.deepEqual(await said(without("observation"), ask({}, { has: [breast], lacks: [smoker] })), [["lacks[0].type not-recorded"], 100]);
  assert.deepEqual(await said({ doesNotRecord: { observation: smoker.codes } }, ask({}, { has: [breast], lacks: [smoker] })), [["lacks[0].codes not-recorded 77176002"], 100]);
  assert.deepEqual(await said({ ...without("sex", "volume", "body-site") }, ask({ minVolumeMl: 1, minTotalVolumeMl: 5, bodySites: [snomed("76752008")] }, { sex: "male", has: [breast] })),
    [["sex not-recorded", "specimenGroups[0].bodySites not-recorded", "specimenGroups[0].minVolumeMl not-recorded", "specimenGroups[0].minTotalVolumeMl not-recorded"], 100]);
  // With one code of an exclusion checked, that one still excludes.
  assert.deepEqual(await said({}, ask({}, { has: [breast], lacks: [event("observation", smoker.codes[0]!, snomed("999999999"))] })), [["lacks[0].codes not-recorded 999999999"], 60]);

  // Without normal ranges it can still say who had the test, and without the treatment who progressed.
  assert.deepEqual(await said(without("reference-range"), ask({}, { has: [a1cResult("above-normal")] })), [["has[0].result not-recorded 4548-4"], 60]);
  assert.deepEqual(await said({}, ask({}, { has: [{ ...breast, type: "measurement", codes: metastasis.codes, result: "above-normal" }] })), ["too-few", null]);
  assert.deepEqual(await said(without("reference-range"), ask({}, { has: [breast], lacks: [a1cResult("above-normal")] })), [["lacks[0].result not-recorded 4548-4"], 100]);
  const treated = { ...smoker, onTreatment: [trastuzumab] };
  assert.deepEqual(await said(without("observation-treatment"), ask({}, { has: [treated] })), [["has[0].onTreatment not-recorded"], 40]);
  assert.deepEqual(await said({ recordsOnly: { treatment: [{ system: "RxNorm", code: "6809" }] } }, ask({}, { has: [treated] })), [["has[0].onTreatment not-recorded 224905"], 40]);
  assert.deepEqual(await said(without("observation-treatment"), ask({}, { has: [breast], lacks: [treated] })), [["lacks[0].onTreatment not-recorded"], 100]);

  // A code finer than the site's own is widened to the closest it has.
  const organ = { doesNotRecord: { diagnosis: ductal.codes } };
  assert.deepEqual(await said(organ, ask({}, { has: [ductal] })), [["has[0].codes not-recorded 408643008 254837009"], 100]);
  assert.deepEqual(await said({}, ask({}, { has: [{ ...lab, value: { min: 48, unit: "mmol/mol" } }] })), [["has[0].value other-unit 4548-4"], 60]);
  // Under both parents if it has two that don't cover each other, since its patients may be filed under either.
  const lung = event("diagnosis", snomed("363358000"));
  assert.deepEqual(await said({ doesNotRecord: { diagnosis: lung.codes } }, ask({}, { has: [lung] })), [["has[0].codes not-recorded 363358000 363346000 50043002"], 100]);
  // Not in an exclusion: that would leave out people who fit.
  assert.deepEqual(await said(organ, ask({}, { has: [lab], lacks: [ductal] })), [["lacks[0].codes not-recorded 408643008"], 60]);
  // Nothing can be placed around a wider event, which may have come earlier.
  assert.deepEqual(await said(organ, ask({ timing: { when: "before", event: ductal } })), [["specimenGroups[0].timing.event.codes not-recorded 408643008 254837009", "specimenGroups[0].timing not-recorded"], 100]);

  // If it can't tell who has the disease at all, any count would be about other people.
  const cancerOnly = { recordsOnly: { diagnosis: [snomed("363346000")] } };
  for (const [settings, code] of [[cancerOnly, "44054006"], [{}, "999999999"], [{}, plasma.code]] as const) {
    assert.deepEqual(await said(settings, ask({}, { has: [event("diagnosis", snomed(code))] })), [[`has[0].codes not-recorded ${code}`], null]);
  }
  assert.deepEqual(await said(cancerOnly, ask({}, { has: [breast] })), ["answered", 100]);
  // Around any of a wider event still holds. Around the first doesn't, and an exclusion needs the exact one.
  assert.deepEqual(await said(organ, ask({ timing: { when: "after", event: ductal, occurrence: "any" } })), [["specimenGroups[0].timing.event.codes not-recorded 408643008 254837009"], 100]);
  assert.deepEqual(await said(organ, ask({}, { has: [{ ...lab, timing: { when: "after", event: ductal } }] })), [["has[0].timing.event.codes not-recorded 408643008 254837009", "has[0].timing not-recorded"], 60]);
  assert.deepEqual(await said(organ, ask({}, { has: [breast], lacks: [{ ...lab, timing: { when: "after", event: ductal } }] })), [["lacks[0].timing.event.codes not-recorded 408643008", "lacks[0] not-recorded"], 100]);
  assert.deepEqual(await said(organ, ask({}, { hasAnyOf: [[ductal, smoker]] })), [["hasAnyOf[0][0].codes not-recorded 408643008 254837009"], 100]);
  assert.deepEqual(await said(without("observation"), ask({}, { hasAnyOf: [[breast, smoker]] })), [["hasAnyOf[0][1].type not-recorded"], null]);
  assert.deepEqual(await said(without("specimen-date"), ask({ timing: { when: "after", event: breast }, collectionYear: { from: 2020 } }, { sameDay: true })),
    [["specimenGroups[0].collectionYear not-recorded", "specimenGroups[0].timing not-recorded", "sameDay not-recorded"], 100]);
  assert.deepEqual(await said(without("measurement"), beforeAndAfter), [["specimenGroups[0].timing.event.type not-recorded", "specimenGroups[1].timing.event.type not-recorded"], null]);
  assert.deepEqual(await said(without("specimen-type"), ask({})), [["specimenGroups[0].types not-recorded"], null]);
  assert.deepEqual(await said({}, ask({ types: [snomed("999999999")] })), [["specimenGroups[0].types not-recorded 999999999"], null]);

  // The same noise and the same charge as asking the wider question, so nothing more is given away.
  charges.length = 0;
  await said(organ, ask({}, { has: [ductal] }));
  await said(organ, ask({}, { has: [breast] }));
  assert.deepEqual(charges[0], charges[1]);
  // A breakdown wouldn't be an upper limit, so there is none, and none is charged.
  const split = await (await open(organ)).answer(ask({}, { has: [ductal], breakdown: "sex" }));
  assert.ok(split.status === "indeterminate" && split.upTo && !("breakdown" in split.upTo));
  assert.deepEqual(charges[2], charges[0]);
  // Too few with fewer conditions is too few.
  assert.deepEqual(await said(without("observation"), ask({ types: [serum] }, { has: [breast], lacks: [smoker] })), ["too-few", null]);
});

test("only specimens that may be used for all of the intended use count", async () => {
  const both: Use[] = ["academic-research", "commercial-research"];
  const { db, site, patients } = await openSite([
    { id: 1, person: 1, uses: both }, { id: 2, person: 1, uses: ["academic-research"] },
    { id: 3, person: 2, uses: ["academic-research", "ai-training"] }, { id: 4, person: 4, uses: [...both, "ai-training"], type: serum.code },
  ]);
  await checkStore(db);
  const anyBlood = { types: [snomed("119297000")] };
  const use = (...intendedUse: Use[]) => patients(ask(anyBlood, { intendedUse }));
  assert.deepEqual(await use("academic-research"), 3);
  assert.deepEqual(await use("commercial-research"), 2);
  assert.deepEqual(await use("commercial-research", "ai-training"), 1);
  assert.deepEqual(await use("commercial-research", "genetic-research"), 0);
  // Each group on its own: this patient's plasma allows commercial use only once.
  assert.deepEqual(await patients({ ...ask({}), intendedUse: ["commercial-research"], specimenGroups: [{ types: [plasma] }, { types: [serum] }] }), 0);
  // The hospital's own terms count too, for exactly the types they name.
  assert.deepEqual(await runQuery(db, ask(anyBlood), [serum]), { patients: 2 });
  assert.deepEqual([...await runSplit(db, ask(anyBlood), [serum], "specimen-type", "2026-12-01")], [[plasma.code, 2]]);
  assert.equal((await site.answer(ask({}, { intendedUse: ["ai-training", "commercial-research"] }))).status, "too-few");
});

test("a hospital declines a use its terms never offer, whoever its patients are", async () => {
  const price = { priceUsd: 1, per: "specimen", turnaroundDays: 1 } as const;
  const terms: SitePack["terms"] = [
    { ...price, specimenTypes: [plasma], permittedUses: ["academic-research"] }, { ...price, specimenTypes: [serum], permittedUses: ["academic-research", "commercial-research"] },
  ];
  const { site } = await openSite([], { terms });
  const status = async (...types: Code[]) => (await site.answer(ask({ types }, { intendedUse: ["commercial-research"] }))).status;
  assert.deepEqual(await site.answer(ask({}, { intendedUse: ["commercial-research"] })), { status: "declined", why: "intended-use" });
  assert.equal(await status(serum), "too-few");
  assert.equal(await status(plasma, serum), "too-few");
  assert.equal(await status(snomed("119297000")), "too-few", "blood covers serum");
  assert.equal(await status(tissue), "too-few", "no terms for tissue");
  assert.equal(await status(plasma, tissue), "declined", "tissue isn't on offer");
  assert.equal((await site.answer(ask({}))).status, "too-few");
  // Even if it can't check the question either.
  assert.equal((await site.answer(ask({}, { intendedUse: ["commercial-research"], has: [event("diagnosis", snomed("999999999"))] }))).status, "declined");
});

test("a patient's specimens can add up to a volume, or to separate days", async () => {
  const { db, patients } = await openSite([
    { id: 1, person: 1, ml: 1 }, { id: 2, person: 1, ml: 1 }, { id: 3, person: 1, ml: 1, on: "2020-02-01", available: false }, { id: 4, person: 1, on: "2020-03-01" },
    { id: 5, person: 2, ml: 2 }, { id: 6, person: 2, ml: 5, type: serum.code },
    { id: 7, person: 3 },
  ]);
  assert.equal(await patients(ask({ minTotalVolumeMl: 2 })), 2);
  assert.equal(await patients(ask({ minTotalVolumeMl: 5 })), 0); // serum doesn't add to plasma
  assert.equal(await patients(ask({ minTotalVolumeMl: 2, minVolumeMl: 2 })), 1);
  assert.deepEqual([await patients(ask({ minDraws: 2 })), await patients(ask({ minDraws: 3 }))], [1, 0], "the draw of 1 February is used up");
  // Three tubes from two days are enough for two draws and three tubes, but not for two draws and four tubes.
  assert.deepEqual([await patients(ask({ minDraws: 2, tubes: 3 })), await patients(ask({ minDraws: 2, tubes: 4 }))], [1, 0]);
  const drops = await openSite(Array.from({ length: 50 }, (_, i) => ({ id: i + 1, person: 1, ml: 0.1 })));
  assert.equal(await drops.patients(ask({ minTotalVolumeMl: 5 })), 1);
  // Traced in steps, it is the same.
  const query = ask({ minTotalVolumeMl: 2, minDraws: 2 });
  assert.deepEqual(await runQuery(db, query, [], tracer(() => 0).step), await runQuery(db, query, []));
  assert.equal(await patients(query), 1);
});

test("the same question gets the same noise and one charge, however it is written", async () => {
  const { db } = await openSite([]);
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 300) r(i);
    INSERT INTO specimen SELECT i * 10 + k, i, concept_for('SNOMED', CASE k WHEN 0 THEN '119361006' ELSE '119364003' END), DATE '2020-01-01', NULL FROM range(100, 300) r(i), range(0, 3) s(k);
    INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, donor_age, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status) SELECT specimen_id, NULL, true, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM specimen;
    INSERT INTO specimen_permitted_use SELECT specimen_id, 'academic-research' FROM specimen`);
  await db.run("UPDATE specimen_inventory SET volume_ml = 1");
  await db.run("UPDATE cdm_source SET build_id = '00000000-0000-0000-0000-000000000001'");
  const charges: Charge[][] = [];
  const site = await Site.open(db, { ...pack, alwaysPermitted: ["genetic-research"], collectingSince: 2012, recordsValues: {
    tubeTypes: [{ specimenTypes: [plasma], values: ["edta", "cfdna-stabilizer"], always: true }, { specimenTypes: [serum], values: ["serum-separator"], always: true }, { specimenTypes: [snomed("258580003")], values: ["edta"], always: false }, { values: [], always: false }],
    preservations: [{ specimenTypes: [snomed("441652008")], values: ["formalin-fixed"], always: true }, { values: ["frozen"], always: true }],
  } }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return true; } } });
  /** Each question in turn, by the first one that it shares its noise with. */
  const same = async (...groups: Partial<SpecimenGroup>[][]) => {
    charges.length = 0;
    for (const g of groups) await site.answer({ ...ask({}), specimenGroups: g.map((x) => ({ types: [plasma], ...x })) });
    assert.ok(charges.every((c) => c.length === 1 && c[0]!.epsilon === 0.5));
    const questions = charges.map((c) => c[0]!.question);
    return questions.map((q) => questions.indexOf(q));
  };
  const other = { types: [serum] };
  assert.deepEqual(await same([{}, other], [other, {}]), [0, 0]);
  // The same group twice needs two tubes, and so does asking for two.
  assert.deepEqual(await same([{}, {}], [{ tubes: 2 }], [{}], [{}, other, {}], [other, { tubes: 2 }]), [0, 0, 2, 3, 3]);
  // Tubes that the draws need anyway, and a total that the tubes always reach, change nothing.
  assert.deepEqual(await same([{ minDraws: 3 }], [{ minDraws: 3, tubes: 2 }], [{ minDraws: 3, tubes: 3 }], [{ minDraws: 3, tubes: 4 }]), [0, 0, 0, 3]);
  assert.deepEqual(await same([{ minVolumeMl: 1 }], [{ minVolumeMl: 1, minTotalVolumeMl: 0.5 }], [{ minVolumeMl: 1, minTotalVolumeMl: 1 }], [{ minVolumeMl: 1, minTotalVolumeMl: 2 }]), [0, 0, 0, 3]);
  assert.deepEqual(await same([{ minVolumeMl: 1, tubes: 2 }], [{ minVolumeMl: 1, tubes: 2, minTotalVolumeMl: 2 }], [{ minVolumeMl: 1, minTotalVolumeMl: 2 }, { minVolumeMl: 1, minTotalVolumeMl: 2 }]), [0, 0, 0]);
  // Two tubes each from everyone counted.
  const two = await site.answer(ask({ types: [serum], tubes: 2 })), one = await site.answer(ask({ types: [serum] }));
  assert.ok(two.status === "answered" && two.specimens === 2 * two.patients && one.status === "answered" && one.specimens === one.patients);
  // Groups that the same tubes fit, whatever they add up to.
  assert.deepEqual(await same([{ minDraws: 3 }, {}], [{ minDraws: 3, tubes: 4 }], [{}, { minDraws: 2 }, { tubes: 2, minDraws: 3 }]), [0, 0, 2]);
  assert.deepEqual(await same([{ minVolumeMl: 0.5, tubes: 2 }, { minVolumeMl: 0.5, minTotalVolumeMl: 1 }], [{ minVolumeMl: 0.5, tubes: 3 }]), [0, 0]);
  // Conditions that say the same in another way.
  const smoker = event("observation", snomed("77176002")), either = event("diagnosis", ...breast.codes, snomed("38341003"));
  const hypertension = event("diagnosis", snomed("38341003"));
  const alike = async (...queries: Partial<Query>[]) => {
    charges.length = 0;
    for (const q of queries) await site.answer(ask({}, q));
    const questions = charges.map((c) => c[0]!.question);
    return questions.map((q) => questions.indexOf(q));
  };
  assert.deepEqual(await alike({ has: [either] }, { hasAnyOf: [[breast, hypertension]] }, { has: [either], hasAnyOf: [[either, smoker]] }, { hasAnyOf: [[breast, smoker, hypertension]] }, { hasAnyOf: [[smoker, either]] }), [0, 0, 0, 3, 3]);
  assert.deepEqual(await alike({ lacks: [breast, hypertension] }, { lacks: [either] }), [0, 0]);
  assert.deepEqual(await alike({ sameDay: true }, {}), [0, 0]);
  // An event at some time adds nothing to the same event at any time, or the other way round.
  const near = { ...breast, timing: { when: "after", event: smoker } } as const, nearAll = { ...either, timing: near.timing };
  assert.deepEqual(await alike({ lacks: [breast] }, { lacks: [breast, near] }, { lacks: [near] }, { lacks: [either, near] }, { lacks: [nearAll, breast, hypertension] }), [0, 0, 2, 3, 3]);
  assert.deepEqual(await alike({ hasAnyOf: [[breast, metastasis]] }, { hasAnyOf: [[near, breast, metastasis]] }, { hasAnyOf: [[near, metastasis]] }), [0, 0, 2]);
  assert.deepEqual(await alike({ has: [near] }, { has: [near, breast] }, { has: [near, either, smoker] }, { has: [near], hasAnyOf: [[breast, metastasis]] }, { has: [breast] }), [0, 0, 0, 0, 4]);
  // The data are from 2026-12-01, and the first specimen from 2012, which can read 2011.
  const years = (from?: number, under?: number) => ({ specimenGroups: [{ types: [plasma], collectionYear: { ...(from && { from }), ...(under && { under }) } }] });
  assert.deepEqual(await alike({}, years(2011), years(1990, 2027), years(undefined, 2030), years(2012), years(2012, 2027), years(2011, 2026)), [0, 0, 0, 0, 4, 4, 6]);
  const timed = (timing: Omit<Timing, "event">, rest: Partial<Query> = {}) => ({ specimenGroups: [{ types: [plasma], timing: { ...timing, event: smoker } }], ...rest });
  assert.deepEqual(await alike(timed({ when: "after" }), timed({ when: "after", occurrence: "any" }), timed({ when: "after" }, { has: [smoker] }), timed({ when: "after", occurrence: "last" })), [0, 0, 0, 3]);
  assert.deepEqual(await alike(timed({ when: "before", occurrence: "any" }), timed({ when: "before", occurrence: "last" }), timed({ when: "before" })), [0, 0, 2]);
  // Values that such a specimen can't have, or one that all of them have, add nothing.
  const of = (types: Code[], fields: Partial<SpecimenGroup> = {}) => ({ specimenGroups: [{ types, ...fields }] }), blood = snomed("119297000"), whole = snomed("258580003"), block = snomed("441652008");
  assert.deepEqual(await alike(of([plasma], { tubeTypes: ["edta"] }), of([plasma], { tubeTypes: ["edta", "heparin", "serum-separator"] }), of([plasma, serum], { tubeTypes: ["edta"] }), of([plasma], { tubeTypes: ["edta"], preservations: ["frozen", "dried"] }), of([plasma])), [0, 0, 0, 0, 4]);
  assert.deepEqual(await alike(of([plasma]), of([plasma], { tubeTypes: ["edta", "cfdna-stabilizer"] }), of([plasma], { preservations: ["frozen"] }), of([plasma, block], { preservations: ["frozen", "frozen"] })), [0, 0, 0, 0]);
  assert.deepEqual(await alike(of([serum]), of([blood], { tubeTypes: ["serum-separator"] }), of([plasma, serum], { tubeTypes: ["serum-separator", "citrate"] }), of([blood])), [0, 0, 0, 3]);
  // Frozen leaves the blocks out of tissue, and whole blood doesn't always have a tube on record.
  assert.deepEqual(await alike(of([tissue]), of([tissue], { preservations: ["frozen"] }), of([tissue], { preservations: ["formalin-fixed"] }), of([block]), of([tissue, block])), [0, 1, 2, 2, 0]);
  assert.deepEqual(await alike(of([whole]), of([whole], { tubeTypes: ["edta"] }), of([whole], { tubeTypes: ["edta", "citrate"] })), [0, 1, 1]);
  // Only blood has a tube, and all blood is frozen.
  assert.deepEqual(await alike(of([snomed("123038009")], { tubeTypes: ["edta"] }), of([snomed("123038009")], { tubeTypes: ["edta"], preservations: ["frozen"] })), [0, 0]);
  // Nobody.
  assert.deepEqual(await alike(of([plasma], { tubeTypes: ["heparin"] }), of([plasma], { tubeTypes: ["citrate", "no-additive"] })), [0, 0]);
  // Types and body sites that nothing here can be filed under. Blood is then the kinds of blood that are.
  const colon = snomed("71854001"), breastSite = snomed("76752008"), heart = snomed("80891009");
  const filed = await Site.open(db, { ...pack, collectsOnly: { specimenTypes: [plasma, serum, tissue, block], bodySites: [colon, breastSite] } }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return true; } } });
  const alikeFiled = async (...queries: Partial<Query>[]) => {
    charges.length = 0;
    for (const q of queries) await filed.answer(ask({}, q));
    const questions = charges.map((c) => c[0]!.question);
    return questions.map((q) => questions.indexOf(q));
  };
  assert.deepEqual(await alikeFiled(of([plasma]), of([plasma, whole]), of([plasma, snomed("119342007"), snomed("122575003")]), of([blood]), of([plasma, serum]), of([blood, whole])), [0, 0, 0, 3, 3, 3]);
  assert.deepEqual(await alikeFiled(of([tissue], { bodySites: [colon] }), of([tissue, block], { bodySites: [heart, colon] }), of([tissue], { bodySites: [colon, breastSite] })), [0, 0, 2]);
  assert.deepEqual(await alikeFiled(of([whole]), of([snomed("119342007")], { minVolumeMl: 1 }), of([tissue], { bodySites: [heart] }), { ...of([whole]), has: [breast] }), [0, 0, 0, 0]);
  const sitesOnly = await Site.open(db, { ...pack, collectsOnly: { bodySites: [colon] } }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return true; } } });
  charges.length = 0;
  for (const types of [[tissue], [block]]) await sitesOnly.answer(ask({ types, bodySites: [heart] }));
  assert.equal(charges[0]![0]!.question, charges[1]![0]!.question);
  // How many tubes a total takes differs per patient, so there is no number, even where the total is idle.
  const total = await site.answer(ask({ types: [serum], minVolumeMl: 1, minTotalVolumeMl: 1 }));
  assert.ok(total.status === "answered" && total.specimens === null);
  // A use everyone here allows is no reason for a second look at the same count.
  assert.deepEqual(await site.answer(ask({}, { intendedUse: ["academic-research", "genetic-research"] })), await site.answer(ask({})));
  assert.equal(charges.at(-1)![0]!.question, charges.at(-2)![0]!.question);
  // Unless the terms then leave out a type it asks for. A type it doesn't ask for makes no difference.
  const price = { priceUsd: 1, per: "specimen", turnaroundDays: 1 } as const;
  const priced = await Site.open(db, { ...pack, alwaysPermitted: ["genetic-research"], terms: [
    { ...price, specimenTypes: [plasma], permittedUses: ["academic-research", "genetic-research"] }, { ...price, specimenTypes: [serum], permittedUses: ["academic-research"] },
  ] }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return true; } } });
  const keys = async (...types: Code[]) => {
    for (const intendedUse of [["academic-research"], ["academic-research", "genetic-research"]] as Use[][]) await priced.answer(ask({ types }, { intendedUse }));
    return new Set(charges.slice(-2).map((c) => c[0]!.question)).size;
  };
  assert.deepEqual([await keys(plasma), await keys(plasma, serum)], [1, 2]);
});

test("a condition that another one already covers gets no noise of its own", async () => {
  const { db } = await openSite([]);
  const charges: Charge[][] = [], cells = snomed("404798000"), block = snomed("441652008");
  const site = await Site.open(db, { ...pack, measuresOnly: { minViabilityPercent: [cells], minTumorPercent: [tissue, block] } }, { noise: () => 0.5, ledger: { spend: async (c) => { charges.push(c); return true; } } });
  /** Each question in turn, by the first one that it shares its noise with. */
  const alike = async (...queries: Partial<Query>[]) => {
    charges.length = 0;
    for (const q of queries) await site.answer(ask({}, q));
    const questions = charges.map((c) => c[0]!.question);
    return questions.map((q) => questions.indexOf(q));
  };
  const loinc = (code: string): Code => ({ system: "LOINC", code }), found = (...codes: Code[]) => ({ ...event("measurement", ...codes), result: "positive" as const });
  // Narrower codes beside a wider one: a mutation under its gene, a drug under its class.
  const gene = loinc("21702-6"), g12c: Code = { system: "ClinVar", code: "12578" }, kinase: Code = { system: "MED-RT", code: "N0000175605" }, osimertinib: Code = { system: "RxNorm", code: "1721560" };
  assert.deepEqual(await alike({ has: [found(gene)] }, { has: [found(gene, g12c)] }, { has: [found(gene), found(g12c)] }, { has: [found(g12c)] }, { hasAnyOf: [[found(gene), found(g12c)]] }), [0, 0, 2, 2, 0]);
  const progressed = (...onTreatment: Code[]) => ({ ...event("observation", snomed("1371415000")), onTreatment });
  assert.deepEqual(await alike({ has: [progressed(kinase)] }, { has: [progressed(kinase, osimertinib)] }, { hasAnyOf: [[progressed(osimertinib), progressed(kinase)]] }, { has: [progressed(kinase), progressed(osimertinib)] }, { has: [progressed(osimertinib)] }), [0, 0, 0, 3, 3]);
  assert.deepEqual(await alike({ lacks: [event("treatment", kinase)] }, { lacks: [event("treatment", osimertinib), event("treatment", kinase)] }), [0, 0]);
  // A looser time, range or list beside a stricter one.
  const drug = event("treatment", osimertinib), at = (timing: Omit<Timing, "event" | "when">, when: Timing["when"] = "after") => ({ ...drug, timing: { when, event: breast, ...timing } });
  assert.deepEqual(await alike({ has: [at({ withinDays: 30 })] }, { has: [at({ withinDays: 30 }), at({ withinDays: 60 }), at({ withinDays: 90 }, "around"), at({ occurrence: "any" })] }, { has: [at({ withinDays: 60 })] }, { has: [at({ withinDays: 30 }), at({ withinDays: 60 }, "before")] }), [0, 0, 2, 3]);
  assert.deepEqual(await alike({ has: [at({ atLeastDays: 365 })] }, { has: [at({ atLeastDays: 365 }), at({ atLeastDays: 90 }), at({})] }, { hasAnyOf: [[at({ atLeastDays: 365 }), at({ atLeastDays: 90 })]] }, { lacks: [at({ atLeastDays: 90 })] }, { lacks: [at({ atLeastDays: 90 }), at({ atLeastDays: 365 })] }), [0, 0, 2, 3, 3]);
  const value = (code: string, unit: string, range: { min?: number; max?: number }) => ({ ...event("measurement", loinc(code)), value: { ...range, unit } }), sugar = (min: number) => value("4548-4", "%", { min });
  assert.deepEqual(await alike({ has: [sugar(7)] }, { has: [sugar(7), sugar(6), event("measurement", a1c)] }, { has: [sugar(6)] }, { hasAnyOf: [[sugar(7), sugar(6)]] }), [0, 0, 2, 2]);
  assert.deepEqual(await alike({ hasAnyOf: [[breast, drug]] }, { hasAnyOf: [[breast, drug], [breast, drug, metastasis]] }, { hasAnyOf: [[breast, drug], [drug, breast]] }), [0, 0, 0]);
  // Beyond a scale, or between two of its whole numbers.
  const gleason = (range: { min?: number; max?: number }) => ({ has: [value("35266-6", "{score}", range)] });
  assert.deepEqual(await alike(gleason({ min: 7 }), gleason({ min: 6.1 }), gleason({ min: 7, max: 110 }), gleason({ min: 8 }), gleason({ min: 11 }), gleason({ min: 7.1, max: 7.9 }), gleason({ min: 1 }), { has: [event("measurement", loinc("35266-6"))] }), [0, 0, 0, 3, 4, 4, 6, 6]);
  assert.deepEqual(await alike({ has: [value("4548-4", "%", { max: 110 })] }, { has: [value("4548-4", "%", { max: 9000 })] }, { has: [sugar(6.1)] }, { has: [sugar(6.2)] }), [0, 0, 2, 3]);
  // Types that never have the number, and what only tumor tissue has.
  const of = (types: Code[], fields: Partial<SpecimenGroup>) => ({ specimenGroups: [{ types, ...fields }] });
  assert.deepEqual(await alike(of([cells], { minViabilityPercent: 80 }), of([cells, plasma, serum], { minViabilityPercent: 80 }), of([cells, plasma], {}), of([plasma], { minViabilityPercent: 80 }), of([serum], { minViabilityPercent: 90 })), [0, 0, 2, 3, 3]);
  assert.deepEqual(await alike(of([tissue], { tumorOrigins: ["metastasis"] }), of([tissue], { tumorOrigins: ["metastasis"], tissueStatuses: ["tumor", "normal"] }), of([tissue], { tumorOrigins: ["primary", "metastasis"] }), of([tissue], { tissueStatuses: ["tumor"] }),
    of([tissue], { tumorOrigins: ["primary"], tissueStatuses: ["normal"] }), of([tissue], { minTumorPercent: 20, tissueStatuses: ["affected"] }), of([tissue], { minTumorPercent: 20 }), of([tissue, plasma], { minTumorPercent: 20, tissueStatuses: ["tumor"] }), of([plasma], { minTumorPercent: 20 })), [0, 0, 2, 3, 4, 4, 6, 6, 4]);
});

test("a breakdown counts patients per group, each in only so many", async () => {
  const { db } = await openSite([
    // Five years, of which three count.
    ...["2016", "2017", "2018", "2019", "2020", "2020"].map((year, i) => ({ id: i + 1, person: 1, on: `${year}-05-01`, age: 40 + i })),
    { id: 10, person: 3, on: "2020-01-01", age: 90 },
    { id: 11, person: 5, on: "1999-01-01" },
    { id: 12, person: 5, on: "1998-01-01", type: serum.code },
  ]);
  const split = async (by: Breakdown, query = ask({ types: [snomed("123038009")] })) => Object.fromEntries([...await runSplit(db, query, [], by, "2026-12-01")].sort());
  const mine = await split("collection-year", ask({}, { has: [breast] }));
  assert.equal(Object.keys(mine).length, 3);
  assert.deepEqual(await split("collection-year", ask({}, { has: [breast] })), mine);
  assert.deepEqual(await split("collection-year", ask({}, { has: [event("observation", snomed("102512003"))] })), { earlier: 1 });
  assert.deepEqual(await split("donor-age"), { "40-49": 1, "90+": 1, "not recorded": 1 });
  assert.deepEqual(await split("sex"), { female: 1, male: 1, "not recorded": 1 });
  assert.deepEqual(await split("specimen-type"), { [plasma.code]: 3, [serum.code]: 1 });
  assert.deepEqual(await split("sex", ask({}, { sex: "male" })), { male: 1 });
});

test("one patient moves a breakdown by at most the number of groups the noise covers", async () => {
  const tubes = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1, person: 1 + (i % 5), on: `${2010 + ((i * 7) % 17)}-05-01`, age: (i * 13) % 91, type: [plasma.code, serum.code, "258566005", "122575003", "119339001"][(i * 3) % 5]!,
  }));
  const query = ask({ types: [snomed("123038009")] });
  const everyone = await openSite(tubes);
  for (const without of [1, 2, 3, 4, 5]) {
    const others = await openSite(tubes.filter((t) => t.person !== without));
    for (const by of Breakdown.options) {
      const [a, b] = [await runSplit(everyone.db, query, [], by, "2026-12-01"), await runSplit(others.db, query, [], by, "2026-12-01")];
      const groups = breakdownGroups(by, "2026-12-01");
      assert.ok([...a.keys()].every((g) => groups.includes(g)));
      const moved = groups.reduce((sum, g) => sum + Math.abs((a.get(g) ?? 0) - (b.get(g) ?? 0)), 0);
      assert.ok(moved >= 1 && moved <= GROUPS_PER_PATIENT[by], `${by} ${moved}`);
    }
  }
});

test("a breakdown never changes the main counts, and is charged on its own", async () => {
  const { db } = await openSite([]);
  // Noise follows the build, so a random one would fail now and then.
  await db.run("UPDATE cdm_source SET build_id = '00000000-0000-0000-0000-000000000001'");
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 200) r(i);
    INSERT INTO specimen SELECT i, i, concept_for('SNOMED', '119361006'), DATE '2020-01-01', NULL FROM range(100, 200) r(i);
    INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, donor_age, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status) SELECT i, NULL, true, 50, NULL, NULL, NULL, NULL, NULL, NULL FROM range(100, 200) r(i);
    INSERT INTO specimen_permitted_use SELECT i, 'academic-research' FROM range(100, 200) r(i)`);
  const charges: Charge[][] = [];
  const open = (capabilities = pack.capabilities, open = true) =>
    Site.open(db, { ...pack, capabilities }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return open; } } });
  const site = await open();
  const plain: SiteAnswer = await site.answer(ask({}));
  assert.equal(plain.status, "answered");
  for (const by of Breakdown.options) {
    const answer = await site.answer({ ...ask({}), breakdown: by });
    assert.ok(answer.status === "answered" && answer.breakdown);
    const { breakdown, ...main } = answer;
    assert.deepEqual(main, plain);
    assert.deepEqual(breakdown!.map((g) => g.value), breakdownGroups(by, "2026-12-01"));
    assert.equal(breakdown!.filter((g) => g.patients !== null).length, 1, by);
  }
  assert.deepEqual(charges.map((c) => c.map((x) => x.epsilon)), [[0.5], ...Breakdown.options.map(() => [0.5, 0.5])]);
  assert.equal(new Set(charges.flat().map((c) => c.question)).size, 1 + Breakdown.options.length);
  // Too few overall: no breakdown, but charged all the same, because skipping it would depend on the data.
  charges.length = 0;
  assert.deepEqual(await site.answer({ ...ask({ types: [serum] }), breakdown: "sex" }), { status: "too-few", dataAsOf: "2026-12-01" });
  assert.equal(charges[0]!.length, 2);
  // Not recorded here: the main counts still come, uncharged for the breakdown.
  charges.length = 0;
  assert.deepEqual(await (await open(["specimen-type"])).answer({ ...ask({}), breakdown: "sex" }), { ...plain, breakdown: null });
  assert.equal(charges[0]!.length, 1);
  assert.deepEqual(await (await open(pack.capabilities, false)).answer({ ...ask({}), breakdown: "sex" }), { status: "declined" });
});

test("mapping checks catch what would make answers wrong", async () => {
  const { db } = await openSite([{ id: 1, person: 99 }]);
  await db.run("INSERT INTO drug_exposure SELECT 9, 1, concept_for('SNOMED', '254837009'), DATE '2020-01-01'; INSERT INTO specimen_analysis VALUES (1, 'magic')");
  await db.run("INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id) SELECT 99, 1, concept_for('SNOMED', '399409002'), DATE '2020-01-01', 3, NULL");
  await assert.rejects(checkStore(db), /specimens belong to a person \(1\).*question can ask for \(1\).*in the vocabulary \(1\).*have a unit \(1\)/);
});

test("running out of memory is temporary, a broken store is not", async () => {
  const { db, site } = await openSite([{ id: 1, person: 1 }]);
  await db.run("DROP TABLE specimen");
  await assert.rejects(site.answer(beforeAndAfter), (error) => !(error instanceof TemporaryError));
  db.runAndReadAll = () => Promise.reject(new Error("Out of Memory Error: failed to allocate block"));
  await assert.rejects(site.answer(beforeAndAfter), TemporaryError);
});

test("a stock summary gives what asking gives, for one charge each, and all or nothing", async () => {
  const price = { priceUsd: 1, per: "specimen", turnaroundDays: 1 } as const;
  const { db } = await openSite([]);
  // Everyone has plasma. Half have breast cancer, and only those have serum. Those have three tubes of it. Every third allows commercial use, and every tenth tube of plasma is used up.
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 700) r(i);
    INSERT INTO condition_occurrence SELECT i, i, concept_for('SNOMED', '254837009'), DATE '2019-01-01' FROM range(100, 700) r(i) WHERE i % 2 = 0;
    INSERT INTO specimen SELECT i * 10 + k, i, concept_for('SNOMED', CASE k WHEN 0 THEN '119361006' ELSE '119364003' END), DATE '2020-01-01', NULL FROM range(100, 700) r(i), range(0, 4) s(k) WHERE k = 0 OR i % 2 = 0;
    INSERT INTO specimen_inventory (specimen_id, is_available, donor_age) SELECT specimen_id, specimen_id % 100 != 0, 40 FROM specimen;
    INSERT INTO specimen_permitted_use SELECT specimen_id, 'academic-research' FROM specimen;
    INSERT INTO specimen_permitted_use SELECT specimen_id, 'commercial-research' FROM specimen WHERE person_id % 3 = 0`);
  const settings: SitePack = {
    ...pack, recordsOnly: { diagnosis: [snomed("363346000")] },
    terms: [{ ...price, specimenTypes: [plasma], permittedUses: ["academic-research", "commercial-research"] }, { ...price, specimenTypes: [serum], permittedUses: ["academic-research"] }],
    stock: { cohorts: [breast, event("diagnosis", snomed("44054006"))], uses: [["academic-research"], ["commercial-research"]], mostPerPatient: { any: 3, types: [{ specimenTypes: [plasma], specimens: 1 }, { specimenTypes: [serum], specimens: 2 }] } },
  };
  const charges: Charge[][] = [];
  const open = (overrides: Partial<SitePack> = {}, enough = true) =>
    Site.open(db, { ...settings, ...overrides }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return enough; } } });
  const site = await open();
  const stock = Stock.parse(await site.stock());

  const summed = charges[0]!.map((c) => c.question);
  assert.equal(new Set(summed).size, summed.length);
  const [everyone, cancer, diabetes] = stock.cohorts;
  assert.equal(diabetes!.patients, null, "not recorded here, and not a zero");
  assert.ok(everyone!.patients![0]![1]! > 400 && cancer!.patients![0]![2]! > 200);
  assert.equal(cancer!.patients![1]![2], null, "serum isn't offered for commercial use");
  // 600 people, 540 with a tube of plasma left. Of the 300 with serum, each counts for two tubes at most, and for three of any type.
  const near = (shown: number | null, exact: number) => assert.ok(shown !== null && Math.abs(shown - exact) <= 40, `${shown} is not near ${exact}`);
  assert.deepEqual(stock.mostPerPatient, [3, 1, 2]);
  near(cancer!.specimens![0]![2]!, 600);
  near(cancer!.specimens![0]![0]!, 900);
  assert.equal(everyone!.specimens![0]![1], everyone!.patients![0]![1], "one tube each, so it is the same count");
  assert.equal(cancer!.specimens![1]![2], null);
  assert.equal(diabetes!.specimens, null);
  charges.length = 0;
  for (const { event, patients } of [everyone!, cancer!]) for (const [u, use] of stock.uses.entries()) for (const [t, type] of stock.specimenTypes.entries()) {
    const answer = await site.answer(stockQuery(event, type, use));
    assert.equal(answer.status === "answered" ? answer.patients : null, patients![u]![t]);
  }
  for (const { by, patients } of stock.breakdowns) for (const [u, use] of stock.uses.entries()) {
    const answer = await site.answer({ ...stockQuery(null, ANY_SPECIMEN, use), breakdown: by });
    assert.deepEqual(answer.status === "answered" && answer.breakdown?.map((g) => g.patients), patients[u]);
  }
  assert.deepEqual([...new Set(charges.flat().map((c) => c.question))].toSorted(), summed.filter((q) => !q.includes(" specimens, at most")).toSorted(), "asking is charged for exactly what the summary was");

  const question = stockQuery(breast, plasma, ["academic-research"]), alone = await site.answer(question);
  const [again, ...answers] = await Promise.all([site.stock(), ...Array.from({ length: 5 }, () => site.answer(question))]);
  assert.deepEqual([again, ...answers], [stock, ...answers.map(() => alone)], "questions that arrive while the summary is counted");

  assert.equal(await site.stock(stock.version), undefined, "already out");
  assert.notEqual((await (await open({ alwaysPermitted: ["genetic-research"] })).stock())!.version, stock.version);
  assert.equal(await (await open({ stock: undefined })).stock(stock.version), null);
  charges.length = 0;
  assert.equal(await (await open({ stock: { ...settings.stock!, budget: summed.length * 0.5 - 0.5 } })).stock(), null, "over its own budget");
  assert.ok(await (await open({ stock: { ...settings.stock!, budget: summed.length * 0.5 } })).stock());
  const uncapped = await (await open({ stock: { ...settings.stock!, mostPerPatient: { any: 3, types: [] } } })).stock();
  assert.deepEqual([uncapped!.mostPerPatient, uncapped!.cohorts[1]!.specimens![0]!.slice(1), uncapped!.cohorts[1]!.patients![0]], [[3, null, null], [null, null], cancer!.patients![0]], "no limit, no count");
  // Another limit is another count, with noise and a charge of its own.
  charges.length = 0;
  await (await open({ stock: { ...settings.stock!, mostPerPatient: { any: 4, types: settings.stock!.mostPerPatient.types } } })).stock();
  assert.equal(charges[0]!.filter((c) => !summed.includes(c.question)).length, 4, "any specimen, for two groups and two uses");
  charges.length = 0;
  const poor = await open({}, false);
  assert.deepEqual([await poor.stock(), await poor.stock(), charges.length], [null, null, 1], "tried once, then left alone");
});

test("one patient moves no number of specimens by more than the most that is counted for one", async () => {
  const blood = snomed("119297000"), cancer = event("diagnosis", snomed("363346000"));
  const tubes: Tube[] = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: i + 1, person: 1 })), ...Array.from({ length: 5 }, (_, i) => ({ id: i + 11, person: 1, type: serum.code })),
    { id: 21, person: 1, type: tissue.code }, { id: 22, person: 2 }, { id: 23, person: 2, type: serum.code }, { id: 24, person: 3, available: false }, { id: 25, person: 4 }, { id: 26, person: 4 }, { id: 27, person: 4 },
  ];
  const columns = ([[ANY_SPECIMEN, 5], [blood, 4], [plasma, 2], [serum, 3], [tissue, 1]] as const).map(([type, most]) => ({ type, most, use: ["academic-research" as const], notOffered: [] }));
  const held = async (without?: number) => runStock((await openSite(tubes.filter((t) => t.person !== without))).db, [null, breast, cancer], columns);
  const all = await held();
  assert.deepEqual(all[0], [{ patients: 3, specimens: 10 }, { patients: 3, specimens: 9 }, { patients: 3, specimens: 5 }, { patients: 2, specimens: 4 }, { patients: 1, specimens: 1 }]);
  for (const person of [1, 2, 3, 4, 5]) for (const [c, counts] of (await held(person)).entries()) for (const [n, { patients, specimens }] of counts.entries()) {
    const moved = all[c]![n]!.specimens - specimens;
    assert.ok(moved >= 0 && moved <= columns[n]!.most && all[c]![n]!.patients - patients <= 1);
  }
});
