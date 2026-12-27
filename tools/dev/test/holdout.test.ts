import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { DuckDBConnection } from "@duckdb/node-api";
import { breakdownGroups, systemClock, type Code, type EventType, type Query, type QueryResult, type RecordedEvent, type SpecimenGroup, type TimedEvent } from "@fbs/contracts";
import { createApp } from "@fbs/hub/app";
import { memoryDoorbell } from "@fbs/hub/doorbell";
import { memoryStore } from "@fbs/hub/stores/memory";
import { runAgent } from "@fbs/site/agent";
import { buildStore } from "@fbs/site/build";
import { httpHubClient } from "@fbs/site/hub-client";
import { loadPack, type SitePack } from "@fbs/site/pack";
import { noLedger } from "@fbs/site/privacy";
import { Site } from "@fbs/site/site";
import { generateHoldout, holdoutDir as packDir } from "./holdout-hospital/generate.ts";

// Checks the platform against a hospital it was never fitted to. Read holdout-hospital/README.md before changing
// anything because of a failure here. Every expected count is worked out from the hospital's own files, in the
// hospital's own codes, and never through our mapping or query code.
//
// A test marked "todo" is a known gap. It runs and reports, but doesn't fail the build. Take the mark off once it passes.

const root = join(import.meta.dirname, "../../..");
let dir: string, native: DuckDBConnection, pack: SitePack, site: Site;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fbs-"));
  const nativeDir = join(dir, "native"), storePath = join(dir, "store.duckdb");
  await mkdir(nativeDir);
  native = await generateHoldout(nativeDir);
  // Each registration's person, for those whose latest form allows anything. VistA dates sort as numbers.
  await native.run(`
    CREATE TABLE who AS SELECT ien, enterprise_id AS person, sex, dob, allows FROM veteran
      JOIN (SELECT enterprise_id, arg_max(answer, signed) AS allows FROM permission GROUP BY 1 HAVING allows != 'NONE') USING (enterprise_id);
    CREATE TABLE fact AS SELECT person, local_code, result, on_date FROM clinical JOIN who USING (ien);
    CREATE TABLE tube AS SELECT person, sex, dob, allows, vial.*, cap, stored, piece FROM vial JOIN label USING (vial_no) JOIN who USING (ien)`);
  await buildStore({ packDir, nativeDir, storePath, linkPath: join(dir, "link.duckdb") });
  pack = await loadPack(packDir);
  // No noise, so only rounding separates an answer from the truth.
  site = await Site.openFile(storePath, pack, { noise: () => 0.5, ledger: noLedger });
});
after(() => rm(dir, { recursive: true }));

const snomed = (code: string): Code => ({ system: "SNOMED", code });
const plasma = snomed("119361006"), wholeBlood = snomed("258580003");
const dx = (code: string): RecordedEvent => ({ type: "diagnosis", codes: [snomed(code)] });
const event = (type: EventType, system: Code["system"], code: string): RecordedEvent => ({ type, codes: [{ system, code }] });
const diabetes = dx("73211009"), heartFailure = dx("84114007"), kidneyDisease = dx("709044004"), cancer = dx("363346000");
const metformin = event("treatment", "RxNorm", "6809"), healthy = event("observation", "SNOMED", "102512003");
const ask = (rest: Partial<Query>, ...groups: SpecimenGroup[]): Query => ({ version: 5, intendedUse: ["academic-research"], specimenGroups: groups.length ? groups : [{ types: [plasma] }], ...rest });

const round = (n: number) => Math.round(n / 10) * 10;
/** People with a tube in stock that fits a condition on tube t, and the tubes they give together. Only what universities may use, unless told otherwise. */
async function truth(where: string, letters = "U", tubes: number | null = 1) {
  const row = (await native.runAndReadAll(`
    SELECT count(DISTINCT person)::INT FROM tube t WHERE in_stock = 1 AND ${[...letters].map((l) => `contains(allows, '${l}') AND `).join("")}${where}`)).getRows()[0] as number[];
  assert.ok(row[0]! >= 50, `a check needs enough people to mean something, not ${row[0]}`);
  return [round(row[0]!), tubes && round(row[0]!) * tubes];
}
const has = (code: string) => `person IN (SELECT person FROM fact WHERE local_code = '${code}')`;
async function counts(query: Query) {
  const answer = await site.answer(query);
  assert.equal(answer.status, "answered", JSON.stringify(answer));
  return answer.status === "answered" ? [answer.patients, answer.specimens] : [];
}

