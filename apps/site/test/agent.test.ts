import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { test } from "node:test";
import { signTask, type SignedTask, type SiteReply, type Stock, type Task, type Trace } from "@fbs/contracts";
import { runAgent, TemporaryError, type Answerer } from "../src/agent.ts";
import type { AuditEntry } from "../src/audit.ts";

const now = new Date("2026-12-26T12:00:00Z");
const clock = { now: () => now, sleep: async () => {} };
const hubKeys = generateKeyPairSync("ed25519");
const task = (overrides: Partial<Task> = {}): Task => ({
  id: randomUUID(), siteId: "a", expiresAt: "2026-12-26T12:00:20.000Z",
  request: {
    requester: "r", purpose: "p",
    query: { version: 5, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }], specimenGroups: [{ types: [{ system: "SNOMED", code: "119361006" }] }] },
  },
  ...overrides,
});

/** Feeds the agent these tasks, then stops it. */
async function run(tasks: SignedTask[], answer: Answerer["answer"], traceTimer?: () => number) {
  const stop = new AbortController();
  const replies: SiteReply[] = [];
  const log: AuditEntry[] = [];
  const traces: Trace[] = [];
  await runAgent({
    siteId: "a", hubPublicKey: hubKeys.publicKey, clock, traceTimer,
    answerer: { manifest: { contractVersion: 2, name: "A", capabilities: [], addOns: [], terms: [], dataAsOf: "2026-12-01" }, answer },
    hub: {
      introduce: async () => {},
      nextTask: async () => tasks.shift() ?? void stop.abort(),
      reply: async (_, reply) => void replies.push(reply),
      sendTrace: async (taskId, trace) => {
        const [entry, traced] = log.slice(-2);
        assert.deepEqual(trace.audit, entry); // already in the log
        assert.ok("reply" in entry! && entry.task.id === taskId);
        assert.deepEqual(traced, { at: now.toISOString(), taskId, trace: { steps: trace.steps }, auditCopySent: true }); // and so is what is about to leave
        traces.push(trace);
      },
      stockVersion: async () => undefined,
      sendStock: async () => {},
    },
    audit: { append: async (entry) => void log.push(entry) },
  }, stop.signal);
  return { replies, log, traces };
}

test("a refused task is never run or answered, but is logged with its reason", async () => {
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const { replies, log } = await run([
    signTask(task(), stranger),
    signTask(task({ siteId: "b" }), hubKeys.privateKey),
    signTask(task({ expiresAt: "2026-12-26T11:59:59.000Z" }), hubKeys.privateKey),
    signTask({ sql: "select 1" } as never, hubKeys.privateKey),
  ], () => assert.fail("ran a refused task"));
  assert.deepEqual(replies, []);
  assert.deepEqual(log.map((e) => "refused" in e && e.refused), ["bad-signature", "wrong-site", "expired", "malformed"]);
});

test("every attempt is logged, and error text reaches neither the hub nor the log", async () => {
  const secret = "MRN 12345";
  const failures = [new TemporaryError(secret), new Error(secret)];
  const signed = signTask(task(), hubKeys.privateKey);
  const { replies, log } = await run([signed, signed], async () => { throw failures.shift(); });
  assert.deepEqual(replies, [{ status: "try-again" }, { status: "failed" }]);
  assert.deepEqual(log.map((e) => "reply" in e && e.reply), replies);
  assert.ok(!JSON.stringify([replies, log]).includes(secret));
});

test("only a site with a trace timer sends traces, and only for answers", async () => {
  const signed = signTask(task(), hubKeys.privateKey);
  const answer: Answerer["answer"] = async (_, step) => {
    await step?.("cohort", "sql", "SELECT 1", () => {});
    return { status: "declined" };
  };
  assert.deepEqual((await run([signed], answer)).traces, []);
  const { traces } = await run([signed, signed], answer, () => 0);
  assert.deepEqual(traces.map((t) => t.steps.map((s) => s.name)), [["verify", "cohort", "audit"], ["verify", "cohort", "audit"]]);
  assert.deepEqual((await run([signed], async () => { throw new Error("no"); }, () => 0)).traces, []);
});

test("stock is published once it is quiet, once per version, after it is logged, and taken back when a hospital stops", async () => {
  const stock = (version: string): Stock => ({ version, dataAsOf: "2026-12-01", uses: [["academic-research"]], specimenTypes: [{ system: "SNOMED", code: "119361006" }], mostPerPatient: [5], cohorts: [{ event: null, patients: [[40]], specimens: [[70]] }], breakdowns: [] });
  const next: (Stock | null | undefined)[] = [stock("0000000000000001"), undefined, null, null];
  const stop = new AbortController();
  const seen: unknown[] = [];
  let onHub: string | undefined;
  await runAgent({
    siteId: "a", hubPublicKey: hubKeys.publicKey, clock,
    answerer: {
      manifest: { contractVersion: 2, name: "A", capabilities: [], addOns: [], terms: [], dataAsOf: "2026-12-01" }, answer: async () => ({ status: "declined" }),
      stock: async (published) => { seen.push(["asked", published]); return next.shift(); },
    },
    hub: {
      introduce: async () => {}, reply: async () => {}, sendTrace: async () => {},
      nextTask: async () => { await new Promise(setImmediate); if (next.length === 0) stop.abort(); return undefined; },
      stockVersion: async () => onHub,
      sendStock: async (sent) => { onHub = sent?.version; seen.push(["sent", onHub]); },
    },
    audit: { append: async (entry) => void seen.push(["logged", "stock" in entry && entry.stock?.version]) },
  }, stop.signal);
  const first = "0000000000000001";
  assert.deepEqual(seen.slice(0, 8), [["asked", undefined], ["logged", first], ["sent", first], ["asked", first], ["asked", first], ["logged", undefined], ["sent", undefined], ["asked", undefined]]);
});
