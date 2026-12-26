import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize, type OfferedAddOn, type Query, type SiteResult } from "@fbs/contracts";
import type { SearchEvent } from "../src/agent.ts";
import { problems, render, type Search } from "../src/answer.ts";
import { createSearchApp, type SearchAppConfig } from "../src/app.ts";
import type { HubClient } from "../src/hub-client.ts";
import { memoryLimiter } from "../src/limiter.ts";
import type { Model, ModelRequest } from "../src/model.ts";
import { describe, unknownCodes } from "../src/vocabulary.ts";

const plasma = { system: "SNOMED", code: "119361006" } as const;
const query: Query = {
  version: 2, has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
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
    "[[1.total.patients]] at [[1.north.name]]: [[1.north.patients]]. <img src=x onerror=alert(1)> [click](javascript:alert(1))\n\n| Hospital | Patients | Available |\n|---|---:|---:|\n| [[1.south.name]] | [[1.south.patients]] | [[1.north.available]] |",
    [done], "r1");
  assert.match(html, /<p><a class="cite" href="#r1-1">Up to 1,770<sup>1<\/sup>/);
  assert.match(html, /href="#r1-2">1,770<sup>2<\/sup>/);
  assert.match(html, /href="#r1-3">too few to show<sup>3<\/sup>/);
  assert.match(html, /<li id="r1-2">North &#60;b&#62;General&#60;\/b&#62;: 1,770 patients, 9,000 specimens, available now: too few to show\. Data from 1 Dec 2026\.<\/li>/);
  assert.match(html, /<p>Search 1: Patients: diagnosed with Malignant neoplasm of breast\. Specimens: Plasma specimen, collected before first measured Distant metastasis present; and/);
  assert.match(render("There are up to [[1.total.patients]].", [done], "r1"), /are <a[^>]*>up to 1,770/);
  assert.match(render("Now: [[1.total.available]]", [done], "r1"), /at least 0<sup>/);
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
  assert.equal(wrong("[[2.north.patients]]"), 1);
  assert.equal(wrong("[[1.east.patients]]"), 1);
  assert.equal(wrong("[[1.north.mrn]]"), 1);
  assert.equal(wrong("[[north]]"), 1);
});

const addOns: OfferedAddOn[] = [{
  id: "wgs", name: "Genome at 30x", description: "d", priceUsd: 1850, per: "specimen", turnaroundDays: 45, siteId: "north", offeredBy: "North",
}];
test("an add-on's price comes from its seller, never from the model", () => {
  assert.match(render("Genome at 30x: [[addon.north.wgs]].", [], "r1", addOns), /Genome at 30x: \$1,850 per specimen, about 45 days\./);
  const wrong = (markdown: string) => problems(markdown, [], "", addOns).length;
  assert.deepEqual([wrong("[[addon.north.wgs]]"), wrong("[[addon.south.wgs]]"), wrong("[[addon.platform.wgs]]"), wrong("It costs $1,850.")], [0, 1, 1, 1]);
});

test("a query is described in words, every field of it", () => {
  assert.equal(describe({ version: 2, specimenGroups: [{ types: [plasma] }] }), "Patients: anyone. Specimens: Plasma specimen");
  const a1c = { system: "LOINC", code: "4548-4" } as const;
  assert.equal(describe({
    version: 2, sex: "female",
    has: [{ type: "measurement", codes: [a1c], value: { min: 6.5, max: 9, unit: "%" } }, { type: "measurement", codes: [{ system: "LOINC", code: "16112-5" }], result: "negative" }],
    lacks: [{ type: "observation", codes: [{ system: "SNOMED", code: "77176002" }] }],
    indexEvent: { type: "treatment", codes: [{ system: "RxNorm", code: "1991302" }, { system: "RxNorm", code: "6809" }] },
    specimenGroups: [{
      types: [plasma], bodySites: [{ system: "SNOMED", code: "71854001" }], timing: { when: "after", withinDays: 365 }, donorAge: { from: 18, under: 65 },
      minVolumeMl: 0.5, maxFreezeThawCycles: 1, maxHoursToProcessing: 4, analyses: ["proteomics", "rna-sequencing"],
    }],
  }), "Patients: female; measured Hemoglobin A1c in blood at least 6.5 and at most 9 %; measured Estrogen receptor in tissue negative; no record of: recorded as Smoker. "
    + "Specimens: Plasma specimen, from Colon structure, collected within 365 days after first treated with Semaglutide or Metformin, donor aged 18 or over and under 65, "
    + "at least 0.5 mL, at most 1 freeze-thaw cycles, processed within 4 hours, already analysed by proteomics and RNA sequencing");
  assert.match(describe({ ...query, specimenGroups: [{ types: [plasma] }] }), /breast; measured Distant metastasis present\. Specimens/);
});

test("a wrong unit is caught before the hospitals see it", () => {
  const wrong = (value: { min: number; unit: string }, code: string) =>
    unknownCodes({ version: 2, has: [{ type: "measurement", codes: [{ system: "LOINC", code }], value }], specimenGroups: [{ types: [plasma] }] });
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
        ? { stop_reason: "end_turn", content: [{ type: "text", text: reply.text }] }
        : { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "search_hospitals", input: reply.call }] }) as never;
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
    result: async () => summarize(id, looks++ === 0 ? [sites[0]!, { siteId: "south", name: "South", status: "retrying" }] : sites),
  };
  const config: SearchAppConfig = { hub, model, clock, limiter: memoryLimiter(clock, limits), visitor: () => "v" };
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
  assert.deepEqual(first[1], { type: "sites", number: 1, sites: [{ name: "North <b>General</b>", status: "answered" }, { name: "South", status: "trying again" }] });
  const answer = first.at(-1)!;
  assert.ok(answer.type === "answer");
  assert.match(answer.html, /1,770/);

  const second = await events("And now?", [answer.turn]);
  assert.match((second[0] as { html: string }).html, /href="#r2-1">1,770/);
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
  assert.equal((await off.app.request("/search")).status, 200);
  const old = { question: "q", answer: "a", searches: [{ id, query: { version: 1 } }] };
  assert.match(await (await off.post("q", [old])).text(), /reload the page/);

  t.mock.method(console, "error", () => {});
  const broken = await setup(async () => { throw new Error("key sk-123 rejected"); }).events("q");
  assert.deepEqual(broken, [{ type: "error", message: "The search did not finish. Please try again." }]);
});
