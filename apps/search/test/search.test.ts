import assert from "node:assert/strict";
import { test } from "node:test";
import { Query, summarize, type OfferedAddOn, type SiteManifest, type SiteResult } from "@fbs/contracts";
import type { SearchEvent } from "../src/agent.ts";
import { problems, reason, render, type Search } from "../src/answer.ts";
import { createSearchApp, type SearchAppConfig } from "../src/app.ts";
import type { HubClient } from "../src/hub-client.ts";
import { memoryLimiter } from "../src/limiter.ts";
import type { Model, ModelRequest } from "../src/model.ts";
import { breakdownTable, fitting, offer, type Catalogue } from "../src/offer.ts";
import { memoryRequests, type SpecimenRequest } from "../src/requests.ts";
import { describe, fields, unknownCodes } from "../src/vocabulary.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const query: Query = {
  version: 3, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  indexEvent: { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] },
  specimenGroups: [{ types: [plasma], timing: { when: "before" } }, { types: [plasma], timing: { when: "after" } }],
};
const id = "6f1c2f0e-6a53-4a53-9d0c-0d6c5f1a2b3c";
const sites: SiteResult[] = [
  { siteId: "north", name: "North <b>General</b>", status: "answered", patients: 1770, specimens: 9000, availableSpecimens: null, dataAsOf: "2026-12-01" },
  { siteId: "south", name: "South", status: "too-few", dataAsOf: "2026-11-01" },
];
const done: Search = { id, query, result: summarize(id, sites) };

