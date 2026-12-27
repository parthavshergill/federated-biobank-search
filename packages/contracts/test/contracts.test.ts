import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { missingCapabilities, openTask, Query, signTask, SiteAnswer, summarize, type Task } from "../src/index.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const query: Query = {
  version: 3, intendedUse: ["academic-research"],
  has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  indexEvent: { type: "treatment", codes: [{ system: "RxNorm", code: "224905" }] },
  specimenGroups: [
    { types: [plasma], timing: { when: "before" } },
    { types: [plasma], timing: { when: "after", withinDays: 90 } },
  ],
};
const task: Task = {
  id: "3f0f3c52-6f0e-4b7e-9f0a-1d2c3b4a5968",
  siteId: "academic",
  expiresAt: "2030-01-01T00:00:00Z",
  request: { query, requester: "r", purpose: "p" },
};

test("a question rejects unknown keys and timing without an index event", () => {
  assert.ok(Query.safeParse(query).success);
  assert.ok(!Query.safeParse({ ...query, sql: "select 1" }).success);
  assert.ok(!Query.safeParse({ ...query, indexEvent: undefined }).success);
  assert.ok(Query.safeParse({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }] }).success, "anyone, healthy donors included");
});

test("a question has to say what the specimens are for", () => {
  const use = (intendedUse: unknown) => Query.safeParse({ ...query, intendedUse }).success;
  assert.ok(use(["commercial-research", "ai-training", "genetic-research"]));
  assert.deepEqual([use(undefined), use([]), use(["ai-training"]), use(["academic-research", "commercial-research"]), use(["marketing"])], [false, false, false, false, false]);
});

test("values belong to measurements, and every limit comes in steps", () => {
  const has = (event: object) => Query.safeParse({ ...query, has: [event] }).success;
  const a1c = { system: "LOINC", code: "4548-4" };
  assert.ok(has({ type: "measurement", codes: [a1c], value: { min: 6.5, unit: "%" } }));
  assert.ok(!has({ type: "measurement", codes: [a1c], value: { unit: "%" } }));
  assert.ok(!has({ type: "diagnosis", codes: [plasma], result: "positive" }));
  const value = (min: number) => has({ type: "measurement", codes: [a1c], value: { min, unit: "%" } });
  assert.deepEqual([value(130), value(6.51), value(0.0001)], [true, false, false]);
  const tube = (group: object) => Query.safeParse({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], ...group }] }).success;
  assert.deepEqual([tube({ minVolumeMl: 0.5 }), tube({ minVolumeMl: 0.0001 }), tube({ maxFreezeThawCycles: 50 }), tube({ maxHoursToProcessing: 5 })], [true, false, false, false]);
  const aged = (donorAge: object) => Query.safeParse({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], donorAge }] }).success;
  assert.deepEqual([aged({ from: 18, under: 65 }), aged({ from: 47 }), aged({ under: 95 })], [true, false, false]);
});

test("an answer cannot carry anything beyond counts", () => {
  const base = { status: "answered", patients: 20, specimens: 30, availableSpecimens: null, dataAsOf: "2026-12-01" };
  assert.ok(SiteAnswer.safeParse(base).success);
  assert.ok(!SiteAnswer.safeParse({ ...base, patientIds: ["1"] }).success);
  assert.ok(!SiteAnswer.safeParse({ status: "failed", message: "MRN 123" }).success);
});

test("missing capabilities depend on what the question needs", () => {
  assert.deepEqual(missingCapabilities(query, ["diagnosis", "specimen-type", "specimen-date"]), ["treatment"]);
  assert.deepEqual(missingCapabilities({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }] }, ["specimen-type"]), []);
  assert.deepEqual(missingCapabilities({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], minTotalVolumeMl: 5, minDraws: 3 }] }, ["specimen-type"]), ["specimen-date", "volume"]);
  const handled: Query = { version: 3, intendedUse: ["academic-research"], sex: "male", specimenGroups: [{ types: [plasma], minVolumeMl: 1, maxFreezeThawCycles: 0, analyses: ["proteomics"] }] };
  assert.deepEqual(missingCapabilities(handled, ["specimen-type", "volume"]), ["sex", "freeze-thaw-cycles", "analyses"]);
});

test("a task opens only if signed by the hub, for this site, before it expires", () => {
  const hub = generateKeyPairSync("ed25519");
  const signed = signTask(task, hub.privateKey);
  assert.deepEqual(openTask(signed, "academic", hub.publicKey), task);
  assert.throws(() => openTask({ ...signed, body: signed.body.replace("academic", "regional") }, "regional", hub.publicKey), /signature/);
  assert.throws(() => openTask(signed, "regional", hub.publicKey), /wrong-site/);
  assert.throws(() => openTask(signed, "academic", hub.publicKey, new Date("2031-01-01")), /expired/);
  assert.throws(() => openTask(signed, "academic", generateKeyPairSync("ed25519").publicKey), /signature/);
});

test("the total counts only sites that answered with a number", () => {
  const result = summarize("q", [
    { siteId: "a", name: "A", status: "answered", patients: 40, specimens: 90, availableSpecimens: 50, dataAsOf: "2026-12-01" },
    { siteId: "b", name: "B", status: "too-few", dataAsOf: "2026-12-01" },
    { siteId: "c", name: "C", status: "no-reply" },
  ]);
  assert.deepEqual(result.total, { patientsUpTo: 40, specimens: 90, sitesCounted: 1, sitesAsked: 3 });
  assert.equal(result.complete, true);
});
