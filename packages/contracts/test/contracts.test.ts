import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { missingCapabilities, openTask, Query, signTask, SiteAnswer, summarize, type Task } from "../src/index.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const query: Query = {
  version: 1,
  diagnoses: [{ system: "SNOMED", code: "254837009" }],
  indexEvent: "distant-metastasis",
  specimenGroups: [
    { types: [plasma], timing: "before-index-event" },
    { types: [plasma], timing: "after-index-event" },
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
});

test("an answer cannot carry anything beyond counts", () => {
  const base = { status: "answered", patients: 12, specimens: 30, availableSpecimens: null, dataAsOf: "2026-12-01" };
  assert.ok(SiteAnswer.safeParse(base).success);
  assert.ok(!SiteAnswer.safeParse({ ...base, patientIds: ["1"] }).success);
  assert.ok(!SiteAnswer.safeParse({ status: "failed", message: "MRN 123" }).success);
});

test("missing capabilities depend on what the question needs", () => {
  assert.deepEqual(missingCapabilities(query, ["diagnosis", "specimen-type", "specimen-date"]), ["distant-metastasis-date"]);
  const untimed: Query = { version: 1, diagnoses: query.diagnoses, specimenGroups: [{ types: [plasma] }] };
  assert.deepEqual(missingCapabilities(untimed, ["diagnosis", "specimen-type"]), []);
});

test("a task opens only if signed by the hub, for this site, before it expires", () => {
  const hub = generateKeyPairSync("ed25519");
  const signed = signTask(task, hub.privateKey);
  assert.deepEqual(openTask(signed, "academic", hub.publicKey), task);
  assert.throws(() => openTask({ ...signed, body: signed.body.replace("academic", "regional") }, "regional", hub.publicKey), /signature/);
  assert.throws(() => openTask(signed, "regional", hub.publicKey), /another site/);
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
