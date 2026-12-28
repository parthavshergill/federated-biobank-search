import type { Entry } from "../web/conversation.ts";
import { linesOf } from "../web/lines.ts";
import { needsPeople } from "../web/words.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { UIMessageChunk } from "ai";
import { ANY_SPECIMEN, Query, summarize, type OfferedAddOn, type SiteManifest, type SiteResult, type Stock } from "@fbs/contracts";
import type { Answer, Asked, Reading } from "../src/agent.ts";
import { problems, reason, render, type Search } from "../src/answer.ts";
import type { Catalog } from "../src/catalog.ts";
import { createSearchApp, type SearchAppConfig } from "../src/app.ts";
import type { HubClient } from "../src/hub-client.ts";
import { pubmed, type Literature, type Paper } from "../src/literature.ts";
import { memoryLimiter } from "../src/limiter.ts";
import { claude, type Model } from "../src/model.ts";
import { breakdownTable, fitting, offer, type Catalogue } from "../src/offer.ts";
import { affordable, allocate, bill, choices, costText } from "../src/order.ts";
import { memoryRequests, type SpecimenRequest } from "../src/requests.ts";
import { describe, fields, unknownCodes } from "../src/vocabulary.ts";
import { changeName, funnel, saidAmount, View, viewProblems, within } from "../src/view.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const breastCancer = { system: "SNOMED", code: "254837009" } as const;
const query: Query = {
  version: 5, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  specimenGroups: [{ types: [plasma], timing: { when: "before", event: { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] } } }, { types: [plasma], timing: { when: "after", event: { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] } } }],
};
const id = "6f1c2f0e-6a53-4a53-9d0c-0d6c5f1a2b3c";
const sites: SiteResult[] = [
  { siteId: "north", name: "North <b>General</b>", status: "answered", patients: 1770, specimens: 9000, dataAsOf: "2026-12-01" },
  { siteId: "south", name: "South", status: "too-few", dataAsOf: "2026-11-01" },
];
const done: Search = { id, query, result: summarize(id, sites) };

test("figures and citations come from the result, and the model's own markup is text", () => {
  const html = render(
    "[[1.north.patients]] at [[1.north.name]], [[1.south.patients]] at South. <img src=x onerror=alert(1)> [click](javascript:alert(1))", [done]);
  assert.match(html, /<p><a class="cite" href="#s1-north">≈1,770<\/a> at North &#60;b&#62;General/);
  assert.match(html, /href="#s1-south">too few to show</);
  // One hospital's count needs no "up to", because nobody can be in two.
  assert.match(render("[[1.total.patients]]", [done]), /<a class="cite" href="#s1-total">≈1,770<\/a>/);
  const both: Search = { ...done, result: summarize(id, [sites[0]!, { ...sites[0]!, siteId: "south" }]) };
  assert.match(render("There are up to [[1.total.patients]].", [both]), /are <a[^>]*>up to ≈3,540/);
  assert.match(render("Now: [[1.total.specimens]]", [done]), /≈9,000</);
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
  assert.equal(describe({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }] }),
    "intendedUse: academic-research; specimenGroups[0].types: Plasma specimen SNOMED 119361006");
  const all: Query = {
    version: 5, intendedUse: ["academic-research", "ai-training"], sex: "female",
    has: [{ type: "measurement", codes: [{ system: "LOINC", code: "4548-4" }], value: { min: 6.5, unit: "%" } }],
    lacks: [{ type: "observation", codes: [{ system: "SNOMED", code: "77176002" }] }],
    specimenGroups: [{ types: [plasma], timing: { when: "after", event: { type: "treatment", codes: [{ system: "RxNorm", code: "1991302" }, { system: "RxNorm", code: "1" }] }, withinDays: 365 }, maxFreezeThawCycles: 0, tubes: 2, analyses: ["proteomics", "rna-sequencing"] }],
    breakdown: "sex",
  };
  assert.deepEqual(fields(all).map((f) => [f.label, f.value, f.codes, f.without?.path]), [
    ["Use", "Academic research, AI training", undefined, undefined],
    ["Sex", "Female", undefined, "sex"],
    ["Measurement", "Hemoglobin A1c in blood", "LOINC 4548-4", "has[0]"],
    ["Value", "≥ 6.5 %", undefined, "has[0].value"],
    ["Excluded observation", "Smoker", "SNOMED 77176002", "lacks[0]"],
    // The last specimen group has to stay.
    ["Specimen", "Plasma specimen", "SNOMED 119361006", undefined],
    ["Timing", "After semaglutide, RxNorm 1", "RxNorm 1991302, RxNorm 1", "specimenGroups[0].timing"],
    ["Window", "≤ 365 days", undefined, "specimenGroups[0].timing.withinDays"],
    ["Freeze-thaw cycles", "≤ 0", undefined, "specimenGroups[0].maxFreezeThawCycles"],
    ["Tubes", "2", undefined, "specimenGroups[0].tubes"],
    ["Analysis", "Proteomics, RNA sequencing", undefined, "specimenGroups[0].analyses"],
    ["Breakdown", "Sex", undefined, "breakdown"],
  ]);
  // The ends of a range go by its name, and two specimen groups are told apart.
  assert.deepEqual(fields({ ...query, specimenGroups: [{ types: [plasma], donorAge: { from: 18, under: 65 } }, { types: [plasma] }] }).slice(2).map((f) => `${f.label}: ${f.value}`),
    ["Specimen 1: Plasma specimen", "Age 1: ≥ 18 years", "Age 1: < 65 years", "Specimen 2: Plasma specimen"]);
  assert.equal(changeName("specimenGroups[0].maxHoursToProcessing", 4), "Processing time ≤ 4 hours");
});

test("each field can be taken away, leaving a query that can still be asked", () => {
  const full: Query = { ...query, sex: "female", specimenGroups: [{ types: [plasma], timing: { when: "before", event: { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] } }, minVolumeMl: 1 }, { types: [plasma] }] };
  const without = (path: string) => fields(full).find((f) => f.path === path)!.without!.query;
  for (const f of fields(full)) if (f.without) assert.ok(Query.safeParse(f.without.query).success);
  assert.deepEqual(without("sex"), { ...query, specimenGroups: full.specimenGroups });
  assert.equal("has" in without("has[0].type"), false);
  assert.deepEqual(without("specimenGroups[0].timing.when").specimenGroups[0], { types: [plasma], minVolumeMl: 1 });
  assert.deepEqual(without("specimenGroups[1].types").specimenGroups, [full.specimenGroups[0]]);
});

test("the intended use can be swapped for the other kind of researcher", () => {
  const { swap } = fields({ ...query, intendedUse: ["ai-training", "commercial-research"] })[0]!;
  assert.equal(swap!.label, "Use academic research");
  assert.deepEqual(swap!.query, { ...query, intendedUse: ["ai-training", "academic-research"] });
});

test("a code's number is not a figure the model may type, but a value in the query is", () => {
  const asked = [{ id: "", query: { ...query, specimenGroups: [{ types: [plasma], minVolumeMl: 5 }] } as Query, result: { sites: [] } as never }];
  assert.deepEqual([problems("Tubes of 5 mL.", asked, "").length, problems("We found 119361006.", asked, "").length, problems("We found 3.", asked, "").length], [0, 1, 1]);
});

