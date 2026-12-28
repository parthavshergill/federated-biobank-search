import { Query, tubesPerPatient } from "@fbs/contracts";
import { z } from "zod";
import { covers, fields, labelAt, valueAt, type Field } from "./vocabulary.ts";

const Search = z.int().positive().describe("A search number.");
const Id = z.string().regex(/^[\w-]{1,30}$/);
const Value = z.union([z.number(), z.string().max(40), z.boolean()]).nullable();

/** One decision about the study, and why. */
export const Choice = z.strictObject({
  topic: z.enum(["Patients", "Specimen", "Timing", "Handling", "Comparison group", "Number of patients"]),
  choice: z.string().min(1).max(100).describe("What you chose, in a few words, such as: Plasma processed within 4 hours."),
  why: z.string().min(1).max(220).describe("Why it matters for this goal, in one plain sentence. No references."),
  papers: z.array(z.int().positive()).max(5).describe("The numbers of the findings that support it. Empty if none does."),
  checkedBy: z.strictObject({ search: Search, path: z.string().max(80) }).nullable().describe("The query field that checks it, such as specimenGroups[0].maxHoursToProcessing in search 2, or the one a TryLimit on this page tries. null if no field does, so the researcher has to ask the hospitals."),
});
export type Choice = z.infer<typeof Choice>;

/** What a button does. Each one runs the real thing: a question to you, or a changed query to the hospitals. */
const Press = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("ask"), label: z.string().min(1).max(60), question: z.string().min(1).max(200) }),
  z.strictObject({ name: z.literal("change"), search: Search, path: z.string().max(80), value: Value }),
]);

/** The pieces a page can be made of. They hold no counts: a piece names a search, and the page fills in what the hospitals said. */
const PIECES = {
  Stack: { holds: true, props: z.strictObject({}), description: "Holds pieces one below the other." },
  Columns: { holds: true, props: z.strictObject({}), description: "Holds two pieces side by side, such as Breakdown beside TryLimit. Only for narrow ones, never Compare, Design or Papers." },
  Text: { holds: false, props: z.strictObject({ text: z.string().min(1).max(300) }), description: "One or two sentences that the pieces around it can't say. Use at most one, and don't repeat your answer." },
  Hospitals: {
    holds: false,
    props: z.strictObject({ search: Search }),
    description: "A table of one search, with a row for each hospital: how many specimens it can send, their price and turnaround, or why it gave no count.",
  },
  Compare: { holds: false, props: z.strictObject({ searches: z.array(Search).min(2).max(5) }), description: "Searches side by side, a column each, with bars and your trade-off below each. For options the researcher has to choose between." },
  Funnel: { holds: false, props: z.strictObject({ searches: z.array(Search).min(2).max(5) }), description: "One bar for each search, from the loosest to the strictest, that shows how many specimens remain after each added limit. Each search must add a limit to the one before it, and ask each patient for as many specimens." },
  Breakdown: { holds: false, props: z.strictObject({ search: Search }), description: "Bars for the breakdown a search asked for. Only when the split matters to what the researcher asked." },
  TryLimit: {
    holds: false,
    props: z.strictObject({ search: Search, path: z.string().max(80).describe("Where the limit is in the query, such as specimenGroups[0].maxHoursToProcessing."), values: z.array(Value).min(2).max(5).describe("Allowed values to offer, loosest first. null means no limit.") }),
    description: "Lets the researcher count the same search with other values of one limit, without you. For a limit whose right value is open, or that costs many specimens.",
  },
  Design: { holds: false, props: z.strictObject({ choices: z.array(Choice).min(1).max(6) }), description: "Which specimens the study needs and why." },
  Papers: { holds: false, props: z.strictObject({ findings: z.array(z.int().positive()).min(1).max(6).describe("The numbers of the findings.") }), description: "The quotes behind the findings, folded away until the researcher opens them." },
  Button: { holds: false, props: z.strictObject({ press: Press }), description: "One click to a useful next step: ask you something, or run a search again with one field changed. value null removes the field. The page labels a change itself." },
} as const;
type Name = keyof typeof PIECES;

const piece = <N extends Name>(type: N) => z.strictObject({ id: Id, type: z.literal(type), props: PIECES[type].props as (typeof PIECES)[N]["props"], children: z.array(Id).max(8).default([]) });
/** A page as the model arranges it. */
export const View = z.strictObject({
  pieces: z.array(z.discriminatedUnion("type", [
    piece("Stack"), piece("Columns"), piece("Text"), piece("Hospitals"), piece("Compare"), piece("Funnel"), piece("Breakdown"), piece("TryLimit"), piece("Design"), piece("Papers"), piece("Button"),
  ])).min(1).max(12).describe("The first piece holds the rest. Only Stack and Columns have children, by id. Leave children out of the others."),
});
export type View = z.infer<typeof View>;