test("figures and citations come from the result, and the model's own markup is text", () => {
  const html = render(
    "[[1.north.patients]] at [[1.north.name]], [[1.south.patients]] at South. <img src=x onerror=alert(1)> [click](javascript:alert(1))", [done]);
  assert.match(html, /<p><a class="cite" href="#s1-north">≈1,770<sup>1<\/sup><\/a> at North &#60;b&#62;General/);
  assert.match(html, /href="#s1-south">too few to show<sup>2<\/sup>/);
  // Rows are numbered on through the conversation.
  assert.match(render("[[2.south.patients]]", [done, done]), /href="#s2-south">too few to show<sup>4<\/sup>/);
  // One hospital's count needs no "up to", because nobody can be in two.
  assert.match(render("[[1.total.patients]]", [done]), /<a class="cite" href="#s1-total">≈1,770<\/a>/);
  const both: Search = { ...done, result: summarize(id, [sites[0]!, { ...sites[0]!, siteId: "south" }]) };
  assert.match(render("There are up to [[1.total.patients]].", [both]), /are <a[^>]*>up to ≈3,540/);
  assert.match(render("Now: [[1.total.available]]", [done]), /at least ≈0</);
  assert.doesNotMatch(html, /<img|<b>|javascript:/);
});

test("a draft with typed-out figures or dead references is refused", () => {
  const wrong = (markdown: string, asked = "") => problems(markdown, [done], asked).length;
  assert.equal(wrong("[[1.north.patients]] patients.\n\n1. HER2 and COVID-19 are names."), 0);
  assert.equal(wrong("About 1,770 patients."), 1);
  assert.equal(wrong("About 40% of them."), 1);
  assert.equal(wrong("You asked for 500 patients.", "I need 500 patients"), 0);
  const aged = { ...done, query: { ...query, specimenGroups: [{ types: [plasma], donorAge: { from: 65 } }] } } as Search;
  assert.deepEqual([problems("Aged 65 or over.", [aged], "").length, wrong("Aged 65 or over.")], [0, 1]);
  const split = { ...done, result: summarize(id, [{ ...sites[0]!, breakdown: [{ value: "60-69", patients: 40 }] } as SiteResult]) };
  assert.deepEqual([problems("Most are 60 to 69.", [split], "").length, problems("There are 40.", [split], "").length], [0, 1]);
  assert.equal(wrong("[[2.north.patients]]"), 1);
  assert.equal(wrong("[[1.east.patients]]"), 1);
  assert.equal(wrong("[[1.north.mrn]]"), 1);
  assert.equal(wrong("[[north]]"), 1);
});

const addOns: OfferedAddOn[] = [{
  id: "wgs", name: "Genome at 30x", description: "d", priceUsd: 1850, per: "specimen", turnaroundDays: 45, siteId: "north", offeredBy: "North",
}];
const terms: SiteManifest["terms"] = [
  { specimenTypes: [plasma], priceUsd: 85, per: "specimen", turnaroundDays: 21, permittedUses: ["academic-research", "commercial-research"] },
  { specimenTypes: [{ system: "SNOMED", code: "441652008" }], priceUsd: 260, per: "specimen", turnaroundDays: 35, permittedUses: ["academic-research"] },
];
const published: Catalogue = { addOns, terms: { north: terms }, names: { north: "North" } };
test("a price comes from its seller, never from the model", () => {
  assert.match(render("Genome at 30x: [[addon.north.wgs]].", [], published), /Genome at 30x: \$1,850 per specimen, about 45 days\./);
  const wrong = (markdown: string) => problems(markdown, [], "", published).length;
  assert.deepEqual([wrong("[[addon.north.wgs]]"), wrong("[[addon.south.wgs]]"), wrong("[[addon.platform.wgs]]"), wrong("It costs $1,850."), wrong("[[terms.south.119361006]]")], [0, 1, 1, 1, 1]);
  assert.match(render("Plasma is [[terms.north.119361006]].", [], published), /Plasma is \$85 per specimen, about 21 days\./);
});

test("a query shows as its fields and values, every one of them", () => {
  assert.equal(describe({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }] }),
    "intendedUse: academic-research; specimenGroups[0].types: Plasma specimen SNOMED 119361006");
  const all: Query = {
    version: 3, intendedUse: ["academic-research", "ai-training"], sex: "female",
    has: [{ type: "measurement", codes: [{ system: "LOINC", code: "4548-4" }], value: { min: 6.5, unit: "%" } }],
    lacks: [{ type: "observation", codes: [{ system: "SNOMED", code: "77176002" }] }],
    indexEvent: { type: "treatment", codes: [{ system: "RxNorm", code: "1991302" }, { system: "RxNorm", code: "1" }] },
    specimenGroups: [{ types: [plasma], timing: { when: "after", withinDays: 365 }, maxFreezeThawCycles: 0, availableNow: true, analyses: ["proteomics", "rna-sequencing"] }],
    breakdown: "sex",
  };
  assert.deepEqual(fields(all).map((f) => [f.path, f.value, f.without?.path]), [
    ["intendedUse", "academic-research, ai-training", undefined],
    ["sex", "female", "sex"],
    ["has[0].type", "measurement", "has[0]"],
    ["has[0].codes", "Hemoglobin A1c in blood LOINC 4548-4", undefined],
    ["has[0].value.min", "6.5", "has[0].value"],
    ["has[0].value.unit", "%", undefined],
    ["lacks[0].type", "observation", "lacks[0]"],
    ["lacks[0].codes", "Smoker SNOMED 77176002", undefined],
    // The timing needs it.
    ["indexEvent.type", "treatment", undefined],
    ["indexEvent.codes", "Semaglutide RxNorm 1991302, RxNorm 1", undefined],
    // The last specimen group has to stay.
    ["specimenGroups[0].types", "Plasma specimen SNOMED 119361006", undefined],
    ["specimenGroups[0].timing.when", "after", "specimenGroups[0].timing"],
    ["specimenGroups[0].timing.withinDays", "365", "specimenGroups[0].timing.withinDays"],
    ["specimenGroups[0].maxFreezeThawCycles", "0", "specimenGroups[0].maxFreezeThawCycles"],
    ["specimenGroups[0].availableNow", "true", "specimenGroups[0].availableNow"],
    ["specimenGroups[0].analyses", "proteomics, rna-sequencing", "specimenGroups[0].analyses"],
    ["breakdown", "sex", "breakdown"],
  ]);
});

test("each field can be taken away, leaving a query that can still be asked", () => {
  const full: Query = { ...query, sex: "female", specimenGroups: [{ types: [plasma], timing: { when: "before" }, minVolumeMl: 1 }, { types: [plasma] }] };
  const without = (path: string) => fields(full).find((f) => f.path === path)!.without!.query;
  for (const f of fields(full)) if (f.without) assert.ok(Query.safeParse(f.without.query).success);
  assert.deepEqual(without("sex"), { ...query, specimenGroups: full.specimenGroups });
  assert.equal("has" in without("has[0].type"), false);
  assert.deepEqual(without("specimenGroups[0].timing.when").specimenGroups[0], { types: [plasma], minVolumeMl: 1 });
  assert.deepEqual(without("specimenGroups[1].types").specimenGroups, [full.specimenGroups[0]]);
});