test("people with several diseases are found", async () => {
  const plain = "contents = 'PL'";
  assert.deepEqual(await counts(ask({ has: [diabetes, heartFailure] })), await truth(`${plain} AND ${has("DIABETES NOS")} AND ${has("CHF")}`));
  assert.deepEqual(await counts(ask({ has: [diabetes, kidneyDisease, dx("38341003")] })), await truth(`${plain} AND ${has("DIABETES NOS")} AND ${has("CKD")} AND ${has("HTN")}`));
  assert.deepEqual(await counts(ask({ has: [cancer], lacks: [diabetes] })), await truth(`${plain} AND ${has("CANCER NOS")} AND NOT ${has("DIABETES NOS")}`));
});

test("before and after an event use its first entry, however often it was written down", async () => {
  const first = "(SELECT min(on_date) FROM fact f WHERE f.person = t.person AND local_code = 'METFORMIN HCL')";
  const side = (sign: string) => `person IN (SELECT person FROM tube t WHERE in_stock = 1 AND contents = 'PL' AND drawn ${sign} ${first})`;
  assert.deepEqual(
    await counts(ask({}, { types: [plasma], timing: { when: "before", event: metformin } }, { types: [plasma], timing: { when: "after", event: metformin } })),
    await truth(`contents = 'PL' AND drawn != ${first} AND ${side("<")} AND ${side(">")}`, "U", 2),
  );
});

test("lab limits work on results the hospital keeps in other units", async () => {
  const lab = (code: string, unit: string, limit: { min?: number; max?: number }): RecordedEvent => ({ ...event("measurement", "LOINC", code), value: { ...limit, unit } });
  const result = (code: string, test: string) => `person IN (SELECT person FROM fact WHERE local_code = '${code}' AND TRY_CAST(result AS DOUBLE) ${test})`;
  assert.deepEqual(await counts(ask({ has: [lab("4548-4", "%", { min: 9 })] })), await truth(`contents = 'PL' AND ${result("A1C", ">= 0.09")}`));
  assert.deepEqual(await counts(ask({ has: [lab("13457-7", "mg/dL", { max: 70 })] })), await truth(`contents = 'PL' AND ${result("LDL-C", "* 38.67 <= 70")}`));
});

test("healthy donors, unusual specimen types, handling and sex are counted", async () => {
  for (const [code, contents] of [["258450006", "CSF"], ["119339001", "ST"], ["122575003", "UR"], ["258587000", "BC"]] as const) {
    assert.deepEqual(await counts(ask({ has: [healthy] }, { types: [snomed(code)] })), await truth(`contents = '${contents}' AND ${has("HEALTHY VOLUNTEER")}`), contents);
  }
  assert.deepEqual(await counts(ask({ sex: "female" })), await truth("contents = 'PL' AND sex = 'F'"));
  assert.deepEqual(await counts(ask({}, { types: [plasma], maxFreezeThawCycles: 1, minVolumeMl: 0.25 })), await truth("contents = 'PL' AND thaws <= 1"));
  assert.deepEqual(await counts(ask({ has: [diabetes] }, { types: [plasma], donorAge: { from: 80 } })), await truth(`contents = 'PL' AND ${has("DIABETES NOS")} AND (drawn - dob) // 10000 >= 80`));
});

test("a question counts only what each person's form allows, and what the hospital offers", async () => {
  assert.deepEqual(await counts(ask({ intendedUse: ["commercial-research"] })), await truth("contents = 'PL'", "C"));
  assert.deepEqual(await counts(ask({ intendedUse: ["academic-research", "ai-training"] })), await truth("contents = 'PL'", "UM"));
  assert.deepEqual(await site.answer(ask({ intendedUse: ["academic-research", "genetic-research"] })), { status: "declined", why: "intended-use" });
});

