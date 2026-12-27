import assert from "node:assert/strict";
import { test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { Breakdown, breakdownGroups, type Code, type EventType, type Query, type RecordedEvent, type SiteAnswer, type SpecimenGroup, type Use } from "@fbs/contracts";
import { checkStore, createCanonicalSchema } from "../src/build.ts";
import type { SitePack } from "../src/pack.ts";
import { TemporaryError } from "../src/agent.ts";
import { keyedNoise, noLedger, type Charge } from "../src/privacy.ts";
import { runBreakdown, runQuery, runQueryInSteps } from "../src/runner.ts";
import { GROUPS_PER_PATIENT } from "../src/gate.ts";
import { Site } from "../src/site.ts";
import { tracer } from "../src/tracer.ts";

const snomed = (code: string): Code => ({ system: "SNOMED", code });
const plasma = snomed("119361006"), serum = snomed("119364003"), tissue = snomed("119376003");
const event = (type: EventType, ...codes: Code[]): RecordedEvent => ({ type, codes });
const breast = event("diagnosis", snomed("254837009"));
const metastasis = event("measurement", snomed("399409002"));
const a1c: Code = { system: "LOINC", code: "4548-4" };

const beforeAndAfter: Query = {
  version: 3, intendedUse: ["academic-research"], has: [breast], indexEvent: metastasis,
  specimenGroups: [{ types: [plasma], timing: { when: "before" } }, { types: [plasma], timing: { when: "after" } }],
};
const ask = (group: Partial<SpecimenGroup>, rest: Partial<Query> = {}): Query => ({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], ...group }], ...rest });

const pack: SitePack = {
  siteId: "test",
  name: "Test",
  capabilities: ["diagnosis", "treatment", "procedure", "measurement", "observation", "sex", "donor-age", "specimen-type", "specimen-date", "body-site", "volume", "freeze-thaw-cycles", "hours-to-processing", "analyses"],
  recordsOnly: {},
  doesNotRecord: {},
  alwaysPermitted: [],
  addOns: [],
  terms: [],
  synthetic: false,
  release: { epsilon: 0.5, minCount: 20, maxSpecimensPerPatient: 3, budget: null },
};

interface Tube { id: number; person: number; type?: string; on?: string; available?: boolean; parent?: number; site?: string; age?: number; ml?: number; thaws?: number; hours?: number; analyses?: string[]; uses?: Use[] }