test("the intended use can be swapped for the other kind of researcher", () => {
  const { swap } = fields({ ...query, intendedUse: ["ai-training", "commercial-research"] })[0]!;
  assert.equal(swap!.value, "academic-research");
  assert.deepEqual(swap!.query, { ...query, intendedUse: ["ai-training", "academic-research"] });
});

test("a code's number is not a figure the model may type, but a value in the query is", () => {
  const asked = [{ id: "", query: { ...query, specimenGroups: [{ types: [plasma], minVolumeMl: 5 }] } as Query, result: { sites: [] } as never }];
  assert.deepEqual([problems("Tubes of 5 mL.", asked, "").length, problems("We found 119361006.", asked, "").length, problems("We found 3.", asked, "").length], [0, 1, 1]);
});

test("a hospital that gives no count shows its status and reasons as they came", () => {
  const site = (rest: object) => reason({ siteId: "s", name: "S", ...rest } as SiteResult);
  const semaglutide = { system: "RxNorm", code: "1991302", why: "not-recorded" };
  assert.deepEqual([
    site({ status: "too-few" }), site({ status: "declined" }), site({ status: "declined", why: "intended-use" }),
    site({ status: "cannot-answer", missing: ["donor-age"] }), site({ status: "cannot-answer", missing: ["analyses", "code"], codes: [semaglutide] }),
  ], ["too-few", "declined", "declined: intended-use", "cannot-answer: donor-age", "cannot-answer: analyses, code, not-recorded Semaglutide RxNorm 1991302"]);
});

test("prices, add-ons and breakdowns follow the query", () => {
  const block = { system: "SNOMED", code: "441652008" } as const;
  const both: Query = { version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }, { types: [block] }] };
  assert.deepEqual(offer(both, terms), {
    prices: [{ priceUsd: 85, per: "specimen" }, { priceUsd: 260, per: "specimen" }], perPatientUsd: 345, turnaroundDays: 35, permittedUses: ["academic-research"],
  });
  // Either type would do, and they cost different amounts.
  assert.equal(offer({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma, block] }] }, terms), undefined);
  assert.equal(offer(both), undefined);
  const forBlood = { ...addOns[0]!, analysis: "proteomics" as const, specimenTypes: [{ system: "SNOMED" as const, code: "119297000" }] };
  assert.deepEqual(fitting(both, [forBlood]).map((a) => a.perPatient), [1]);
  assert.deepEqual(fitting({ version: 3, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], analyses: ["proteomics"] }] }, [forBlood]), []);

  const answered = { ...sites[0]!, name: "North", breakdown: [{ value: "0-9", patients: null }, { value: "10-19", patients: 40 }, { value: "90+", patients: null }] } as SiteResult;
  assert.deepEqual(breakdownTable({ ...both, breakdown: "donor-age" }, [answered, sites[1]!]), {
    title: "donor-age", sites: ["North"], groups: [{ name: "10-19", patients: [40] }], hidden: 2,
  });
  assert.equal(breakdownTable(both, [answered]), undefined);
});

test("a request is saved with a reference and a cost worked out here, and nothing it can't support", async () => {
  const { app } = setup(undefined);
  await (await app.request("/api/search", { method: "POST", body: JSON.stringify({ query, history: [] }) })).text();
  const save = (change: object = {}) => app.request("/api/requests", {
    method: "POST", body: JSON.stringify({ queryId: id, query, sites: [{ siteId: "north", patients: 10 }], addOns: [{ siteId: "north", id: "wgs" }], ...change }),
  });
  const res = await save();
  assert.equal(res.status, 201);
  const saved = (await res.json()) as SpecimenRequest;
  // Two tubes from each of ten patients, each sequenced.
  assert.equal(saved.estimateUsd, 10 * 2 * (85 + 1850));
  assert.match(saved.reference, /^R-[2-9A-HJ-NP-Z]{8}$/);
  assert.deepEqual(await (await app.request(`/api/requests/${saved.reference}`)).json(), saved);
  assert.equal((await app.request("/api/requests/R-22222222")).status, 404);
  for (const change of [
    { sites: [{ siteId: "south", patients: 1 }], addOns: [] }, { sites: [{ siteId: "north", patients: 1780 }] },
    { sites: [{ siteId: "north", patients: 1 }, { siteId: "north", patients: 1 }] }, { addOns: [{ siteId: null, id: "wgs" }] }, { email: "a@b.c" },
  ]) assert.equal((await save(change)).status, 400, JSON.stringify(change));
});