export const pieceList = Object.entries(PIECES).map(([name, { description }]) => `- ${name}: ${description}`).join("\n");

/** Such as "Sex: Female" and "Volume ≥ 1 mL". */
const pair = (label: string, value: string) => `${label}${/^[≥≤<]/.test(value) ? "" : ":"} ${value}`;

/** What a change does, from the change itself, so that a button can't promise something else. */
export const changeName = (path: string, value: z.infer<typeof Value>) => (value === null ? `Without ${labelAt(path).toLowerCase()}` : pair(labelAt(path), valueAt(path, value)));

type Tree = { [key: string]: unknown } | unknown[];
/** The query with one value put in or, with null, taken out. Undefined if the result can't be asked. */
export function change(query: Query, path: string, value: z.infer<typeof Value>): Query | undefined {
  const keys = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (keys.some((k) => !/^\w+$/.test(k) || k === "__proto__")) return undefined;
  const copy = structuredClone(query) as unknown as { [key: string]: unknown };
  let at: Tree = copy;
  for (const key of keys.slice(0, -1)) {
    const next: unknown = (at as { [key: string]: unknown })[key];
    if (typeof next !== "object" || next === null) return undefined;
    at = next as Tree;
  }
  const last = keys.at(-1)!;
  if (value === null) delete (at as { [key: string]: unknown })[last];
  else (at as { [key: string]: unknown })[last] = value;
  const changed = Query.safeParse(copy);
  return changed.success ? changed.data : undefined;
}

const at = (query: Query, path: string) => path.replace(/\[(\d+)\]/g, ".$1").split(".").reduce<unknown>((v, key) => (typeof v === "object" && v !== null && Object.hasOwn(v, key) ? (v as { [key: string]: unknown })[key] : undefined), query);

type Json = { [key: string]: unknown };
/** Limits where a larger number lets fewer specimens through. In the other ones a smaller number does. */
const RISING = /^(min|tubes$|from$)/;
/** Whether each one can have a partner of its own, so that two equal specimen groups don't share one. */
const pairs = (all: unknown[], partners: (one: unknown) => number[], taken: number[] = []): boolean =>
  all.length === 0 || partners(all[0]).some((i) => !taken.includes(i) && pairs(all.slice(1), partners, [...taken, i]));
/** Whether everything that matches the narrow part of a query also matches the wide one. */
export function within(narrow: unknown, wide: unknown, key = ""): boolean {
  // One tube is what a group needs when it names no number.
  if (wide === undefined || (key === "tubes" && wide === 1) || key === "version" || key === "breakdown") return true;
  if (narrow === undefined) return false;
  if (typeof wide === "number") return RISING.test(key) ? (narrow as number) >= wide : (narrow as number) <= wide;
  // "The first" of a narrower event can be a different day, so what others are placed around has to be the same.
  if (key === "event") return JSON.stringify(narrow) === JSON.stringify(wide);
  if (Array.isArray(wide)) {
    const list = narrow as Json[];
    // Any one of these will do, so fewer or narrower ones are stricter. Of everything else, all have to be met.
    if (["types", "bodySites", "codes"].includes(key)) return list.every((n) => wide.some((w) => covers(w, n as never)));
    // Ruling out more is stricter.
    if (key === "lacks") return wide.every((w) => list.some((n) => within(w, n)));
    // Each list holds alternatives, so a shorter one is stricter.
    if (key === "hasAnyOf") return wide.every((w) => list.some((n) => (n as unknown as unknown[]).every((one) => (w as unknown[]).some((other) => within(one, other)))));
    return pairs(wide, (w) => list.flatMap((n, i) => ((typeof w === "object" ? within(n, w) : n === w) ? [i] : [])));
  }
  if (typeof wide === "object" && wide !== null) return Object.keys(wide).every((k) => within((narrow as Json)[k], (wide as Json)[k], k));
  return narrow === wide;
}

const named = (rows: Field[]) => rows.map((f) => pair(f.label, f.value)).join("; ");
const MAX_STEPS = 6;
/** Whether two queries ask each patient for as many specimens, so that their counts can stand in one funnel. */
const alike = (a: Query, b: Query) => a.specimenGroups.length === b.specimenGroups.length && tubesPerPatient(a.specimenGroups) === tubesPerPatient(b.specimenGroups);
/**
 * The query built up one condition at a time. It starts from the specimens asked for, and each step shows how many remain.
 * Each step is another count from every hospital, so there are few: when a query has more conditions, the first step after the start adds several, because the
 * last ones are more often a matter of choice.
 */