/** People 1 to 5. 1, 2 and 4 have breast cancer, 3 lung cancer, 5 is a healthy donor. */
async function openSite(tubes: Tube[], overrides: Partial<SitePack> = {}) {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await createCanonicalSchema(db);
  await db.run(`
    INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');
    INSERT INTO person VALUES (1, 8532), (2, 8532), (3, 8507), (4, 8532), (5, 0);
    INSERT INTO condition_occurrence
      SELECT i, p, concept_for('SNOMED', c), DATE '2019-01-01' FROM (VALUES (1, 1, '254837009'), (2, 2, '408643008'), (3, 3, '254637007'), (4, 4, '254837009')) t(i, p, c);
    INSERT INTO measurement
      SELECT i, p, concept_for('SNOMED', '399409002'), d::DATE, NULL, NULL FROM (VALUES (1, 1, '2020-06-01'), (2, 1, '2022-01-01'), (3, 2, '2020-06-01'), (4, 3, '2020-06-01')) t(i, p, d);
    INSERT INTO measurement
      SELECT i, p, concept_for('LOINC', '4548-4'), d::DATE, v, NULL FROM (VALUES (5, 1, '2019-01-01', 5.5), (6, 1, '2021-01-01', 8.0), (7, 2, '2021-01-01', 6.0)) t(i, p, d, v);
    INSERT INTO measurement VALUES (8, 1, concept_for('LOINC', '16112-5'), '2019-01-01', NULL, 45884084), (9, 2, concept_for('LOINC', '16112-5'), '2019-01-01', NULL, 45878583);
    INSERT INTO drug_exposure VALUES (1, 1, concept_for('RxNorm', '224905'), '2021-03-01'), (2, 1, concept_for('RxNorm', '224905'), '2020-03-01');
    INSERT INTO procedure_occurrence VALUES (1, 2, concept_for('SNOMED', '172043006'), '2020-03-01');
    INSERT INTO observation VALUES (1, 5, concept_for('SNOMED', '102512003'), '2020-01-01')`);
  const or = (value: string | number | undefined) => value ?? "NULL";
  for (const t of tubes) {
    await db.run(`
      INSERT INTO specimen SELECT ${t.id}, ${t.person}, concept_for('SNOMED', '${t.type ?? plasma.code}'), '${t.on ?? "2020-01-01"}', concept_for('SNOMED', '${t.site ?? ""}');
      INSERT INTO specimen_inventory VALUES (${t.id}, ${or(t.parent)}, ${t.available ?? true}, ${or(t.age)}, ${or(t.ml)}, ${or(t.thaws)}, ${or(t.hours)})`);
    for (const a of t.analyses ?? []) await db.run(`INSERT INTO specimen_analysis VALUES (${t.id}, '${a}')`);
    await db.run(`INSERT INTO specimen_consent VALUES (${t.id}, 'test', '2026-12-01')`);
    for (const use of t.uses ?? ["academic-research"]) await db.run(`INSERT INTO specimen_permitted_use VALUES (${t.id}, '${use}')`);
  }
  const site = await Site.open(db, { ...pack, ...overrides }, { noise: () => 0.5, ledger: noLedger });
  /** The exact counts, before the release gate. */
  const count = async (query: Query) => Object.values(await runQuery(db, query, { maxPerPatient: 3, notOffered: [] })).slice(0, 3);
  const patients = async (query: Query) => (await count(query))[0];
  return { db, site, count, patients };
}

test("before and after needs both sides of the first event in the same patient", async () => {
  const { db, count, patients } = await openSite([
    { id: 1, person: 1 },
    { id: 2, person: 1, on: "2021-01-01", available: false }, // after the first metastasis, before the second record
    { id: 3, person: 1, type: serum.code },
    { id: 4, person: 2 },
    { id: 5, person: 2, on: "2020-06-01" }, // same day: neither before nor after
    { id: 6, person: 3 }, // lung, both sides
    { id: 7, person: 3, on: "2021-01-01" },
    { id: 8, person: 4 }, // no metastasis on record
    { id: 9, person: 4, on: "2021-01-01" },
  ]);
  await checkStore(db);
  assert.deepEqual(await count(beforeAndAfter), [1, 2, 1]);
  // The broader diagnosis picks up the lung patient too.
  assert.deepEqual(await count({ ...beforeAndAfter, has: [event("diagnosis", snomed("363346000"))] }), [2, 4, 3]);
  // The same shape works for any event: here the first dose of a drug, on 2020-03-01.
  const drug = event("treatment", { system: "RxNorm", code: "224905" });
  assert.deepEqual(await count({ ...beforeAndAfter, indexEvent: drug }), [1, 2, 1]);
  // 306 days after and 60 days before.
  const near = (when: "before" | "after", withinDays: 14 | 30 | 60 | 180 | 365) => patients(ask({ timing: { when, withinDays } }, { indexEvent: drug }));
  assert.deepEqual([await near("after", 180), await near("after", 365)], [0, 1]);
  assert.deepEqual([await near("before", 30), await near("before", 60)], [0, 1]);
  // An index event with a value is the first one that reaches it.
  const high: RecordedEvent = { ...event("measurement", a1c), value: { min: 6.5, unit: "%" } };
  assert.equal(await patients(ask({ timing: { when: "after" } }, { indexEvent: high })), 0);
  assert.equal(await patients(ask({ timing: { when: "after" } }, { indexEvent: event("measurement", a1c) })), 1);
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
  assert.equal(await who({ indexEvent: metastasis }), 3);
});

