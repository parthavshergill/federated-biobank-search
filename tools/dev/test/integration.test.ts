import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ANY_SPECIMEN, stockQuery, systemClock, type SiteStock, type OfferedAddOn, type QueryRequest, type QueryResult, type QueryTimeline } from "@fbs/contracts";
import { platformAddOns } from "@fbs/hub/add-ons";
import { createApp } from "@fbs/hub/app";
import { memoryDoorbell } from "@fbs/hub/doorbell";
import { memoryStore } from "@fbs/hub/stores/memory";
import { runAgent } from "@fbs/site/agent";
import type { AuditEntry } from "@fbs/site/audit";
import { buildStore } from "@fbs/site/build";
import { httpHubClient } from "@fbs/site/hub-client";
import { loadPack } from "@fbs/site/pack";
import { keyedNoise, noLedger } from "@fbs/site/privacy";
import { Site } from "@fbs/site/site";
import { generate } from "../data.ts";

const sitesDir = join(import.meta.dirname, "../../../sites");
const plasma = { system: "SNOMED", code: "119361006" } as const;
const question: QueryRequest = {
  requester: "test", purpose: "test",
  query: { version: 5, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }], specimenGroups: [{ types: [plasma] }], breakdown: "sex" },
};

test("every site pack builds, connects and answers through the real hub and agent, with no network or database", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fbs-"));
  t.after(() => rm(dir, { recursive: true }));
  const siteIds = await readdir(sitesDir);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const app = createApp({
    store: memoryStore(), doorbell: memoryDoorbell(systemClock), clock: systemClock, signingKey: privateKey, addOns: platformAddOns, deadlineSeconds: 20, pollSeconds: 1,
    sites: Object.fromEntries(siteIds.map((id) => [id, `token-${id}`])),
  });
  const stop = new AbortController();
  const audited: string[] = [];

  const agents = await Promise.all(siteIds.map(async (siteId) => {
    const packDir = join(sitesDir, siteId);
    const nativeDir = join(dir, siteId);
    const storePath = join(dir, `${siteId}.duckdb`);
    await generate(siteId, nativeDir, 3_000);
    await buildStore({ packDir, nativeDir, storePath, linkPath: join(dir, `${siteId}.link`) });
    const pack = await loadPack(packDir);
    assert.equal(pack.siteId, siteId);
    return {
      siteId, hubPublicKey: publicKey, clock: systemClock, traceTimer: () => performance.now(),
      answerer: await Site.openFile(storePath, pack, { noise: keyedNoise(siteId), ledger: noLedger }),
      hub: httpHubClient({ url: "http://hub", token: `token-${siteId}`, stop: stop.signal, fetch: (url, init) => app.request(url, init) }),
      audit: { append: async (entry: AuditEntry) => void audited.push(`${siteId} ${"reply" in entry ? entry.reply.status : "trace" in entry ? "trace" : "stock" in entry ? "stock" : "other"}`) },
    };
  }));
  const running = agents.map((agent) => runAgent(agent, stop.signal));

  const get = async <T>(path: string) => (await (await app.request(path)).json()) as T;
  while ((await get<unknown[]>("/api/sites")).length < siteIds.length) await systemClock.sleep(20);
  const offers = await get<OfferedAddOn[]>("/api/add-ons");
  assert.deepEqual([...new Set(offers.map((a) => a.siteId))], [null, ...siteIds.toSorted()]);
  const asked = await app.request("/api/queries", { method: "POST", body: JSON.stringify(question) });
  const { id } = (await asked.json()) as { id: string };
  let result: QueryResult;
  do {
    await systemClock.sleep(50);
    result = await get(`/api/queries/${id}`);
  } while (!result.complete);
  let timeline: QueryTimeline;
  do timeline = await get(`/api/queries/${id}/timeline`); while (timeline.sites.some((s) => !s.trace));
  // Published once they are idle, and the same number that a search gives.
  let stocks: SiteStock[];
  do {
    await systemClock.sleep(50);
    stocks = await get("/api/stock");
  } while (stocks.length < siteIds.length);
  stop.abort();
  await Promise.all(running);
  for (const [i, { siteId, stock }] of stocks.entries()) {
    assert.equal(siteId, siteIds.toSorted()[i]);
    const { answerer } = agents.find((a) => a.siteId === siteId)!, last = stock.specimenTypes.at(-1)!;
    const answers = await Promise.all([ANY_SPECIMEN, last].map((type) => answerer.answer(stockQuery(null, type, stock.uses[0]!))));
    assert.deepEqual(answers.map((a) => (a.status === "answered" ? a.patients : null)), [stock.cohorts[0]!.patients![0]![0], stock.cohorts[0]!.patients![0]!.at(-1)]);
  }

  assert.deepEqual(result.sites.map((s) => `${s.siteId} ${s.status}`), siteIds.toSorted().map((s) => `${s} answered`));
  assert.ok(result.sites.every((s) => s.status === "answered" && s.patients >= 10 && s.specimens === s.patients));
  for (const s of result.sites) assert.deepEqual(s.status === "answered" && s.breakdown?.map((g) => [g.value, g.patients !== null]), [["female", true], ["male", false], ["not recorded", false]]);
  assert.deepEqual(audited.toSorted(), siteIds.toSorted().flatMap((s) => [`${s} answered`, `${s} stock`, `${s} trace`]));
  const steps = ["verify", "codes", "cohort", "group_0", "matched", "matched_specimens", "breakdown", "release", "audit"];
  for (const site of timeline.sites) {
    assert.deepEqual(site.trace!.steps.map((s) => s.name), steps);
    const { task, reply } = site.trace!.audit!;
    assert.deepEqual([task.siteId, reply.status], [site.siteId, "answered"]);
  }
});