export function funnel(query: Query): { label: string; query: Query }[] {
  // It never changes who matches.
  const { breakdown: _, ...whole } = query;
  const added: { label: string; query: Query }[] = [];
  let left: Query = whole;
  for (;;) {
    const all = fields(left);
    // Taking out one of several alternatives would make the query stricter.
    const last = all.findLast((f) => f.without && alike(left, f.without.query) && within(left, f.without.query))?.without;
    if (!last) break;
    added.unshift({ label: named(all.filter((f) => f.path.startsWith(last.path))), query: left });
    left = last.query;
  }
  const early = added.splice(0, added.length - MAX_STEPS + 2);
  if (early.length > 0) added.unshift({ label: early.map((s) => s.label).join("; "), query: early.at(-1)!.query });
  return [{ label: named(fields(left)), query: left }, ...added];
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const valueOf = (word: string) => (/^an?$/.test(word) ? 1 : WORDS.includes(word) ? WORDS.indexOf(word) : TENS.includes(word) ? TENS.indexOf(word) * 10 : Number(word));
/** "1,500", "1.5k" and "fifteen hundred" are written many ways, so all become plain digits. */
export const digits = (text: string) => text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").replace(/(\d+(?:\.\d+)?)\s?k\b/g, (_, n: string) => String(Math.round(Number(n) * 1000)))
  .replace(new RegExp(`\\b(an?|${[...WORDS, ...TENS.filter(Boolean)].join("|")}|\\d+)\\s+(hundred|thousand)\\b`, "g"), (_, n: string, of: string) => String(valueOf(n) * (of === "hundred" ? 100 : 1000)))
  .replace(new RegExp(`\\b(${[...WORDS.slice(2), ...TENS.filter(Boolean)].join("|")})\\b`, "g"), (n) => String(valueOf(n)));

const THING = "(?:patients?|people|persons?|adults|women|men|children|donors?|cases|individuals|participants|subjects|samples?|specimens?|tubes?|vials?|aliquots?|blocks?|slides|pairs?|sets?|controls)";
const UNIT = "(?:years?|yrs?|y\\/?o|days?|weeks?|months?|hours?|hrs?|h|minutes?|ml|µl|ul|mg|µg|ug|ng|g|kg|mm|cm|draws?|visits?|cycles?|times|doses|lines?|dollars|usd|euros?|percent|hospitals?|sites?|biobanks?|groups?|arms|studies|papers|proteins|genes|markers)";
// Such as "200 lupus patients". A unit, a comparison or a joining word means that the number belongs to something else.
const KIND = `(?:(?!(?:${UNIT}|or|and|to|in|on|from|of|with|per|for|than|trial)\\b)[a-z][\\w'-]*\\s+){0,4}?`;
const RANGE = "(?:\\s*(?:-|–|to|and|or)\\s*\\d+)?";
/** Right before something that is counted. */
const COUNTED = new RegExp(`^${RANGE}\\s+(?:of\\s+(?:each|them)\\b|${KIND}${THING}\\b)`);
/** Right before what makes it a time, a size, an age, a share or what each patient gives. */
const MEASURED = new RegExp(`^${RANGE}(?:\\s*[%+]|[\\s-]*${UNIT}\\b|\\s*(?:and|or)\\s+(?:older|over|above|up|more|younger|under|below|less)\\b|\\s+(?:${KIND}${THING}\\s+)?(?:from\\s+each|per|each|apiece)\\b)`);
/** Right after a word that makes it an age, a stage, a date or money. */
const NAMED = /(?:[$€£]|\b(?:aged?|ages|type|types|stage|stages|grade|grades|phase|class|line|score|level|since|until|within|(?:last|past|first)|(?:over|under) the age of|(?:bmi|hba1c|egfr|score|level|count)\s+(?:is\s+)?(?:of|over|under|above|below|at least)|(?:aged?|ages|between)\s+(?:between\s+)?\d+\s+(?:and|to)))\s*$/;
const COMPARED = /\b(?:over|under|above|below|older than|younger than|between)\s*$/;
/**
 * Whether the researcher may have meant this number as an amount. People say it in too many ways to list, and the request card shows it, where it is easy to
 * change. So this turns down only a number that is clearly something else, such as an age, a stage, a time or money.
 */
export function saidAmount(said: string, count: number): boolean {
  const text = digits(said);
  return [...text.matchAll(/(?<![\w.]|[a-z]-)\d+(?![\w.]*\w)/g)].some((m) => {
    const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length);
    if (Number(m[0]) !== count || NAMED.test(before) || MEASURED.test(after)) return false;
    if (COUNTED.test(after)) return true;
    // "People over 50" are not fifty people, and a bare 2020 is a year.
    return !COMPARED.test(before) && !(count >= 1950 && count <= 2100);
  });
}
/** Whether the researcher named this sum. */
export const saidMoney = (said: string, usd: number): boolean => new RegExp(`(?<![\\d.])${usd}(?![\\d]|\\.\\d)`).test(digits(said));