test("specimen filters leave out what wasn't recorded", async () => {
  const { patients } = await openSite([
    { id: 1, person: 1, age: 64, ml: 1, thaws: 0, hours: 2, analyses: ["proteomics", "rna-sequencing"] },
    { id: 2, person: 2, age: 65, ml: 0.5, thaws: 2, hours: 8, analyses: ["proteomics"] },
    { id: 3, person: 3 },
    { id: 4, person: 4, type: "441652008", site: "76752008", age: 90 },
  ]);
  const n = (group: Partial<SpecimenGroup>) => patients(ask(group));
  assert.deepEqual([await n({}), await n({ donorAge: { from: 65 } }), await n({ donorAge: { under: 65 } })], [3, 1, 1]);
  assert.deepEqual([await n({ minVolumeMl: 0.5 }), await n({ maxFreezeThawCycles: 1 }), await n({ maxHoursToProcessing: 4 })], [2, 1, 1]);
  assert.deepEqual([await n({ analyses: ["proteomics"] }), await n({ analyses: ["proteomics", "rna-sequencing"] })], [2, 1]);
  assert.deepEqual([await n({ types: [tissue], bodySites: [snomed("76752008")] }), await n({ types: [tissue], bodySites: [snomed("71854001")] })], [1, 0]);
});

test("working in traced steps gives the same answer, twice in a row, and shows the question but no data", async () => {
  const { db, site } = await openSite([{ id: 1, person: 1, ml: 1 }, { id: 2, person: 1, on: "2021-01-01", available: false, ml: 1 }, { id: 3, person: 2 }]);
  const full: Query = {
    ...beforeAndAfter, sex: "female", lacks: [event("observation", snomed("77176002"))],
    specimenGroups: beforeAndAfter.specimenGroups.map((g) => ({ ...g, minVolumeMl: 0.5, timing: { ...g.timing!, withinDays: 365 } })),
  };
  for (const query of [beforeAndAfter, full]) {
    let ms = 0;
    const trace = tracer(() => ms++);
    assert.deepEqual(await site.answer(query, trace.step), await site.answer(query));
    assert.deepEqual(trace.steps.map((s) => s.name), ["codes", "cohort", "index_event", "group_0", "group_1", "matched", "matched_specimens", "release"]);
    const cohort = trace.steps[1]!;
    assert.match(cohort.text, /'SNOMED', '254837009'/);
    assert.doesNotMatch(trace.steps.slice(1).map((s) => s.text).join(), /\$\d/);
    assert.deepEqual([cohort.start, cohort.ms], [3, 1]);
    assert.deepEqual(await runQueryInSteps(db, query, { maxPerPatient: 3, notOffered: [] }, trace.step), { patients: 1, specimens: 2, availableSpecimens: 1, byGroup: [1, 0] });
  }
});

test("a tube that was split is not counted, its aliquots are, and nothing counts twice", async () => {
  const { count } = await openSite([{ id: 1, person: 1 }, { id: 2, person: 1, parent: 1 }, { id: 3, person: 1, parent: 1 }, { id: 4, person: 1, type: "258580003" }]);
  assert.deepEqual(await count(ask({}, { has: [breast] })), [1, 2, 2]);
  assert.deepEqual(await count({ version: 3, intendedUse: ["academic-research"], has: [breast], specimenGroups: [{ types: [plasma] }, { types: [plasma] }] }), [1, 2, 2]);
});