test("a wrong unit is caught before the hospitals see it", () => {
  const wrong = (value: { min: number; unit: string }, code: string) =>
    unknownCodes({ version: 3, intendedUse: ["academic-research"], has: [{ type: "measurement", codes: [{ system: "LOINC", code }], value }], specimenGroups: [{ types: [plasma] }] });
  assert.deepEqual(wrong({ min: 6.5, unit: "%" }, "4548-4"), []);
  assert.deepEqual(wrong({ min: 48, unit: "mmol/mol" }, "4548-4"), ["Hemoglobin A1c in blood is measured in %"]);
  assert.deepEqual(wrong({ min: 1, unit: "%" }, "16112-5"), ["Estrogen receptor in tissue has no numeric value"]);
});

type Reply = { text: string } | { call: unknown };
/** A model that says these things in turn, and keeps what it was sent. */
function script(...replies: Reply[]): { model: Model; seen: ModelRequest["messages"][] } {
  const seen: ModelRequest["messages"][] = [];
  return {
    seen,
    model: async ({ messages }) => {
      seen.push(structuredClone(messages));
      const reply = replies.shift()!;
      return ("text" in reply
        ? { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ answer: reply.text, next: ["Only plasma"] }) }] }
        : { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "search_hospitals", input: "sql" in (reply.call as object) ? reply.call : { query: reply.call, label: "Plasma", assumed: ["Plasma"] } }] }) as never;
    },
  };
}

function setup(model: Model | undefined, limits = { perVisitorPerMinute: 100, perDay: 100 }) {
  let now = Date.UTC(2026, 0, 1);
  const clock = { now: () => new Date(now), sleep: async (ms: number) => void (now += ms) };
  const asked: Query[] = [];
  let looks = 0;
  const hub: HubClient = {
    ask: async (q) => { asked.push(q); looks = 0; return id; },
    addOns: async () => addOns,
    sites: async () => [{ siteId: "north", manifest: { terms } as SiteManifest }, { siteId: "south", manifest: {} as SiteManifest }],
    result: async () => summarize(id, looks++ === 0 ? [sites[0]!, { siteId: "south", name: "South", status: "retrying" }] : sites),
  };
  const config: SearchAppConfig = { hub, model, clock, limiter: memoryLimiter(clock, limits), requests: memoryRequests(), visitor: () => "v" };
  const app = createSearchApp(config);
  const post = (question: string, history: unknown[] = []) =>
    app.request("/api/search", { method: "POST", body: JSON.stringify({ question, history }) });
  const events = async (...args: Parameters<typeof post>) =>
    (await (await post(...args)).text()).trim().split("\n").map((line) => JSON.parse(line) as SearchEvent);
  return { app, post, events, asked, clock };
}

test("a question becomes a query, then a cited answer, and a follow-up can use it", async () => {
  const { model, seen } = script({ call: query }, { text: "North has [[1.north.patients]]." }, { text: "Still [[1.north.patients]]." });
  const { events, asked } = setup(model);
  const first = await events("Breast cancer plasma around metastasis?");
  assert.deepEqual(asked, [query]);
  assert.deepEqual(first.map((e) => e.type), ["search", "sites", "sites", "answer"]);
  const [asking, waiting] = [first[0]!, first[1]!];
  assert.ok(asking.type === "search" && waiting.type === "sites");
  assert.deepEqual([asking.label, asking.assumed, asking.fields[0]!.path], ["Plasma", ["Plasma"], "intendedUse"]);
  assert.deepEqual(asking.addOns.map((a) => a.id), ["wgs"]);
  const { offer: price, ...row } = waiting.rows[0]!;
  assert.equal(price!.perPatientUsd, 170);
  assert.deepEqual([row, waiting.rows[1]], [{ siteId: "north", number: 1 }, { siteId: "south", number: 2, reason: "retrying" }]);
  const answer = first.at(-1)!;
  assert.ok(answer.type === "answer");
  assert.match(answer.html, /1,770/);
  assert.deepEqual(answer.next, ["Only plasma"]);

  const second = await events("And now?", [answer.turn]);
  assert.match((second[0] as { html: string }).html, /href="#s1-north">≈1,770/);
  assert.match(JSON.stringify(seen.at(-1)), /<result>.*1770/);
});

