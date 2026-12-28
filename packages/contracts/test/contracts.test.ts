import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { eventsIn, LABELS, openTask, Query, signTask, SiteAnswer, summarize, type RecordedEvent, type Task } from "../src/index.ts";
import { z } from "zod";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const start: RecordedEvent = { type: "treatment", codes: [{ system: "RxNorm", code: "224905" }] };
const query: Query = {
  version: 5, intendedUse: ["academic-research"],
  has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  specimenGroups: [
    { types: [plasma], timing: { when: "before", event: start } },
    { types: [plasma], timing: { when: "after", event: start, withinDays: 90 } },
  ],
};
const task: Task = {
  id: "3f0f3c52-6f0e-4b7e-9f0a-1d2c3b4a5968",
  siteId: "academic",
  expiresAt: "2030-01-01T00:00:00Z",
  request: { query, requester: "r", purpose: "p" },
};

test("a question rejects unknown keys, and timing that refers to nothing or has no limit", () => {
  assert.ok(Query.safeParse(query).success);
  assert.ok(!Query.safeParse({ ...query, sql: "select 1" }).success);
  const timed = (timing: object) => Query.safeParse({ ...query, specimenGroups: [{ types: [plasma], timing }] }).success;
  assert.deepEqual([timed({ when: "before" }), timed({ when: "around", event: start }), timed({ when: "around", event: start, withinDays: 7 })], [false, false, true]);
  assert.deepEqual([timed({ when: "before", event: start, atLeastDays: 365, withinDays: 1095 }), timed({ when: "after", event: start, atLeastDays: 90, withinDays: 90 }), timed({ when: "around", event: start, atLeastDays: 7, withinDays: 30 })], [true, false, false]);
  assert.ok(!Query.safeParse({ ...query, sameDay: true, specimenGroups: [{ types: [plasma], minDraws: 2 }] }).success);
  assert.deepEqual(eventsIn({ ...query, hasAnyOf: [[query.has![0]!, { ...start, timing: { when: "after", event: start } }]] }).map((e) => e.type),
    ["diagnosis", "diagnosis", "treatment", "treatment", "treatment", "treatment"]);
  assert.ok(Query.safeParse({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }] }).success, "anyone, healthy donors included");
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
  const onTreatment = start.codes;
  assert.deepEqual([has({ type: "observation", codes: [plasma], onTreatment }), has({ type: "diagnosis", codes: [plasma], onTreatment }), has({ type: "measurement", codes: [a1c], result: "above-normal" }), has({ type: "measurement", codes: [a1c], result: "above-normal", value: { min: 7, unit: "%" } })], [true, false, true, false]);
  const value = (min: number) => has({ type: "measurement", codes: [a1c], value: { min, unit: "%" } });
  assert.deepEqual([value(130), value(6.51), value(0.0001)], [true, false, false]);
  const tube = (group: object) => Query.safeParse({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], ...group }] }).success;
  assert.deepEqual([tube({ minVolumeMl: 0.5 }), tube({ minVolumeMl: 0.0001 }), tube({ maxFreezeThawCycles: 50 }), tube({ maxHoursToProcessing: 5 })], [true, false, false, false]);
  const aged = (donorAge: object) => Query.safeParse({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], donorAge }] }).success;
  assert.deepEqual([aged({ from: 18, under: 65 }), aged({ from: 47 }), aged({ under: 95 }), aged({})], [true, false, false, false]);
});

test("an answer cannot carry anything beyond counts", () => {
  const base = { status: "answered", patients: 20, specimens: 30, dataAsOf: "2026-12-01" };
  assert.ok(SiteAnswer.safeParse(base).success);
  assert.ok(!SiteAnswer.safeParse({ ...base, patientIds: ["1"] }).success);
  assert.ok(!SiteAnswer.safeParse({ status: "failed", message: "MRN 123" }).success);
  const unsure = (u: object) => SiteAnswer.safeParse({ status: "indeterminate", undetermined: [{ path: "has[0].codes", why: "not-recorded", ...u }], upTo: null }).success;
  assert.deepEqual([unsure({}), unsure({ path: "MRN 123" }), unsure({ patients: 3 })], [true, false, false]);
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
    { siteId: "a", name: "A", status: "answered", patients: 40, specimens: 90, dataAsOf: "2026-12-01" },
    { siteId: "b", name: "B", status: "too-few", dataAsOf: "2026-12-01" },
    { siteId: "c", name: "C", status: "no-reply" },
    { siteId: "d", name: "D", status: "indeterminate", undetermined: [{ path: "sex", why: "not-recorded" }], upTo: { patients: 100, specimens: 200, dataAsOf: "2026-12-01" } },
  ]);
  assert.deepEqual(result.total, { patientsUpTo: 40, specimens: 90, sitesCounted: 1, sitesAsked: 4 });
  assert.equal(result.complete, true);
});

test("every property and listed value of a question has a label", () => {
  interface Node { properties?: Record<string, Node>; enum?: unknown[]; items?: Node; anyOf?: Node[]; oneOf?: Node[]; allOf?: Node[]; $ref?: string; $defs?: Record<string, Node> }
  const root = z.toJSONSchema(Query) as Node, missing = new Set<string>(), seen = new Set<Node>();
  const walk = (node: Node, name: string) => {
    if (node.$ref) node = root.$defs![node.$ref.split("/").at(-1)!]!;
    // The parts of a medical code have an official name.
    if (node.properties?.system) return;
    for (const value of node.enum ?? []) if (typeof value === "string" && !LABELS[name]?.values?.[value]) missing.add(`${name}: ${value}`);
    if (node.properties && seen.has(node)) return;
    seen.add(node);
    for (const part of [node.items, ...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])]) if (part) walk(part, name);
    for (const [key, part] of Object.entries(node.properties ?? {})) {
      if (!["version", "unit"].includes(key) && !LABELS[key]) missing.add(key);
      walk(part, key);
    }
  };
  walk(root, "");
  assert.deepEqual([...missing], []);
  assert.ok(seen.size > 5);
});