test("a condition the site can't check is named, and the count is an upper limit without it", async () => {
  // Enough people to show: 1 to 5 as above, and 100 more with breast cancer, 40 of them smokers.
  const { db } = await openSite([]);
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 200) r(i);
    INSERT INTO condition_occurrence SELECT i, i, concept_for('SNOMED', '254837009'), DATE '2019-01-01' FROM range(100, 200) r(i);
    INSERT INTO observation SELECT i, i, concept_for('SNOMED', '77176002'), DATE '2019-01-01' FROM range(100, 140) r(i);
    INSERT INTO measurement SELECT i, i, concept_for('LOINC', '4548-4'), DATE '2019-06-01', 7.0, NULL FROM range(100, 160) r(i);
    INSERT INTO specimen SELECT i, i, concept_for('SNOMED', '119361006'), DATE '2020-01-01', NULL FROM range(100, 200) r(i);
    INSERT INTO specimen_inventory SELECT specimen_id, NULL, true, NULL, NULL, NULL, NULL FROM specimen;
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
  assert.deepEqual(await said(organ, ask({ timing: { when: "before" } }, { indexEvent: ductal })), [["indexEvent.codes not-recorded 408643008 254837009", "specimenGroups[0].timing not-recorded"], 100]);

  // If it can't tell who has the disease at all, any count would be about other people.
  const cancerOnly = { recordsOnly: { diagnosis: [snomed("363346000")] } };
  for (const [settings, code] of [[cancerOnly, "44054006"], [{}, "999999999"], [{}, plasma.code]] as const) {
    assert.deepEqual(await said(settings, ask({}, { has: [event("diagnosis", snomed(code))] })), [[`has[0].codes not-recorded ${code}`], null]);
  }
  assert.deepEqual(await said(cancerOnly, ask({}, { has: [breast] })), ["answered", 100]);
  assert.deepEqual(await said(without("measurement"), beforeAndAfter), [["indexEvent.type not-recorded", "specimenGroups[0].timing not-recorded", "specimenGroups[1].timing not-recorded"], null]);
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
  const { db, site, count } = await openSite([
    { id: 1, person: 1, uses: both }, { id: 2, person: 1, uses: ["academic-research"] },
    { id: 3, person: 2, uses: ["academic-research", "ai-training"] }, { id: 4, person: 4, uses: [...both, "ai-training"], type: serum.code },
  ]);
  await checkStore(db);
  const anyBlood = { types: [snomed("119297000")] };
  const use = (...intendedUse: Use[]) => count(ask(anyBlood, { intendedUse }));
  assert.deepEqual(await use("academic-research"), [3, 4, 4]);
  assert.deepEqual(await use("commercial-research"), [2, 2, 2]);
  assert.deepEqual(await use("commercial-research", "ai-training"), [1, 1, 1]);
  assert.deepEqual(await use("commercial-research", "genetic-research"), [0, 0, 0]);
  // Each group on its own: this patient's plasma allows commercial use only once.
  assert.deepEqual(await count({ ...ask({}), intendedUse: ["commercial-research"], specimenGroups: [{ types: [plasma] }, { types: [serum] }] }), [0, 0, 0]);
  // The hospital's own terms count too, for exactly the types they name.
  const rules = { maxPerPatient: 3, notOffered: [serum] };
  assert.deepEqual(Object.values(await runQuery(db, ask(anyBlood), rules)).slice(0, 3), [2, 3, 3]);
  assert.deepEqual([...await runBreakdown(db, ask(anyBlood), rules.notOffered, "specimen-type", "2026-12-01")], [[plasma.code, 2]]);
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
});