test("a bad query or an unlisted code goes back to the model, not to the hospitals", async () => {
  const { model, seen } = script(
    { call: { sql: "select 1" } }, { call: { ...query, has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "13645006" }] }] } }, { text: "Which disease do you mean?" });
  const { events, asked } = setup(model);
  assert.deepEqual((await events("Something rare?")).map((e) => e.type), ["answer"]);
  assert.equal(asked.length, 0);
  assert.match(JSON.stringify(seen.at(-1)), /SNOMED 13645006 is not a listed diagnosis/);
});

test("an invented figure is sent back once, and never shown if it stays", async () => {
  const fixed = script({ call: query }, { text: "There are 1,770." }, { text: "There are [[1.north.patients]]." });
  assert.equal((await setup(fixed.model).events("q")).at(-1)!.type, "answer");
  assert.match(JSON.stringify(fixed.seen.at(-1)), /typed out: 1770/);
  const stubborn = await setup(script(...Array.from({ length: 8 }, () => ({ text: "There are 999." }))).model).events("q");
  assert.deepEqual(stubborn.map((e) => e.type), ["error"]);
});

test("a query runs as it is without the model, and can be asked about afterwards", async () => {
  const { asked, app } = setup(undefined);
  const run = async (body: unknown) => app.request("/api/search", { method: "POST", body: JSON.stringify(body) });
  const seen = (await (await run({ query, history: [] })).text()).trim().split("\n").map((line) => JSON.parse(line) as SearchEvent);
  assert.deepEqual(asked, [query]);
  assert.deepEqual(seen.map((e) => e.type), ["search", "sites", "sites", "answer"]);
  const last = seen.at(-1)!;
  assert.ok(last.type === "answer" && last.html === "");
  const { model } = script({ text: "About [[1.north.patients]]." });
  assert.equal((await setup(model).events("How many?", [last.turn])).at(-1)!.type, "answer");
  assert.equal((await run({ query: { version: 2 }, history: [] })).status, 400);
});

test("one question gets at most four searches", async () => {
  const { model } = script(...Array.from({ length: 5 }, () => ({ call: query })), { text: "Done." });
  const { events, asked } = setup(model);
  await events("q");
  assert.equal(asked.length, 4);
});

test("limits hold per visitor and per day, and errors keep their detail on the server", async (t) => {
  const answers = () => script(...Array.from({ length: 9 }, () => ({ text: "Hello." }))).model;
  const minute = setup(answers(), { perVisitorPerMinute: 1, perDay: 2 });
  assert.equal((await minute.post("q")).status, 200);
  assert.equal((await minute.post("q")).status, 429);
  await minute.clock.sleep(60_000);
  assert.equal((await minute.post("q")).status, 200);
  await minute.clock.sleep(60_000);
  assert.match(await (await minute.post("q")).text(), /Today's limit/);
  await minute.clock.sleep(86_400_000);
  assert.equal((await minute.post("q")).status, 200);

  const off = setup(undefined);
  assert.equal((await off.post("q")).status, 503);
  assert.equal((await off.post("")).status, 400);
  for (const path of ["/", "/search"]) assert.match(await (await off.app.request(path)).text(), /What specimens do you need/);
  const old = { question: "q", answer: "a", searches: [{ id, query: { version: 1 } }] };
  assert.match(await (await off.post("q", [old])).text(), /reload the page/);

  t.mock.method(console, "error", () => {});
  const broken = await setup(async () => { throw new Error("key sk-123 rejected"); }).events("q");
  assert.deepEqual(broken, [{ type: "error", message: "The search did not finish. Please try again." }]);
});