test("a hospital that gives no count shows its status and what it could not check", () => {
  const site = (rest: object) => reason({ siteId: "s", name: "S", ...rest } as SiteResult);
  const semaglutide = { system: "RxNorm", code: "1991302" };
  assert.deepEqual([
    site({ status: "too-few" }), site({ status: "declined" }), site({ status: "declined", why: "intended-use" }),
    site({ status: "indeterminate", undetermined: [{ path: "sex", why: "not-recorded" }, { path: "has[0].codes", why: "not-recorded", code: semaglutide }], upTo: null }),
  ], ["Too few", "Declined", "Declined: use not offered", "Indeterminate: sex, semaglutide not recorded"]);
});

test("prices, add-ons and breakdowns follow the query", () => {
  const block = { system: "SNOMED", code: "441652008" } as const;
  const both: Query = { version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma] }, { types: [block] }] };
  assert.deepEqual(offer(both, terms), {
    perPatientUsd: 345, unpriced: [], turnaroundDays: 35,
  });
  // Either type would do, and they cost different amounts.
  assert.equal(offer({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma, block] }] }, terms), undefined);
  assert.equal(offer(both), undefined);
  // Two tubes of plasma and three draws of it are five specimens, for each patient.
  const more: Query = { ...both, specimenGroups: [{ types: [plasma], tubes: 2 }, { types: [plasma], minDraws: 3 }] };
  assert.equal(offer(more, terms)!.perPatientUsd, 5 * 85);
  const forBlood = { ...addOns[0]!, analysis: "proteomics" as const, specimenTypes: [{ system: "SNOMED" as const, code: "119297000" }] };
  assert.deepEqual(fitting(both, [forBlood]).map((a) => a.specimens.map((x) => x.perPatient)), [[1]]);
  assert.deepEqual(fitting(more, [forBlood]).map((a) => a.specimens.map((x) => x.perPatient)), [[5]]);
  // How many tubes a total volume takes isn't known, so neither is the cost.
  const total: Query = { ...both, specimenGroups: [{ types: [plasma], minTotalVolumeMl: 5 }] };
  assert.equal(offer(total, terms), undefined);
  // A price for one of two groups is still worth showing.
  assert.deepEqual(offer({ ...both, specimenGroups: [{ types: [plasma], minTotalVolumeMl: 5 }, { types: [block] }] }, terms)!.perPatientUsd, 260);
  assert.deepEqual(fitting(total, [forBlood]).map((a) => a.specimens.map((x) => x.perPatient)), [[null]]);
  assert.deepEqual(fitting({ version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [plasma], analyses: ["proteomics"] }] }, [forBlood]), []);

  const answered = { ...sites[0]!, name: "North", breakdown: [{ value: "0-9", patients: null }, { value: "10-19", patients: 40 }, { value: "90+", patients: null }] } as SiteResult;
  assert.deepEqual(breakdownTable({ ...both, breakdown: "donor-age" }, [answered, sites[1]!]), {
    title: "Age", sites: ["North"], groups: [{ name: "10-19", patients: [40] }], hidden: 2,
  });
  assert.equal(breakdownTable(both, [answered]), undefined);
});

test("a request is saved with a reference and a cost worked out here, and nothing it can't support", async () => {
  const { app } = setup(undefined);
  await (await app.request("/api/search", { method: "POST", body: JSON.stringify({ query, history: [] }) })).text();
  const line = (change: object) => ({ queryId: id, query, sites: [{ siteId: "north", patients: 10 }], ...change });
  const save = (change: object = {}) => app.request("/api/requests", {
    method: "POST", body: JSON.stringify({ lines: [line({})], addOns: [{ siteId: "north", id: "wgs", specimen: "Plasma" }], ...change }),
  });
  const res = await save();
  assert.equal(res.status, 201);
  const saved = (await res.json()) as SpecimenRequest;
  // Two tubes from each of ten patients, each sequenced.
  assert.equal(saved.estimateUsd, 10 * 2 * (85 + 1850));
  assert.match(saved.reference, /^R-[2-9A-HJ-NP-Z]{8}$/);
  assert.deepEqual(await (await app.request(`/api/requests/${saved.reference}`)).json(), saved);
  assert.equal((await app.request("/api/requests/R-22222222")).status, 404);
  assert.equal((await save({ reference: "R-22222222" })).status, 400);
  // An edit keeps the reference, and a second group of patients adds to the cost.
  const edited = (await (await save({ reference: saved.reference, lines: [line({}), line({ sites: [{ siteId: "north", patients: 5 }] })], addOns: [] })).json()) as SpecimenRequest;
  assert.deepEqual([edited.reference, edited.estimateUsd], [saved.reference, 15 * 2 * 85]);
  assert.deepEqual(await (await app.request(`/api/requests/${saved.reference}`)).json(), edited);
  for (const change of [
    { lines: [line({ sites: [{ siteId: "south", patients: 1 }] })], addOns: [] }, { lines: [line({ sites: [{ siteId: "north", patients: 1780 }] })] },
    { lines: [line({ sites: [{ siteId: "north", patients: 1 }, { siteId: "north", patients: 1 }] })] }, { lines: [] }, { addOns: [{ siteId: null, id: "wgs", specimen: "Plasma" }] }, { email: "a@b.c" },
  ]) assert.equal((await save(change)).status, 400, JSON.stringify(change));
});

test("a wrong unit is caught before the hospitals see it", () => {
  const wrong = (value: { min: number; unit: string }, code: string) =>
    unknownCodes({ version: 5, intendedUse: ["academic-research"], has: [{ type: "measurement", codes: [{ system: "LOINC", code }], value }], specimenGroups: [{ types: [plasma] }] });
  assert.deepEqual(wrong({ min: 6.5, unit: "%" }, "4548-4"), []);
  assert.deepEqual(wrong({ min: 48, unit: "mmol/mol" }, "4548-4"), ["Hemoglobin A1c in blood is measured in %"]);
  assert.deepEqual(wrong({ min: 1, unit: "%" }, "16112-5"), ["Estrogen receptor in tissue has no numeric value"]);
});

test("a normal range needs a number, and a treatment has to be a listed drug", () => {
  const wrong = (event: object) =>
    unknownCodes({ version: 5, intendedUse: ["academic-research"], has: [event], specimenGroups: [{ types: [plasma] }] } as Parameters<typeof unknownCodes>[0]).length;
  const high = (code: string) => wrong({ type: "measurement", codes: [{ system: "LOINC", code }], result: "above-normal" });
  assert.deepEqual([high("4548-4"), high("16112-5")], [0, 1]);
  const g12c = (result: string) => wrong({ type: "measurement", codes: [{ system: "ClinVar", code: "12578" }], result });
  assert.deepEqual([g12c("positive"), g12c("negative")], [0, 1]);
  const progressed = (code: string) => wrong({ type: "observation", codes: [{ system: "SNOMED", code: "1371415000" }], onTreatment: [{ system: "RxNorm", code }] });
  assert.deepEqual([progressed("224905"), progressed("1")], [0, 1]);
});