test("available now needs every group in stock, and each group is counted on its own", async () => {
  const day = { before: "2020-01-01", after: "2021-01-01" };
  const { db } = await openSite([
    // 1 has both in stock. 2 has used up what came after.
    ...[1, 2, 3, 4].map((id) => ({ id, person: 1, on: day.before })), { id: 5, person: 1, on: day.after }, { id: 6, person: 1, on: day.after, available: false },
    { id: 7, person: 2, on: day.before }, { id: 8, person: 2, on: day.after, available: false },
  ]);
  const run = (query: Query, maxPerPatient = 8) => runQuery(db, query, { maxPerPatient, notOffered: [] });
  assert.deepEqual(await run(beforeAndAfter), { patients: 2, specimens: 8, availableSpecimens: 6, byGroup: [5, 1] });
  const inStock = { ...beforeAndAfter, specimenGroups: beforeAndAfter.specimenGroups.map((g) => ({ ...g, availableNow: true as const })) };
  assert.deepEqual(await run(inStock), { patients: 1, specimens: 5, availableSpecimens: 5, byGroup: [4, 1] });
  // The cap is shared between the groups, so one patient adds at most 4 to both together.
  assert.deepEqual((await run(inStock, 4)).byGroup, [2, 1]);
});

test("a patient's specimens can add up to a volume, or to separate days", async () => {
  const { db, count, patients } = await openSite([
    { id: 1, person: 1, ml: 1 }, { id: 2, person: 1, ml: 1 }, { id: 3, person: 1, ml: 1, on: "2020-02-01", available: false }, { id: 4, person: 1, on: "2020-03-01" },
    { id: 5, person: 2, ml: 2 }, { id: 6, person: 2, ml: 5, type: serum.code },
    { id: 7, person: 3 },
  ]);
  assert.deepEqual(await count(ask({ minTotalVolumeMl: 2 })), [2, 4, 4]); // the first patient has 4, capped at 3
  assert.equal(await patients(ask({ minTotalVolumeMl: 5 })), 0); // serum doesn't add to plasma
  assert.equal(await patients(ask({ minTotalVolumeMl: 2, minVolumeMl: 2 })), 1);
  assert.deepEqual([await patients(ask({ minDraws: 3 })), await patients(ask({ minDraws: 4 })), await patients(ask({ minDraws: 3, availableNow: true }))], [1, 0, 0]);
  const drops = await openSite(Array.from({ length: 50 }, (_, i) => ({ id: i + 1, person: 1, ml: 0.1 })));
  assert.equal(await drops.patients(ask({ minTotalVolumeMl: 5 })), 1);
  // Traced in steps, it is the same.
  const query = ask({ minTotalVolumeMl: 2, minDraws: 2 });
  assert.deepEqual(await runQueryInSteps(db, query, { maxPerPatient: 3, notOffered: [] }, tracer(() => 0).step), await runQuery(db, query, { maxPerPatient: 3, notOffered: [] }));
  assert.equal(await patients(query), 1);
});

