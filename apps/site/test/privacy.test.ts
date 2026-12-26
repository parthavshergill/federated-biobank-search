import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SiteAnswer, type Query } from "@fbs/contracts";
import { release } from "../src/gate.ts";
import { fileLedger, geometricNoise, keyedNoise, normalize } from "../src/privacy.ts";

const rules = { epsilon: 0.5, minCount: 20, maxSpecimensPerPatient: 5, budget: null };
const quiet = () => 0.5; // both halves of the noise cancel out
const gate = (patients: number, specimens: number, availableSpecimens: number, noise = quiet as (label: string) => number, question = "q") =>
  release({ patients, specimens, availableSpecimens }, rules, noise, question, "2026-12-01");

test("the gate rounds counts and hides small ones, zero included", () => {
  assert.deepEqual(gate(772, 9364, 6721), { status: "answered", patients: 770, specimens: 9360, availableSpecimens: 6720, dataAsOf: "2026-12-01" });
  assert.deepEqual([0, 1, 19].map((n) => gate(n, n, n).status), ["too-few", "too-few", "too-few"]);
  const few = gate(20, 40, 19);
  assert.equal(few.status === "answered" && few.availableSpecimens, null);
});

test("whatever the noise, the answer fits the contract and a group of 10 rarely shows", () => {
  const noise = keyedNoise("secret");
  let shown = 0;
  for (let i = 0; i < 20_000; i++) {
    const answer = SiteAnswer.parse(gate(10, 12, 3, noise, String(i)));
    if (answer.status === "answered") {
      shown++;
      assert.ok(answer.specimens >= answer.patients && (answer.availableSpecimens ?? 0) <= answer.specimens);
    }
  }
  assert.ok(shown / 20_000 < 0.01, `${shown}`);
});

test("the noise has the geometric distribution that differential privacy needs", () => {
  const noise = keyedNoise("secret");
  for (const [epsilon, sensitivity] of [[0.5, 1], [0.5, 6]] as const) {
    const n = 200_000, a = Math.exp(-epsilon / sensitivity);
    const seen = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const x = geometricNoise(noise, String(i), epsilon, sensitivity);
      seen.set(x, (seen.get(x) ?? 0) + 1);
    }
    for (const x of [-3, -1, 0, 1, 3]) {
      const expected = n * ((1 - a) / (1 + a)) * a ** Math.abs(x);
      assert.ok(Math.abs((seen.get(x) ?? 0) - expected) < 5 * Math.sqrt(expected), `epsilon ${epsilon}, noise ${x}`);
    }
  }
});

test("the same question gets the same noise however it is written, and another hospital's differs", () => {
  const code = (c: string) => ({ system: "SNOMED" as const, code: c });
  const diagnosis = (...codes: string[]) => ({ type: "diagnosis" as const, codes: codes.map(code) });
  const a: Query = { version: 2, has: [diagnosis("254837009", "363406005"), diagnosis("38341003")], specimenGroups: [{ types: [code("119361006")] }, { types: [code("119364003")] }] };
  const b: Query = {
    specimenGroups: [a.specimenGroups[1]!, { bodySites: undefined, types: [code("119361006")] }, a.specimenGroups[1]!],
    has: [diagnosis("38341003"), diagnosis("363406005", "254837009", "254837009")], version: 2,
  };
  assert.equal(normalize(a), normalize(b));
  assert.notEqual(normalize(a), normalize({ ...a, lacks: a.has }));
  assert.notEqual(normalize(a), normalize({ ...a, specimenGroups: [{ ...a.specimenGroups[0]!, minVolumeMl: 1 }, a.specimenGroups[1]!] }));
  assert.equal(keyedNoise("s1")("q"), keyedNoise("s1")("q"));
  assert.notEqual(keyedNoise("s1")("q"), keyedNoise("s2")("q"));
});

test("a question is charged once, and the account survives a restart", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fbs-"));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, "ledger");
  const first = await fileLedger(path, 3);
  assert.deepEqual([await first.spend("a", 1.5), await first.spend("a", 1.5), await first.spend("b", 1.5), await first.spend("c", 1.5)], [true, true, true, false]);
  const restarted = await fileLedger(path, 3);
  assert.deepEqual([await restarted.spend("b", 1.5), await restarted.spend("c", 1.5)], [true, false]);
});