test("the same person still has every specimen in stock", async () => {
  const stocked = (contents: string) => `person IN (SELECT person FROM tube WHERE contents = '${contents}' AND in_stock = 1)`;
  const [patients] = await counts(ask({ has: [heartFailure] }, { types: [plasma] }, { types: [snomed("119364003")] }));
  assert.equal(patients, (await truth(`contents = 'PL' AND ${has("CHF")} AND ${stocked("PL")} AND ${stocked("SE")}`))[0]);
});

/** People whose tubes in stock that pass a condition also pass a test together. */
const together = (condition: string, test: string) => { const tubes = `in_stock = 1 AND ${condition}`; return `${tubes} AND person IN (SELECT person FROM tube t WHERE ${tubes} GROUP BY person HAVING ${test})`; };

test("a total volume per person can be met by several small tubes", async () => {
  // Every plasma vial here holds 0.25 mL, so no single one comes close.
  await assert.rejects(truth("contents = 'PL' AND ml >= 0.5"));
  assert.deepEqual(await counts(ask({}, { types: [plasma], minTotalVolumeMl: 5 })), await truth(together("contents = 'PL'", "sum(ml) >= 5"), "U", null));
  const stocked = `contents = 'PL' AND thaws <= 1 AND ${has("DIABETES NOS")}`;
  assert.deepEqual(await counts(ask({ has: [diabetes] }, { types: [plasma], maxFreezeThawCycles: 1, minTotalVolumeMl: 1 })), await truth(together(stocked, "sum(ml) >= 1"), "U", null));
});

test("separate draws are counted by day, not by tube", async () => {
  assert.deepEqual(await counts(ask({}, { types: [plasma], minDraws: 3 })), await truth(together("contents = 'PL'", "count(DISTINCT drawn) >= 3"), "U", 3));
  const after = "contents = 'PL' AND drawn > (SELECT min(on_date) FROM fact f WHERE f.person = t.person AND local_code = 'METFORMIN HCL')";
  assert.deepEqual(await counts(ask({}, { types: [plasma], timing: { when: "after", event: metformin }, minDraws: 4 })), await truth(together(after, "count(DISTINCT drawn) >= 4"), "U", 4));
});

/** The upper limit it gives when it can't check the conditions at these paths. */
const limit = async (query: Query, paths: string[]) => {
  const answer = await site.answer(query);
  assert.ok(answer.status === "indeterminate" && answer.upTo, JSON.stringify(answer));
  assert.deepEqual(answer.undetermined.map((u) => u.path), paths);
  return [answer.upTo.patients, answer.upTo.specimens];
};

test("a hospital that records only a broader code says it can't tell, not too few", async () => {
  // Diabetes and cancer have no type here. The last one is two steps finer than what is recorded.
  for (const [code, wider, local] of [["44054006", "73211009", "DIABETES NOS"], ["254837009", "363346000", "CANCER NOS"], ["408643008", "363346000", "CANCER NOS"]] as const) {
    const query = ask({ has: [dx(code)] }), answer = await site.answer(query);
    assert.deepEqual(answer.status === "indeterminate" && answer.undetermined, [{ path: "has[0].codes", why: "not-recorded", code: snomed(code), usedInstead: [snomed(wider)] }]);
    assert.deepEqual(await limit(query, ["has[0].codes"]), await truth(`contents = 'PL' AND ${has(local)}`));
  }
});

test("a code or detail the hospital doesn't record is named, not counted as nobody", async () => {
  assert.deepEqual(await site.answer(ask({ has: [dx("24700007")] })), { status: "indeterminate", undetermined: [{ path: "has[0].codes", why: "not-recorded", code: snomed("24700007") }], upTo: null });
  assert.deepEqual(await limit(ask({}, { types: [plasma], maxHoursToProcessing: 4 }), ["specimenGroups[0].maxHoursToProcessing"]), await truth("contents = 'PL'"));
});