test("counts per group follow the group, not its place, and a repeated group changes nothing", async () => {
  const { db } = await openSite([]);
  await db.run(`
    INSERT INTO person SELECT i, 8532 FROM range(100, 300) r(i);
    INSERT INTO specimen SELECT i * 10 + k, i, concept_for('SNOMED', CASE k WHEN 0 THEN '119361006' ELSE '119364003' END), DATE '2020-01-01', NULL FROM range(100, 300) r(i), range(0, 3) s(k);
    INSERT INTO specimen_inventory SELECT specimen_id, NULL, true, NULL, NULL, NULL, NULL FROM specimen;
    INSERT INTO specimen_permitted_use SELECT specimen_id, 'academic-research' FROM specimen`);
  await db.run("UPDATE cdm_source SET build_id = '00000000-0000-0000-0000-000000000001'");
  const charges: Charge[][] = [];
  const site = await Site.open(db, { ...pack, alwaysPermitted: ["genetic-research"], release: { ...pack.release, maxSpecimensPerPatient: 4 } }, { noise: keyedNoise("s"), ledger: { spend: async (c) => { charges.push(c); return true; } } });
  const answer = async (...types: Code[]) => {
    const a = await site.answer({ ...ask({}), specimenGroups: types.map((t) => ({ types: [t] })) });
    assert.ok(a.status === "answered");
    return a;
  };
  const both = await answer(plasma, serum), one = await answer(plasma);
  assert.ok(both.availableByGroup![0]! < both.availableByGroup![1]!);
  assert.deepEqual(await answer(serum, plasma), { ...both, availableByGroup: both.availableByGroup!.toReversed() });
  assert.deepEqual(await answer(plasma, serum, plasma), { ...both, availableByGroup: [...both.availableByGroup!, both.availableByGroup![0]] });
  assert.deepEqual(one.availableByGroup, [one.availableSpecimens]);
  assert.deepEqual(await answer(plasma, plasma), { ...one, availableByGroup: [one.availableSpecimens, one.availableSpecimens] });
  assert.deepEqual(charges.map((c) => c[0]!.epsilon), [2, 1.5, 2, 2, 1.5]);
  assert.equal(new Set(charges.map((c) => c[0]!.question)).size, 2);
  // All in stock: matching and available specimens are the same count, so they get the same noise, once.
  const stocked = await site.answer(ask({ availableNow: true }));
  assert.ok(stocked.status === "answered" && stocked.specimens === stocked.availableSpecimens);
  assert.equal(charges.at(-1)![0]!.epsilon, 1);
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
  // A total that one tube already reaches is the same question, noise included.
  charges.length = 0;
  for (const group of [{ minVolumeMl: 1 }, { minVolumeMl: 1, minTotalVolumeMl: 0.5 }, { minVolumeMl: 1, minTotalVolumeMl: 1 }, { minVolumeMl: 1, minTotalVolumeMl: 2 }] as const) await site.answer(ask(group));
  const questions = charges.map((c) => c[0]!.question);
  assert.deepEqual(questions.map((q) => questions.indexOf(q)), [0, 0, 0, 3]);
});

test("one patient adds only so many specimens", async () => {
  const { count } = await openSite([1, 2, 3, 4, 5].map((id) => ({ id, person: 1, available: id > 1 })));
  assert.deepEqual(await count(ask({})), [1, 3, 3]);
});

test("a breakdown counts patients per group, each in only so many", async () => {
  const { db } = await openSite([
    // Five years, of which three count.
    ...["2016", "2017", "2018", "2019", "2020", "2020"].map((year, i) => ({ id: i + 1, person: 1, on: `${year}-05-01`, age: 40 + i })),
    { id: 10, person: 3, on: "2020-01-01", age: 90 },
    { id: 11, person: 5, on: "1999-01-01" },
    { id: 12, person: 5, on: "1998-01-01", type: serum.code },
  ]);
  const split = async (by: Breakdown, query = ask({ types: [snomed("123038009")] })) => Object.fromEntries([...await runBreakdown(db, query, [], by, "2026-12-01")].sort());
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
      const [a, b] = [await runBreakdown(everyone.db, query, [], by, "2026-12-01"), await runBreakdown(others.db, query, [], by, "2026-12-01")];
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
    INSERT INTO specimen_inventory SELECT i, NULL, true, 50, NULL, NULL, NULL FROM range(100, 200) r(i);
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
  assert.deepEqual(charges.map((c) => c.map((x) => x.epsilon)), [[1.5], ...Breakdown.options.map(() => [1.5, 0.5])]);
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
  await db.run("INSERT INTO measurement SELECT 99, 1, concept_for('SNOMED', '399409002'), DATE '2020-01-01', 3, NULL");
  await assert.rejects(checkStore(db), /specimens belong to a person \(1\).*question can ask for \(1\).*in the vocabulary \(1\).*have a unit \(1\)/);
});

test("running out of memory is temporary, a broken store is not", async () => {
  const { db, site } = await openSite([{ id: 1, person: 1 }]);
  await db.run("DROP TABLE specimen");
  await assert.rejects(site.answer(beforeAndAfter), (error) => !(error instanceof TemporaryError));
  db.runAndReadAll = () => Promise.reject(new Error("Out of Memory Error: failed to allocate block"));
  await assert.rejects(site.answer(beforeAndAfter), TemporaryError);
});
