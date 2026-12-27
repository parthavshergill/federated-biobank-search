import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { breakdownGroups, SiteAnswer, type Query } from "@fbs/contracts";
import { GROUPS_PER_PATIENT, release, releaseBreakdown, releaseSpecimens } from "../src/gate.ts";
import { SitePack } from "../src/pack.ts";
import { fileLedger, geometricNoise, keyedNoise, normalize } from "../src/privacy.ts";

const rules = { epsilon: 0.5, minCount: 20, budget: null };
const quiet = () => 0.5; // both halves of the noise cancel out
const gate = (patients: number, perPatient = 1, noise = quiet as (label: string) => number, question = "q") => release(patients, perPatient, rules, noise, question, "2026-12-01");

test("the gate rounds counts and hides small ones, zero included", () => {
  assert.deepEqual(gate(772, 3), { status: "answered", patients: 770, specimens: 2310, dataAsOf: "2026-12-01" });
  assert.deepEqual([0, 1, 19].map((n) => gate(n).status), ["too-few", "too-few", "too-few"]);
});

test("whatever the noise, the answer fits the contract and a group of 10 rarely shows", () => {
  const noise = keyedNoise("secret");
  let shown = 0;
  for (let i = 0; i < 20_000; i++) {
    const answer = SiteAnswer.parse(gate(10, 2, noise, String(i)));
    if (answer.status === "answered") shown++;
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

test("every group of a breakdown comes back, and small ones rarely show despite the stronger noise", () => {
  const noise = keyedNoise("secret");
  for (const by of ["sex", "collection-year"] as const) {
    const groups = breakdownGroups(by, "2026-12-01");
    const raw = new Map([[groups[0]!, 500], [groups[1]!, 10]]);
    assert.deepEqual(releaseBreakdown(raw, groups, by, rules, quiet, "q").map((g) => g.patients), [500, ...groups.slice(1).map(() => null)]);
    let small = 0, moved = 0;
    const n = 10_000;
    for (let i = 0; i < n; i++) {
      const out = releaseBreakdown(raw, groups, by, rules, noise, String(i));
      assert.deepEqual(out.map((g) => g.value), groups);
      if (out[1]!.patients !== null) small++;
      if (out[0]!.patients !== 500) moved++;
    }
    assert.ok(small / n < 0.013, `${by} ${small}`);
    // Rounding hides noise from -5 to 4. The geometric distribution goes beyond that with probability a^5.
    const expected = Math.exp(-rules.epsilon / GROUPS_PER_PATIENT[by]) ** 5;
    assert.ok(Math.abs(moved / n - expected) < 0.025, `${by} ${moved / n} ${expected}`);
  }
});

test("the same question gets the same noise however it is written, and another hospital's differs", () => {
  const code = (c: string) => ({ system: "SNOMED" as const, code: c });
  const diagnosis = (...codes: string[]) => ({ type: "diagnosis" as const, codes: codes.map(code) });
  const a: Query = { version: 5, intendedUse: ["academic-research"], has: [diagnosis("254837009", "363406005"), diagnosis("38341003")], specimenGroups: [{ types: [code("119361006")] }, { types: [code("119364003")] }] };
  const b: Query = {
    specimenGroups: [a.specimenGroups[1]!, { bodySites: undefined, types: [code("119361006")] }, a.specimenGroups[1]!],
    has: [diagnosis("38341003"), diagnosis("363406005", "254837009", "254837009")], version: 5, intendedUse: ["academic-research"],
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
  assert.deepEqual([await first.spend([{ question: "a", epsilon: 1.5 }]), await first.spend([{ question: "a", epsilon: 1.5 }]), await first.spend([{ question: "b", epsilon: 1.5 }]), await first.spend([{ question: "c", epsilon: 1.5 }])], [true, true, true, false]);
  // All or nothing: one new charge that fits doesn't go through beside one that doesn't.
  assert.equal(await first.spend([{ question: "a", epsilon: 1.5 }, { question: "d", epsilon: 0.5 }]), false);
  const restarted = await fileLedger(path, 3);
  assert.deepEqual([await restarted.spend([{ question: "b", epsilon: 1.5 }]), await restarted.spend([{ question: "c", epsilon: 1.5 }])], [true, false]);
});

test("the number of specimens shows only beside a number of patients, with noise for the most one patient can add", () => {
  const specimens = (exact: number, most: number | null, patients: number, noise = quiet as (label: string) => number) => releaseSpecimens(exact, most, gate(patients), rules, noise, "q");
  assert.deepEqual([specimens(900, 24, 12), specimens(944, 24, 40), specimens(944, 5, 40), specimens(944, 1, 40)], [null, 900, 940, 40]);
  assert.deepEqual([specimens(140, 24, 40), specimens(944, null, 40)], [null, null], "mostly noise, and no limit given");
  assert.equal(specimens(36, 5, 40), 40, "never fewer than the patients");
  const spread = (most: number) => {
    const off = Array.from({ length: 2000 }, (_, i) => Math.abs(specimens(100_000, most, 40, keyedNoise(`${i}`))! - 100_000));
    return off.reduce((sum, n) => sum + n, 0) / off.length;
  };
  // The mean distance of this noise is about most / epsilon.
  assert.ok(Math.abs(spread(10) - 20) < 3 && Math.abs(spread(100) - 200) < 20);
});

test("charges that arrive together can't overspend, and a failed write doesn't block the next", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fbs-"));
  t.after(() => rm(dir, { recursive: true }));
  const ledger = await fileLedger(join(dir, "ledger"), 100);
  const spent = await Promise.all(Array.from({ length: 41 }, (_, i) => ledger.spend(Array.from({ length: 5 }, (_, k) => ({ question: `${i} ${k}`, epsilon: 0.5 })))));
  assert.equal(spent.filter(Boolean).length, 40);
  const broken = await fileLedger(join(dir, "later", "ledger"), 1);
  await assert.rejects(broken.spend([{ question: "a", epsilon: 1 }]));
  await mkdir(join(dir, "later"));
  assert.equal(await broken.spend([{ question: "b", epsilon: 1 }]), true, "the lost one was not charged");
});

test("a stock summary of real data needs a budget of its own", async () => {
  const release = { epsilon: 0.5, minCount: 20, budget: 100 };
  const accepts = (synthetic: boolean, budget?: number) => SitePack.safeParse({
    siteId: "test", name: "Test", capabilities: [], synthetic, release, stock: { cohorts: [], uses: [["academic-research"]], mostPerPatient: { any: 1, types: [] }, ...(budget && { budget }) },
  }).success;
  assert.deepEqual([accepts(true), accepts(false), accepts(false, 100), accepts(false, 20)], [true, false, false, true]);
});