/** What code has to know to check a page before it is shown. */
export interface Known {
  /** Every query so far, and those sent along with the page. */
  queries: Query[];
  findings: number;
  /** Checks text for figures the model may not type. */
  text(text: string): string[];
}

/** What is wrong with a page, in words the model can act on. */
export function viewProblems(view: View, { queries, findings, text }: Known): string[] {
  const { pieces } = view, ids = pieces.map((p) => p.id), wrong: string[] = [];
  const held = pieces.flatMap((p) => p.children);
  if (new Set(ids).size < ids.length) wrong.push("Two pieces have the same id.");
  // Every piece but the first held once, and none held by itself further down, makes a tree.
  if (new Set(held).size < held.length || held.includes(ids[0]!)) wrong.push("Each piece can stand in one place only, and the first in none.");
  for (const { id, type, children } of pieces) if (!PIECES[type].holds && children.length > 0) wrong.push(`${id} is a ${type}, which can't hold pieces.`);
  wrong.push(...held.filter((id) => !ids.includes(id)).map((id) => `There is no piece ${id}.`));
  const reached = new Set<string>(), walk = (id: string) => { if (!reached.has(id)) { reached.add(id); pieces.find((p) => p.id === id)?.children.forEach(walk); } };
  walk(ids[0]!);
  if (wrong.length === 0 && ids.some((id) => !reached.has(id))) wrong.push(`Nothing holds ${ids.filter((id) => !reached.has(id)).join(", ")}.`);

  const search = (n: number) => { if (!queries[n - 1]) wrong.push(`There is no search ${n}.`); return queries[n - 1]; };
  const limits = new Set(pieces.flatMap((p) => (p.type === "TryLimit" ? [`${p.props.search} ${p.props.path}`] : [])));
  for (const { type, props } of pieces) {
    if (type === "Text") wrong.push(...text(props.text));
    if (type === "Hospitals") search(props.search);
    if (type === "Compare" || type === "Funnel") {
      const asked = props.searches.map(search);
      if (type === "Funnel") asked.forEach((query, i) => {
        const last = asked[i - 1], [n, m] = [props.searches[i], props.searches[i - 1]];
        if (!query || !last) return;
        if (!within(query, last)) wrong.push(`Search ${n} doesn't keep every limit of search ${m}, so they can't stand in a Funnel. Use Compare.`);
        else if (!alike(query, last)) wrong.push(`Search ${n} asks each patient for another number of specimens than search ${m}, so they can't stand in a Funnel. Use Compare.`);
      });
    }
    if (type === "Breakdown") { const query = search(props.search); if (query && !query.breakdown) wrong.push(`Search ${props.search} has no breakdown.`); }
    if (type === "TryLimit") { const query = search(props.search); for (const v of props.values) if (query && !change(query, props.path, v)) wrong.push(`${props.path} can't be ${v === null ? "left out" : v} in search ${props.search}.`); }
    if (type === "Papers") wrong.push(...props.findings.filter((n) => n > findings).map((n) => `There is no finding ${n}.`));
    if (type === "Design") for (const c of props.choices) {
      if (`${c.choice}${c.why}`.includes("[[")) wrong.push('Leave references out of "choice" and "why". Use "papers".');
      wrong.push(...text(`${c.choice}\n${c.why}`), ...c.papers.filter((n) => n > findings).map((n) => `There is no finding ${n}.`));
      if (c.checkedBy) { const query = search(c.checkedBy.search); if (query && at(query, c.checkedBy.path) === undefined && !limits.has(`${c.checkedBy.search} ${c.checkedBy.path}`)) wrong.push(`Search ${c.checkedBy.search} has no ${c.checkedBy.path}, so it doesn't check "${c.choice}".`); }
    }
    if (type === "Button") {
      if (props.press.name === "ask") wrong.push(...text(`${props.press.label}\n${props.press.question}`));
      else { const { search: n, path, value } = props.press, query = search(n); if (query && !change(query, path, value)) wrong.push(`${path} can't be ${value === null ? "left out" : value} in search ${n}.`); }
    }
  }
  return [...new Set(wrong)];
}