type Said = { thought?: string } & ({ last: unknown } | { calls: [name: string, input: unknown][] });
/** A model that says what `next` returns, given what it was sent. */
function standIn(next: (prompt: string, tools: string[], mayCall: boolean) => Said | undefined): Model {
  let calls = 0;
  return new MockLanguageModelV4({
    doStream: async ({ prompt, tools, toolChoice }) => {
      const said = next(JSON.stringify(prompt.filter((m) => m.role !== "system")), (tools ?? []).map((t) => t.name), toolChoice?.type !== "none");
      if (!said) throw new Error("nothing left to say");
      const none = { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0, text: 0, reasoning: 0 };
      return { stream: simulateReadableStream({ chunks: [
        { type: "stream-start" as const, warnings: [] },
        ...(said.thought ? [{ type: "reasoning-start" as const, id: "r" }, ...said.thought.split(/(?= )/).map((delta) => ({ type: "reasoning-delta" as const, id: "r", delta })), { type: "reasoning-end" as const, id: "r" }] : []),
        ..."calls" in said
          ? said.calls.map(([toolName, input]) => ({ type: "tool-call" as const, toolCallId: `t${++calls}`, toolName, input: JSON.stringify(input) }))
          : [{ type: "text-start" as const, id: "x" }, { type: "text-delta" as const, id: "x", delta: JSON.stringify(said.last) }, { type: "text-end" as const, id: "x" }],
        { type: "finish" as const, finishReason: { unified: "calls" in said ? "tool-calls" as const : "stop" as const, raw: undefined }, usage: { inputTokens: none, outputTokens: none } },
      ] }) };
    },
  });
}

type Reply = { text: string } | { call: unknown };
/** A model that says these things in turn, and keeps what it was sent. */
function script(...replies: Reply[]): { model: Model; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    model: standIn((prompt) => {
      seen.push(prompt);
      const reply = replies.shift();
      return reply && ("text" in reply
        ? { last: { answer: reply.text, options: [], suggested: null, request: null, next: ["Only plasma"] } }
        : { calls: [["search_hospitals", "sql" in (reply.call as object) ? reply.call : { query: reply.call, label: "Plasma", assumed: ["Plasma"] }]] });
    }),
  };
}

type Event = { type: "thought"; text: string } | { type: "view"; output: unknown } | ({ type: "literature" } & Reading) | ({ type: "search" } & Asked["search"]) | ({ type: "sites"; number: number } & NonNullable<Asked["sites"]>) | ({ type: "answer" } & Answer) | { type: "error"; message: string };
const chunksOf = async (res: Response) => (await res.text()).split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)) as UIMessageChunk);
/** What the page learns, in order. */
function eventsOf(chunks: UIMessageChunk[]): Event[] {
  const names = new Map<string, string>(), thoughts = new Map<string, string>();
  return chunks.flatMap((c): Event[] => {
    switch (c.type) {
      case "reasoning-delta": thoughts.set(c.id, (thoughts.get(c.id) ?? "") + c.delta); return [];
      case "reasoning-end": return [{ type: "thought", text: thoughts.get(c.id) ?? "" }];
      case "tool-input-available": names.set(c.toolCallId, c.toolName); assert.equal(c.input, null); return [];
      case "tool-output-available": {
        // The final result of a tool repeats its last update.
        if (!c.preliminary && names.get(c.toolCallId) !== "show_page" && !c.toolCallId.startsWith("direct")) return [];
        if (names.get(c.toolCallId) === "show_page") return [{ type: "view", output: c.output }];
        if (names.get(c.toolCallId) === "find_literature") return [{ type: "literature", ...c.output as Reading }];
        const { search, sites } = c.output as Asked;
        return [sites ? { type: "sites", number: search.number, ...sites } : { type: "search", ...search }];
      }
      case "data-answer": return [{ type: "answer", ...c.data as Answer }];
      case "data-error": return [{ type: "error", message: c.data as string }];
      default: return [];
    }
  });
}

function setup(model: Model | undefined, limits = { perVisitorPerMinute: 100, perDay: 100 }, literature: Literature = { search: async () => [] }, readMs?: number) {
  let now = Date.UTC(2026, 0, 1);
  const clock = { now: () => new Date(now), sleep: async (ms: number) => void (now += ms) };
  const asked: Query[] = [];
  let looks = 0;
  const hub: HubClient = {
    ask: async (q) => { asked.push(q); looks = 0; return id; },
    addOns: async () => addOns,
    stock: async () => [{ siteId: "north", stock: northStock }],
    sites: async () => [{ siteId: "north", manifest: { terms } as SiteManifest }, { siteId: "south", manifest: {} as SiteManifest }],
    result: async () => summarize(id, looks++ === 0 ? [sites[0]!, { siteId: "south", name: "South", status: "retrying" }] : sites),
  };
  const config: SearchAppConfig = { hub, model, literature, clock, ...(readMs && { readMs }), limiter: memoryLimiter(clock, limits), requests: memoryRequests(), visitor: () => "v", assets: (request) => new Response(`file ${new URL(request.url).pathname}`) };
  const app = createSearchApp(config);
  const post = (question: string, history: unknown[] = [], more: object = {}) =>
    app.request("/api/search", { method: "POST", body: JSON.stringify({ question, history, ...more }) });
  const events = async (...args: Parameters<typeof post>) => eventsOf(await chunksOf(await post(...args)));
  return { app, post, events, asked, clock };
}

const northStock: Stock = {
  version: "0000000000000001", dataAsOf: "2026-12-01", uses: [["academic-research"]], specimenTypes: [ANY_SPECIMEN, plasma],
  mostPerPatient: [9, 5], cohorts: [{ event: null, patients: [[90, 60]], specimens: [[400, 120]] }, { event: query.has![0]!, patients: null, specimens: null }], breakdowns: [{ by: "sex", patients: [[60, 30, null]] }],
};

test("the catalog joins what hospitals published and asks them nothing", async () => {
  const { app, asked } = setup(undefined);
  const { biobanks, addOns: platform, names } = (await (await app.request("/api/catalog")).json()) as Catalog;
  assert.deepEqual(biobanks.map((b) => [b.siteId, b.terms.length, b.stock?.cohorts.length]), [["north", terms.length, 2], ["south", 0, undefined]]);
  assert.deepEqual(biobanks[0]!.stock!.breakdowns[0]!.groups, ["female", "male", "not recorded"]);
  assert.ok(platform.every((a) => !("siteId" in a)));
  assert.deepEqual([names[plasma.code], names["254837009"]], ["Plasma specimen", "Malignant neoplasm of breast"]);
  assert.deepEqual(asked, []);
  for (const path of ["/catalog", "/catalog/north", "/search"]) assert.equal(await (await app.request(path)).text(), "file /");
  assert.equal(await (await app.request("/assets/a.js")).text(), "file /assets/a.js");
});