test("it joins a hub that was only given its id and token", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const app = createApp({ store: memoryStore(), doorbell: memoryDoorbell(systemClock), clock: systemClock, signingKey: privateKey, addOns: [], deadlineSeconds: 20, pollSeconds: 1, sites: { [pack.siteId]: "token" } });
  const stop = new AbortController();
  const running = runAgent({
    siteId: pack.siteId, hubPublicKey: publicKey, clock: systemClock, traceTimer: () => performance.now(), answerer: site, audit: { append: async () => {} },
    hub: httpHubClient({ url: "http://hub", token: "token", stop: stop.signal, fetch: (url, init) => app.request(url, init) }),
  }, stop.signal);
  const get = async <T>(path: string) => (await (await app.request(path)).json()) as T;
  while ((await get<unknown[]>("/api/sites")).length === 0) await systemClock.sleep(20);
  const query = ask({ has: [diabetes, heartFailure], breakdown: "collection-year" });
  const { id } = (await (await app.request("/api/queries", { method: "POST", body: JSON.stringify({ requester: "test", purpose: "test", query }) })).json()) as { id: string };
  let result: QueryResult;
  do {
    await systemClock.sleep(50);
    result = await get(`/api/queries/${id}`);
  } while (!result.complete);
  stop.abort();
  await running;
  const [answer] = result.sites;
  assert.ok(answer?.status === "answered");
  assert.deepEqual([answer.patients, answer.specimens], await counts(ask({ has: [diabetes, heartFailure] })));
  assert.deepEqual(answer.breakdown?.map((g) => g.value), breakdownGroups("collection-year", answer.dataAsOf));
});

test("excluding something a hospital doesn't record gives an upper limit", async () => {
  assert.deepEqual(await limit(ask({ has: [cancer], lacks: [dx("24700007")] }), ["lacks[0].codes"]), await truth(`contents = 'PL' AND ${has("CANCER NOS")}`));
});

test("a tube that was split counts while some of it is in stock", async () => {
  assert.deepEqual(await counts(ask({}, { types: [wholeBlood] })), await truth("contents = 'WB'"));
});

test("two different specimen groups need two specimens", async () => {
  const fluid = { types: [snomed("258450006")] };
  // One tube fits both.
  const [patients] = await counts(ask({}, fluid, { ...fluid, minVolumeMl: 1 }));
  assert.equal(patients, (await truth("contents = 'CSF' AND person IN (SELECT person FROM tube WHERE contents = 'CSF' AND in_stock = 1 GROUP BY 1 HAVING count(*) >= 2 AND max(ml) >= 1)"))[0]);
});

test("specimens can be limited by collection date", async () => {
  // The store's dates are up to a year early, so what comes back lies between two counts by the real year.
  const year = (test: string) => truth(`contents = 'PL' AND drawn // 10000 + 1700 ${test}`), [patients] = await counts(ask({}, { types: [plasma], collectionYear: { from: 2012, under: 2016 } }));
  const [least] = await year("BETWEEN 2013 AND 2015"), [most] = await year("BETWEEN 2012 AND 2016");
  assert.ok(patients! >= least! && patients! <= most! && least! < most!, `${patients} is not from ${least} to ${most}`);
});

test("specimens can come from one visit", async () => {
  const visit = (test: string) => `contents = 'PL' AND (person, drawn) IN (SELECT (person, drawn) FROM tube WHERE in_stock = 1 GROUP BY ALL HAVING ${test})`;
  const serum = snomed("119364003"), both = "bool_or(contents = 'PL') AND bool_or(contents = 'SE')";
  const together = await counts(ask({ sameDay: true }, { types: [plasma] }, { types: [serum] }));
  assert.deepEqual(together, await truth(visit(both), "U", 2));
  assert.ok(together[0]! < (await counts(ask({}, { types: [plasma] }, { types: [serum] })))[0]!);
  assert.deepEqual(await counts(ask({ sameDay: true }, { types: [plasma], minTotalVolumeMl: 1 })), await truth(visit("sum(ml) FILTER (contents = 'PL') >= 1"), "U", null));
});

test("events can be alternatives, and placed around each other", async () => {
  const day = (d: string) => `strptime((${d} + 17000000)::VARCHAR, '%Y%m%d')::DATE`;
  assert.deepEqual(await counts(ask({ hasAnyOf: [[heartFailure, kidneyDisease]] })), await truth(`contents = 'PL' AND (${has("CHF")} OR ${has("CKD")})`));
  const near = (of: string) => `person IN (SELECT a.person FROM fact a JOIN (SELECT person, ${of} AS met FROM fact WHERE local_code = 'METFORMIN HCL' GROUP BY 1) m ON m.person = a.person
    WHERE local_code = 'HTN' AND abs(${day("on_date")} - ${day("met")}) <= 365)`;
  const around = (occurrence?: "last"): TimedEvent => ({ ...dx("38341003"), timing: { when: "around", event: metformin, withinDays: 365, ...(occurrence && { occurrence }) } });
  assert.deepEqual(await counts(ask({ has: [around()] })), await truth(`contents = 'PL' AND ${near("min(on_date)")}`));
  assert.deepEqual(await counts(ask({ has: [around("last")] })), await truth(`contents = 'PL' AND ${near("max(on_date)")}`));
  assert.deepEqual(await counts(ask({ lacks: [around()] })), await truth(`contents = 'PL' AND NOT ${near("min(on_date)")}`));
});

test("tube type, preservation and tissue status come from the hospital's own labels", async () => {
  const tissue = snomed("119376003"), one = (group: SpecimenGroup) => counts(ask({}, group));
  assert.deepEqual(await one({ types: [plasma], tubeTypes: ["heparin"] }), await truth("contents = 'PL' AND cap = 'GRN'"));
  assert.deepEqual(await one({ types: [plasma], tubeTypes: ["edta", "citrate", "no-additive"] }), await truth("contents = 'PL' AND cap IN ('LAV', 'BLU')"));
  assert.deepEqual(await one({ types: [wholeBlood], preservations: ["dried"] }), await truth("contents = 'WB' AND stored = 'CARD'"));
  assert.deepEqual(await one({ types: [tissue], preservations: ["frozen"], tissueStatuses: ["tumor"] }), await truth("contents = 'TIS' AND stored = 'LN2' AND piece = 'T'"));
  // A value nobody wrote down isn't any of the values, not even with all of them asked for.
  const labelled = await one({ types: [tissue], tissueStatuses: ["tumor", "normal-adjacent", "affected", "normal"] });
  assert.deepEqual(labelled, await truth("contents = 'TIS' AND piece IS NOT NULL"));
  assert.ok(labelled[0]! < (await one({ types: [tissue] }))[0]!);
  const pair = ask({}, { types: [tissue], tissueStatuses: ["tumor"] }, { types: [tissue], tissueStatuses: ["normal-adjacent"] });
  const gave = (piece: string) => `person IN (SELECT person FROM tube WHERE in_stock = 1 AND piece = '${piece}')`;
  assert.deepEqual(await counts(pair), await truth(`contents = 'TIS' AND ${gave("T")} AND ${gave("NL ADJ")}`, "U", 2));
  assert.equal((await site.answer(ask({}, { types: [plasma], tissueStatuses: ["tumor"] }))).status, "too-few");
});

test("a stage of a disease the hospital records without one is an upper limit", async () => {
  assert.deepEqual(await limit(ask({ has: [dx("433144002")] }), ["has[0].codes"]), await truth(`contents = 'PL' AND ${has("CKD")}`));
});

test("it stays out of every deployment", async () => {
  assert.ok(!(await readdir(join(root, "sites"))).includes(pack.siteId));
  const deploy = (await readdir(join(root, "deploy"), { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes("node_modules") && !f.parentPath.includes(".wrangler"));
  for (const file of deploy) assert.ok(!(await readFile(join(file.parentPath, file.name), "utf8")).includes(pack.siteId), file.name);
});