test("a question becomes a query, then a cited answer, and a follow-up can use it", async () => {
  const { model, seen } = script({ call: query }, { text: "North has [[1.north.patients]]." }, { text: "Still [[1.north.patients]]." });
  const { events, asked } = setup(model);
  const first = await events("Breast cancer plasma around metastasis?");
  assert.deepEqual(asked, [query]);
  assert.deepEqual(first.map((e) => e.type), ["search", "sites", "sites", "answer"]);
  const [asking, waiting] = [first[0]!, first[1]!];
  assert.ok(asking.type === "search" && waiting.type === "sites");
  assert.deepEqual([asking.label, asking.assumed, asking.fields[0]!.path], ["Plasma", ["Plasma"], "intendedUse"]);
  assert.equal(asking.perPatient, 2);
  assert.deepEqual(asking.addOns.map((a) => a.id), ["wgs"]);
  const { offer: price, ...row } = waiting.rows[0]!;
  assert.equal(price!.perPatientUsd, 170);
  assert.deepEqual([row, waiting.rows[1]], [{ siteId: "north" }, { siteId: "south", reason: "Retrying" }]);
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

test("a long answer goes back once to be shortened, and is never cut", async () => {
  const long = `${"North has plasma that fits. ".repeat(20)}It is [[1.north.patients]].`;
  const textOf = async (...answers: string[]) => {
    const { model, seen } = script({ call: query }, ...answers.map((text) => ({ text })));
    const last = (await setup(model).events("q")).at(-1)!;
    assert.ok(last.type === "answer");
    return { words: last.html.replace(/<[^>]+>/g, "").trim().split(/\s+/).length, calls: seen.length, asked: seen.at(-1)! };
  };
  const shortened = await textOf(long, "North has [[1.north.patients]].");
  assert.deepEqual([shortened.words, shortened.calls], [3, 3]);
  assert.match(shortened.asked, /has 103 words/);
  // Still long, or shortened into something wrong: the reader gets a whole answer without another wait.
  for (const second of [long, "There are 1,770."]) assert.deepEqual([(await textOf(long, second)).words, (await textOf(long, second)).calls], [103, 3]);
});

test("a funnel adds the conditions of a query one at a time and counts the same specimens throughout", async () => {
  const [first] = query.specimenGroups, diagnosis = { type: "diagnosis" as const, codes: [breastCancer] };
  const strict = Query.parse({ ...query, sex: "female", has: [diagnosis], breakdown: "donor-age", specimenGroups: [{ types: first!.types, tubes: 2, maxHoursToProcessing: 4, minVolumeMl: 1 }] });
  const steps = funnel(strict);
  // Two tubes from each patient is what was asked for, not a condition to drop.
  assert.match(steps[0]!.label, /Specimen: .*Tubes: 2/);
  assert.deepEqual(steps.slice(1).map((s) => s.label.split(":")[0]), ["Sex", "Diagnosis", "Volume ≥ 1 mL", "Processing time ≤ 4 hours"]);
  steps.forEach((s, i) => assert.ok(i === 0 || within(s.query, steps[i - 1]!.query)));
  assert.deepEqual({ ...steps.at(-1)!.query, breakdown: "donor-age" }, strict);

  // Each step costs every hospital a count, so a long query adds its first conditions together.
  const long = funnel({ ...strict, lacks: [diagnosis], specimenGroups: [{ ...strict.specimenGroups[0]!, donorAge: { from: 65 }, tubes: 2 }] });
  assert.equal(long.length, 6);
  assert.match(long[1]!.label, /; /);
  assert.doesNotMatch(long.at(-1)!.label, /; /);
  // One of several alternatives is no condition of its own.
  const either = funnel({ ...query, has: undefined, hasAnyOf: [[diagnosis, { ...diagnosis, type: "observation" }, { ...diagnosis, type: "procedure" }]], specimenGroups: [{ types: first!.types }] });
  assert.ok(either.every((s) => (s.query.hasAnyOf?.[0]?.length ?? 3) === 3));

  const { asked, app } = setup(undefined);
  const events = eventsOf(await chunksOf(await app.request("/api/search", { method: "POST", body: JSON.stringify({ query: strict, history: [], funnel: true }) })));
  assert.deepEqual(asked, steps.map((s) => s.query));
  const last = events.at(-1)!;
  assert.ok(last.type === "answer" && last.turn.searches.length === steps.length);
});

test("a query runs as it is without the model, and can be asked about afterwards", async () => {
  const { asked, app } = setup(undefined);
  const run = async (body: unknown) => app.request("/api/search", { method: "POST", body: JSON.stringify(body) });
  const seen = eventsOf(await chunksOf(await run({ query, history: [] })));
  assert.deepEqual(asked, [query]);
  assert.deepEqual(seen.map((e) => e.type), ["search", "sites", "sites", "answer"]);
  const last = seen.at(-1)!;
  assert.ok(last.type === "answer" && last.html === "");
  const { model } = script({ text: "About [[1.north.patients]]." });
  assert.equal((await setup(model).events("How many?", [last.turn])).at(-1)!.type, "answer");
  assert.equal((await run({ query: { version: 2 }, history: [] })).status, 400);
});

test("one question gets at most six searches", async () => {
  const { model } = script(...Array.from({ length: 7 }, () => ({ call: query })), { text: "Done." });
  const { events, asked } = setup(model);
  await events("q");
  assert.equal(asked.length, 6);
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
  for (const [path, file] of [["/", "/"], ["/search", "/"], ["/assets/a.js", "/assets/a.js"]] as const) {
    const res = await off.app.request(path);
    assert.equal(await res.text(), `file ${file}`);
    assert.match(res.headers.get("content-security-policy")!, /script-src 'self'/);
  }
  const old = { question: "q", answer: "a", searches: [{ id, query: { version: 1 } }], findings: [], view: null, request: null };
  assert.match(await (await off.post("q", [old])).text(), /reload the page/);

  t.mock.method(console, "error", () => {});
  const broken = await setup(standIn(() => { throw new Error("key sk-123 rejected"); })).events("q");
  assert.deepEqual(broken, [{ type: "error", message: "The search did not finish. Please try again." }]);
});

const paper: Paper = {
  pmid: "30165204", title: "Effects of Collection and Processing", authors: "van der Berg AB, Sidstedt M.", journal: "J Mol Diagn", year: "2018",
  abstract: "Plasma was stable for 6 hours \u2013 but not for 24 hours \u2013 in EDTA tubes. Yields then rose.",
};
/** A model for the main conversation and one for the literature, told apart by their tools. Each says these things in turn. */
function pair(main: unknown[], reading: unknown[]): { model: Model; seen: { main: string[]; reading: string[] } } {
  const seen = { main: [] as string[], reading: [] as string[] };
  return {
    seen,
    model: standIn((prompt, tools) => {
      const reader = tools.includes("search_literature");
      seen[reader ? "reading" : "main"].push(prompt);
      const reply = (reader ? reading : main).shift();
      return reply === undefined ? undefined : Array.isArray(reply) ? { calls: reply as [string, unknown][] } : { last: reply };
    }),
  };
}
const good = { claim: "Plasma stays stable for 6 hours in EDTA tubes.", pmid: paper.pmid, quote: "plasma was stable for 6 hours - but not for 24 hours - in EDTA tubes" };
const choice = { topic: "Handling", choice: "Plasma within 6 hours", why: "Cells break down in the tube.", papers: [1], checkedBy: null };
const call = (label: string) => ["search_hospitals", { query, label, assumed: [] }];
const closing = { answer: "About [[1.north.patients]] fit ([[paper.1]]).", options: [{ search: 1, tradeoff: "Stricter" }, { search: 2, tradeoff: "More patients" }], suggested: 1, request: null, next: [] };

const page = { pieces: [
  { id: "page", type: "Stack", props: {}, children: ["cost", "design", "more"] },
  { id: "cost", type: "Funnel", props: { searches: [1, 2] }, children: [] },
  { id: "design", type: "Design", props: { choices: [choice] } },
  { id: "more", type: "Button", props: { press: { name: "change", search: 1, path: "specimenGroups[0].timing", value: null } }, children: [] },
] };

test("a number counts only as an amount the researcher named", () => {
  for (const [said, count] of [["Is 0.5 mL enough?", 5], ["People over 50", 50], ["I need 1500 patients", 150], ["within 30 days", 30], ["65+ patients", 65], ["people aged 40 to 60", 60], ["over the age of 65", 65], ["type 2 diabetes patients", 2], ["at least 2 draws", 2], ["since 2020", 2020], ["need 5 mL", 5], ["stage 3 patients", 3], ["BMI over 30 patients", 30], ["HbA1c above 7 patients", 7], ["40 to 60 year old patients", 60], ["3 visits per patient", 3], ["within 2 hours", 2], ["We have $30,000", 30000], ["between 40 and 60 years", 40], ["people between 40 and 60", 60], ["covid-19 plasma", 19], ["at 2 hospitals", 2], ["collected in 2021", 2021], ["only 65 and older", 65], ["2 tubes from each patient", 2]] as const) assert.equal(saidAmount(said, count), false, said);
  for (const [said, count] of [["300 serum samples from people over 60", 300], ["We need over 200 patients", 200], ["Get me 40 pairs", 40], ["two hundred patients", 200], ["1.5k patients", 1500], ["n=80", 80], ["cheapest for 100 FFPE blocks", 100], ["we need 500", 500], ["Let's do 80 with kidney disease and 80 without", 80], ["Make it 60 and 60.", 60], ["I could take 45", 45], ["take 200, whichever is cheapest", 200], ["split 40 between two hospitals", 40], ["matched plasma, 40 split between two hospitals", 40], ["make it 200 instead", 200], ["What about 50?", 50], ["40 cases and 80 controls", 80], ["up to 60 patients", 60], ["200 lupus patients", 200], ["CSF and plasma, 200 of each", 200], ["200-300 patients", 200], ["people over 65, 50 of them", 50], ["100 newly diagnosed lung cancer patients", 100]] as const) assert.equal(saidAmount(said, count), true, said);
});

const supply = [
  { siteId: "dear", name: "Dear", patients: 300, offer: { perPatientUsd: 170, unpriced: [], turnaroundDays: 21 } },
  { siteId: "cheap", name: "Cheap", patients: 60, offer: { perPatientUsd: 90, unpriced: [], turnaroundDays: 30 } },
  { siteId: "partly", name: "Partly", patients: 500, offer: { perPatientUsd: 50, unpriced: ["Colon tissue"], turnaroundDays: 10 } },
];

test("a request is divided over the hospitals as the researcher asked, never more than one has", () => {
  const want = (patients: number | "all" | null, hospitals: string[] = [], evenly = false) => allocate(supply, { patients, hospitals, evenly });
  // The cheapest first. A price with a part missing can't be compared, so that hospital comes last.
  assert.deepEqual(want(100), { dear: 40, cheap: 60, partly: 0 });
  assert.deepEqual(want(null), want(100));
  assert.deepEqual(want(400), { dear: 300, cheap: 60, partly: 40 });
  assert.deepEqual(want("all"), { dear: 300, cheap: 60, partly: 500 });
  assert.deepEqual(want(100, ["dear"]), { dear: 100, cheap: 0, partly: 0 });
  assert.deepEqual(want(41, ["dear", "cheap"], true), { dear: 20, cheap: 21, partly: 0 });
  // The other one makes up for what a small hospital lacks.
  assert.deepEqual(want(200, ["cheap", "dear"], true), { dear: 140, cheap: 60, partly: 0 });
});

test("an add-on can be ordered for one kind of specimen, and is charged for that one alone", () => {
  const tissue = { system: "SNOMED", code: "441652008" } as const;
  const exome = { ...addOns[0]!, id: "wes", priceUsd: 390, siteId: null, specimenTypes: undefined } as OfferedAddOn;
  const both: Query = { version: 5, intendedUse: ["genetic-research", "academic-research"], specimenGroups: [{ types: [tissue] }, { types: [plasma] }] };
  const line = { sites: [{ siteId: "dear", name: "Dear", patients: 50, offer: supply[0]!.offer }], addOns: fitting(both, [exome]) };
  const [tumor, blood] = choices([line]);
  assert.ok(tumor!.several);
  // Tumor and healthy tissue can share a type.
  const paired = fitting({ ...both, specimenGroups: [{ types: [tissue], tissueStatuses: ["tumor"] }, { types: [tissue], tissueStatuses: ["normal-adjacent"] }] }, [exome]);
  assert.deepEqual(paired[0]!.specimens.map((s) => [s.name, s.perPatient]), [["Tumor tissue", 1], ["Normal adjacent tissue", 1]]);
  assert.deepEqual(bill([line], [tumor!.pick]).addOns.map((c) => c.usd), [19_500]);
  assert.deepEqual(bill([line], [tumor!.pick, blood!.pick]).addOns.map((c) => c.usd), [19_500, 19_500]);
  assert.equal(affordable(30_000, 1_000, (n) => n * 45), 666);
});

test("a missing price leaves the rest of the cost standing", () => {
  const line = (patients: Record<string, number>) => ({ sites: supply.map((s) => ({ ...s, patients: patients[s.siteId] ?? 0 })), addOns: [] });
  const priced = bill([line({ dear: 10, cheap: 5 })], []);
  assert.deepEqual([priced.usd, costText(priced)], [2150, "$2,150"]);
  const partly = bill([line({ dear: 10 }), line({ partly: 4 })], []);
  assert.deepEqual([partly.usd, partly.lines.map((l) => l.length), costText(partly)], [1900, [1, 1], "$1,900 without colon tissue, which has no listed price"]);
});

test("the assistant fills in the request card with numbers the researcher named, and code works out its cost", async () => {
  const line = (change: object) => ({ search: 1, take: "count", count: 40, of: "patients", hospitals: [], evenly: false, ...change });
  const order = (lines: object[], change: object = {}) => ({ lines, addOns: null, budget: null, ...change });
  const say = (answer: string, request: object | null = null) => ({ answer, options: [], suggested: null, request, next: [] });
  const ask = async (question: string, ...said: object[]) => {
    const { model, seen } = pair([[call("Plasma")], ...said], []);
    const last = (await setup(model).events(question)).at(-1)!;
    assert.ok(last.type === "answer", JSON.stringify(last));
    return { last, seen: seen.main };
  };
  const good = await ask("Plasma from 40 patients", say("That costs [[request.cost]].", order([line({ hospitals: ["north"] })])));
  assert.deepEqual(good.last.request, { lines: [{ search: 1, want: { patients: 40, hospitals: ["north"], evenly: false } }], addOns: null });
  assert.match(good.last.html, /\$6,800/);
  assert.deepEqual(good.last.turn.request, order([line({ hospitals: ["north"] })]));
  // Two tubes come from each patient.
  assert.equal((await ask("I need 40 tubes", say("Fine.", order([line({ of: "specimens" })])))).last.request!.lines[0]!.want.patients, 20);

  for (const [bad, why] of [[line({ count: 50 }), /never named 50/], [line({ hospitals: ["south"] }), /south gave no count/], [line({ search: 2 }), /Search 2 has no counts/]] as const) {
    assert.match((await ask("Plasma from 40 patients", say("Fine.", order([bad])), say("Fine."))).seen.at(-1)!, why);
  }
  // Every patient there is can be a very large order, so it takes words that ask for it.
  const all = line({ take: "all", count: null });
  assert.equal((await ask("Which plasma would help?", say("Fine.", order([all])))).last.request!.lines[0]!.want.patients, null);
  assert.equal((await ask("Plasma from as many patients as you can get", say("Fine.", order([all])))).last.request!.lines[0]!.want.patients, "all");
  // One total over two groups is divided between them.
  const { model: two } = pair([[call("Cases"), call("Controls")], say("Fine.", order([line({ take: "share", count: 41 }), line({ take: "share", count: 41, search: 2 })]))], []);
  const shared = (await setup(two).events("41 patients, half with it")).at(-1)!;
  assert.deepEqual(shared.type === "answer" && shared.request!.lines.map((l) => l.want.patients), [21, 20]);
  assert.equal((await ask("Which plasma would help?", say("Fine.", order([line({ count: 144 })])))).last.request!.lines[0]!.want.patients, null);
  // The numbers on the card may be typed, also in words.
  assert.equal((await ask("Plasma from 40 patients", say("Forty patients give 40 tubes.", order([line({})])))).seen.length, 2);
  // A budget pays for the specimens and the add-ons together, and code works out for how many patients.
  const wgs = { seller: "north", id: "wgs", specimens: [plasma.code] };
  const plain = (await ask("We have $30,000", say("It pays for [[request.patients]] patients.", order([line({ count: null })], { budget: 30_000 })))).last;
  assert.match(plain.html, /pays for 176 patients/);
  const sequenced = (await ask("We have $30k", say("[[request.patients]] patients, [[request.addons]] of [[request.cost]].", order([line({ count: null })], { budget: 30_000, addOns: [wgs] })))).last;
  assert.match(sequenced.html, /7 patients, \$25,900 of \$27,090/);
  assert.deepEqual(sequenced.request!.addOns, [{ siteId: "north", id: "wgs", specimen: "Plasma" }]);
  for (const [bad, why] of [[{ budget: 5_000 }, /never named \$5000/], [{ addOns: [{ ...wgs, seller: "platform" }] }, /doesn't fit/], [{ addOns: [{ ...wgs, specimens: ["1"] }] }, /doesn't fit those specimens/]] as const) {
    assert.match((await ask("We have $30,000", say("Fine.", order([line({ count: null })], bad)), say("Fine."))).seen.at(-1)!, why);
  }
  // What the researcher did on the card counts, and its cost is there to cite without a new request.
  const ticked = { siteId: "north", id: "wgs", specimen: "Plasma" }, held = { lines: [{ search: 1, sites: { north: 7 } }], addOns: [ticked], saved: false };
  const first = (await ask("Plasma from 40 patients", say("Fine."))).last.turn;
  const onCard = async (question: string, ...said: object[]) => {
    const { model, seen } = pair(said, []);
    const last = eventsOf(await chunksOf(await setup(model).post(question, [first], { card: held }))).at(-1)!;
    assert.ok(last.type === "answer", JSON.stringify(last));
    return { last, seen: seen.main };
  };
  const total = await onCard("What am I paying in total?", say("You pay [[request.cost]] for [[request.patients]] patients."));
  assert.match(total.last.html, /\$27,090 for 7 patients/);
  assert.equal(total.last.request, null);
  assert.match(total.seen[0]!, /<card>/);
  const kept = await onCard("Keep it like that", say("[[request.cost]].", order([line({ take: "card", count: null })])));
  assert.match(kept.last.html, /\$27,090/);
  assert.deepEqual(kept.last.request!.lines[0]!.want.sites, { north: 7 });
  // A cost needs a request to stand on.
  assert.equal((await ask("Plasma from 40 patients", say("That costs [[request.cost]]."), say("Fine."))).seen.length, 3);
});

test("the request card outlives a question without a search, and a pick replaces only what it is an alternative to", () => {
  const found = (number: number, q: Query, change?: string) => ({ search: { number, query: q }, sites: { rows: [], result: { complete: true, total: { sitesCounted: 1 } } }, ...(change && { change }) });
  const entry = (key: string, asked: object[], answer: object = {}) => ({ key, asked, funnel: new Map(), direct: false, answer: { options: [], suggested: null, request: null, ...answer } }) as unknown as Entry;
  const want = { patients: 40, hospitals: [], evenly: false }, controls: Query = { ...query, sex: "male" }, looser: Query = { ...query, specimenGroups: [query.specimenGroups[0]!] };
  const first = entry("a", [found(1, query), found(2, controls)], { request: { lines: [{ search: 1, want }, { search: 2, want }], addOns: null } });
  const numbers = (...args: Parameters<typeof linesOf>) => linesOf(...args).map((l) => [l.asked.search.number, l.want.patients]);
  assert.deepEqual(numbers([first, entry("b", [])], []), [[1, 40], [2, 40]]);
  assert.deepEqual(numbers([first], [{ of: "a", at: 1, search: 1, remove: true }]), [[2, 40]]);
  // "Would blood do for less?" brings a search of its own, but not a new order.
  assert.deepEqual(numbers([first, entry("b", [found(3, looser)])], []), [[1, 40], [2, 40]]);
  const options = entry("a", [found(1, query), found(2, { ...query, sex: "female" }), found(3, controls)], { suggested: 1, options: [{ search: 1 }, { search: 2 }] });
  assert.deepEqual(numbers([options], []), [[1, null]]);
  assert.deepEqual(numbers([options], [{ of: "a", at: 1, search: 2 }]), [[2, null]]);
  // A changed query takes the place, and the number, of the one it came from.
  assert.deepEqual(numbers([{ ...first, asked: [...first.asked, found(3, looser, "Looser") as never] }], [{ of: "a", at: 1, search: "newest" }]), [[3, 40], [2, 40]]);
});

test("a page is refused unless every piece stands on something real", () => {
  const known = { queries: [query], findings: 1, text: () => [] };
  const wrong = (...pieces: [type: string, props: object, children?: string[]][]) =>
    viewProblems(View.parse({ pieces: pieces.map(([type, props, children = []], i) => ({ id: `p${i}`, type, props, children })) }), known);
  assert.deepEqual(wrong(["Stack", {}, ["p1"]], ["Hospitals", { search: 1 }]), []);
  assert.match(wrong(["Hospitals", { search: 2 }])[0]!, /no search 2/);
  assert.match(wrong(["Breakdown", { search: 1 }])[0]!, /no breakdown/);
  assert.match(wrong(["Papers", { findings: [2] }])[0]!, /no finding 2/);
  assert.match(wrong(["TryLimit", { search: 1, path: "specimenGroups[0].maxHoursToProcessing", values: [4, 5] }]).join(), /can't be 5/);
  assert.match(wrong(["Button", { press: { name: "change", search: 1, path: "specimenGroups", value: null } }])[0]!, /can't be left out/);
  assert.match(wrong(["Hospitals", { search: 1 }, ["p1"]], ["Hospitals", { search: 1 }])[0]!, /can't hold/);
  assert.match(wrong(["Stack", {}, ["p1"]], ["Stack", {}, ["p1"]])[0]!, /./);
  assert.match(wrong(["Stack", {}, ["gone"]])[0]!, /gone/);
  assert.match(wrong(["Stack", {}], ["Hospitals", { search: 1 }])[0]!, /Nothing holds p1/);
  // Each step of a funnel keeps the limits before it.
  const limit = (maxHoursToProcessing: 4 | 24) => ({ ...query, specimenGroups: [{ ...query.specimenGroups[0]!, maxHoursToProcessing }, query.specimenGroups[1]!] });
  known.queries = [query, limit(24), limit(4)];
  assert.deepEqual(wrong(["Funnel", { searches: [1, 2, 3] }]), []);
  assert.match(wrong(["Funnel", { searches: [1, 3, 2] }])[0]!, /Search 2 doesn't keep every limit of search 3/);
  // A step that asks for more tubes would show more specimens from fewer patients.
  known.queries = [query, { ...query, specimenGroups: [query.specimenGroups[0]!] }, { ...query, specimenGroups: [query.specimenGroups[0]!, query.specimenGroups[0]!] }];
  assert.match(wrong(["Funnel", { searches: [2, 3] }])[0]!, /another number of specimens/);
  assert.equal(wrong(["Funnel", { searches: [3, 2] }]).length, 1);
  known.queries = [query, limit(24), limit(4)];
  const choice = { topic: "Handling", choice: "Fast", why: "It matters.", papers: [] };
  assert.deepEqual(wrong(["Design", { choices: [{ ...choice, checkedBy: { search: 2, path: "specimenGroups[0].maxHoursToProcessing" } }] }]), []);
  assert.match(wrong(["Design", { choices: [{ ...choice, checkedBy: { search: 1, path: "specimenGroups[0].maxHoursToProcessing" } }] }])[0]!, /doesn't check "Fast"/);
  // An expression in place of a value never gets this far.
  assert.equal(View.safeParse({ pieces: [{ id: "a", type: "Hospitals", props: { search: { $state: "/x" } }, children: [] }] }).success, false);
});

test("a goal brings findings, a design and compared searches, each shown as soon as it is known", async () => {
  const { model, seen } = pair(
    [[["find_literature", {}]], [["show_page", page], call("Strict"), call("Relaxed")], closing, { ...closing, answer: "Still ([[paper.1]]).", options: [] }],
    [[["search_literature", { terms: "plasma EDTA delay" }], ["search_literature", { terms: "ctDNA timing" }]], { findings: [good], unsettled: "Longer delays." }],
  );
  const searched: string[] = [];
  const { events, asked } = setup(model, undefined, { search: async (terms) => { searched.push(terms); return [paper]; } });
  const seenByPage = await events("I'm developing a plasma test");
  const order = seenByPage.map((e) => (e.type === "literature" ? e.state : e.type));
  assert.deepEqual(order.filter((type) => type !== "view"), ["searching", "done", "search", "search", "sites", "sites", "sites", "answer"]);
  assert.equal(order.length, 9);
  assert.deepEqual(searched, ["plasma EDTA delay", "ctDNA timing"]);
  assert.equal(asked.length, 2);
  const done = seenByPage[1]!, answer = seenByPage.at(-1)!;
  assert.ok(done.type === "literature" && done.state === "done" && answer.type === "answer");
  assert.deepEqual([done.papers, done.unsettled, done.findings[0]!.name, done.findings[0]!.url], [1, "Longer delays.", "van der Berg 2018", "https://pubmed.ncbi.nlm.nih.gov/30165204/"]);
  assert.match(answer.html, /<a class="paper" href="https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/30165204\/" target="_blank" rel="noopener">van der Berg 2018<\/a>/);
  assert.deepEqual([answer.options.map((o) => o.label), answer.suggested], [["Strict", "Relaxed"], 1]);

  // A later question can cite the paper, and the reader never sees a hospital or a count.
  const later = (await events("And now?", [answer.turn])).at(-1)!;
  assert.ok(later.type === "answer");
  assert.match(later.html, /van der Berg 2018/);
  assert.match(seen.main.at(-1)!, /<findings>.*<page>.*<result>/);
});

test("a slow literature step ends by itself, and the answer goes on without papers", async (t) => {
  t.mock.method(console, "error", () => {});
  const { model } = pair([[["find_literature", {}]], { ...closing, answer: "Fine.", options: [] }], [[["search_literature", { terms: "plasma" }]]]);
  const stuck: Literature = { search: (_, signal) => new Promise((_, no) => signal!.addEventListener("abort", () => no(signal!.reason))) };
  const seen = await setup(model, undefined, stuck, 50).events("goal");
  assert.deepEqual(seen.map((e) => (e.type === "literature" ? e.state : e.type)), ["searching", "failed", "answer"]);
});

test("the literature step is given the researcher's words and nothing a hospital sent", async () => {
  const { model, seen } = pair(
    [[call("First")], { ...closing, answer: "About [[1.north.patients]].", options: [] }, [["find_literature", { note: "1770 patients at North" }]], { ...closing, answer: "Fine.", options: [] }],
    [{ findings: [], unsettled: "" }],
  );
  const { events } = setup(model);
  const first = (await events("Plasma please")).at(-1)!;
  assert.ok(first.type === "answer");
  await events("Which tube should I use?", [first.turn]);
  assert.deepEqual((JSON.parse(seen.reading[0]!) as { role: string; content: unknown }[]).map(({ role, content }) => ({ role, content })), [{ role: "user", content: [{ type: "text", text: "Plasma please\n\nWhich tube should I use?" }] }]);
});

test("a finding whose quote or number isn't in the abstract is sent back once, then dropped", async () => {
  const invented = { ...good, quote: "plasma was stable for 48 hours in EDTA tubes" }, stretched = { ...good, claim: "Plasma keeps for 7 hours." }, unknown = { ...good, pmid: "1" };
  const { model, seen } = pair(
    [[["find_literature", {}]], { ...closing, answer: "Fine.", options: [] }],
    [[["search_literature", { terms: "plasma" }]], { findings: [invented, stretched, unknown, good], unsettled: "" }, { findings: [invented, good], unsettled: "" }],
  );
  const done = (await setup(model, undefined, { search: async () => [paper] }).events("goal"))[1]!;
  assert.ok(done.type === "literature" && done.state === "done");
  assert.deepEqual(done.findings.map((f) => f.claim), [good.claim]);
  for (const fault of [/not in its abstract/, /has 7, which its quote does not/, /PMID 1 was not in the results/]) assert.match(seen.reading.at(-1)!, fault);
});

test("a model that keeps searching still has to answer", async () => {
  const page = ["show_page", { pieces: [{ id: "root", type: "Hospitals", props: { search: 1 }, children: [] }] }] as [string, unknown];
  const last = { answer: "Fine.", options: [], suggested: null, request: null, next: [] }, search = call("Plasma") as [string, unknown];
  // With a page, two rounds are enough. Without one, it may go on until the last turn.
  for (const [calls, asked] of [[[search, page], 2], [[search], 6]] as const) {
    const all = await setup(standIn((_, __, mayCall) => (mayCall ? { calls: [...calls] } : { last }))).events("Plasma please");
    assert.equal(all.at(-1)!.type, "answer");
    assert.equal((all.at(-1) as { turn: { searches: unknown[] } }).turn.searches.length, asked);
  }
});

test("literature can be turned off, and a search that fails doesn't stop the answer", async (t) => {
  const off = pair([[["find_literature", {}]], { ...closing, answer: "Fine.", options: [] }], []);
  const { events, app } = setup(off.model);
  assert.deepEqual((await events("goal", [], { literature: false })).map((e) => e.type), ["answer"]);
  assert.equal((await app.request("/api/search", { method: "POST", body: JSON.stringify({ query, history: [], literature: true }) })).status, 400);

  t.mock.method(console, "error", () => {});
  const down = pair([[["find_literature", {}]], { ...closing, answer: "Fine.", options: [] }], [[["search_literature", { terms: "plasma" }]], { findings: [], unsettled: "" }]);
  const seen = await setup(down.model, undefined, { search: async () => { throw new Error("503"); } }).events("goal");
  assert.deepEqual(seen.map((e) => (e.type === "literature" ? e.state : e.type)), ["searching", "failed", "answer"]);
});

test("a page can't cite a missing finding or type a number nobody gave", async () => {
  const { model, seen } = pair([[["show_page", { pieces: [{ id: "a", type: "Design", props: { choices: [{ ...choice, choice: "Plasma within 6 hours" }] }, children: [] }] }]], { ...closing, answer: "Fine.", options: [] }], []);
  assert.deepEqual((await setup(model).events("goal")).map((e) => e.type), ["answer"]);
  assert.match(seen.main.at(-1)!, /typed out: 6\b.*There is no finding 1/);
});

test("a next question can name a collection year or an age, but no other number", async () => {
  const { model } = pair([[call("First")], { ...closing, options: [], answer: "Fine.", next: ["Only since 2015", "All 1770 patients", "Only over 65"] }], []);
  const last = (await setup(model).events("Plasma please")).at(-1)!;
  assert.deepEqual(last.type === "answer" && last.next, ["Only since 2015", "Only over 65"]);
});

test("papers come from PubMed, or from Europe PMC if PubMed is busy", async () => {
  const urls: URL[] = [];
  const article = (pmid: string) => `<PubmedArticle><MedlineCitation><PMID Version="1">${pmid}</PMID><Article><Journal><JournalIssue><PubDate><Year>2021</Year></PubDate></JournalIssue><ISOAbbreviation>Clin Proteomics</ISOAbbreviation></Journal>
    <ArticleTitle>Time &amp; <i>plasma</i>.</ArticleTitle><Abstract><AbstractText Label="RESULTS" NlmCategory="RESULTS">Up to 10<sup>5</sup> cells,&#xa0;p&lt;0.05.</AbstractText><AbstractText>Good.</AbstractText></Abstract>
    <AuthorList><Author ValidYN="Y"><LastName>Halvey</LastName><Initials>P</Initials></Author><Author><CollectiveName>Biobank Group</CollectiveName></Author></AuthorList></Article></MedlineCitation>
    <PubmedData><ReferenceList><ArticleId IdType="pubmed">9</ArticleId></ReferenceList></PubmedData></PubmedArticle>`;
  const service = (status: number) => pubmed(async (address) => {
    const url = new URL(address);
    urls.push(url);
    if (url.hostname.startsWith("www.ebi")) return Response.json({ resultList: { result: [{ pmid: "3", title: "Cells.", authorString: "Halvey P.", pubYear: "2021", abstractText: "<h4>Results</h4>Fine." }] } });
    if (status !== 200) return new Response("", { status });
    return url.pathname.endsWith("esearch.fcgi") ? Response.json({ esearchresult: { idlist: ["2", "1"] } }) : new Response(`<PubmedArticleSet>${article("1")}${article("2")}</PubmedArticleSet>`);
  });
  const { signal } = new AbortController();
  const found = await service(200).search('plasma "delay" (EDTA)', signal);
  assert.deepEqual(found.map((p) => p.pmid), ["2", "1"]);
  assert.deepEqual(found[0], { pmid: "2", title: "Time & plasma", authors: "Halvey P, Biobank Group", journal: "Clin Proteomics", year: "2021", abstract: "RESULTS: Up to 10^5 cells, p<0.05. Good." });
  assert.match(urls[0]!.searchParams.get("term")!, /^plasma\s+delay\s+EDTA\s+AND hasabstract/);
  assert.deepEqual((await service(429).search("plasma", signal)).map((p) => [p.pmid, p.abstract]), [["3", "Results: Fine."]]);
  assert.match(urls.at(-1)!.searchParams.get("query")!, /^TITLE_ABS:\(plasma\)/);
});

test("Claude is asked as its API allows, and its thoughts come through", async (t) => {
  const bodies: Record<string, unknown>[] = [];
  let broke = false;
  const server = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await req.toArray()).toString()) as Record<string, unknown>;
    // One reply breaks off outside its schema, so the same request comes again.
    const broken = bodies.length === 2 && !broke;
    if (broken) broke = true; else bodies.push(body);
    // The first call wants papers, which starts the second conversation with a format of its own.
    const first = bodies.length === 1, last = broken ? '{"answer": "Half' : JSON.stringify(bodies.length === 2 ? { findings: [], unsettled: "" } : { answer: "Fine.", options: [], suggested: null, request: null, next: [] });
    const blocks = first
      ? [[{ type: "thinking", thinking: "", signature: "" }, { type: "thinking_delta", thinking: "Papers first." }, { type: "signature_delta", signature: "sig" }], [{ type: "tool_use", id: "t1", name: "find_literature", input: {} }, { type: "input_json_delta", partial_json: "{}" }]]
      : [[{ type: "text", text: "" }, { type: "text_delta", text: last }]];
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      ...blocks.flatMap(([content_block, ...deltas], index) => [{ type: "content_block_start", index, content_block }, ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })), { type: "content_block_stop", index }]),
      { type: "message_delta", delta: { stop_reason: broken ? "schema_enforcement_failed" : first ? "tool_use" : "end_turn" }, usage: { output_tokens: 1 } }, { type: "message_stop" },
    ];
    res.setHeader("content-type", "text/event-stream");
    res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
  });
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { events } = setup(claude({ apiKey: "test", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }));
  assert.deepEqual((await events("q")).map((e) => (e.type === "thought" ? e.text : e.type)), ["Papers first.", "literature", "answer"]);
  assert.equal(new Set(bodies.map((b) => JSON.stringify(b.output_config))).size, 2);
  for (const body of bodies) {
    assert.doesNotMatch(JSON.stringify(body.output_config), /"(exclusiveMinimum|exclusiveMaximum|minimum|maximum|minLength|maxLength|maxItems|pattern)":/);
    assert.deepEqual([body.model, body.thinking, body.fallbacks, body.cache_control], ["claude-opus-5-5", { type: "adaptive", display: "summarized" }, "default", { type: "ephemeral" }]);
    assert.deepEqual((body.system as { cache_control?: unknown }[]).at(-1)!.cache_control, { type: "ephemeral", ttl: "1h" });
    // A thread would keep the conversation at the provider, and a forced tool is refused.
    assert.equal(body.thread, undefined);
    assert.doesNotMatch(JSON.stringify(body.tool_choice ?? {}), /any|"tool"/);
  }
  assert.ok(broke);
  // Its thinking goes back unchanged, or the API refuses the next call.
  assert.match(JSON.stringify(bodies[2]!.messages), /"thinking":"Papers first\.","signature":"sig"/);
});

test("a thought is shown without the figures it names", async () => {
  const thought = "North holds 1,770 of them. That is about nine hundred per year. South has too few. The two groups differ. See [[1.north.patients]]. I will call show_page again. Try maxHoursToProcessing. ctDNA is scarce.";
  const model = standIn((prompt) => (prompt.includes("tool-result") ? { thought, last: { answer: "Fine.", options: [], suggested: null, request: null, next: [] } } : { thought: "Plasma first.\n\nThen tissue", calls: [["search_hospitals", { query, label: "Plasma", assumed: [] }]] }));
  const thoughts = (await setup(model).events("Plasma please")).flatMap((e) => (e.type === "thought" ? [e.text] : []));
  assert.deepEqual(thoughts, ["Plasma first.\n\nThen tissue", "South has too few. The two groups differ. ctDNA is scarce."]);
});

test("searches that need different numbers of tubes are compared in patients", () => {
  assert.deepEqual([[1, 1], [2, 2], [1, 2], [1, null]].map(needsPeople), [false, false, true, true]);
});
