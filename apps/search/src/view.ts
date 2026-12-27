import { defineCatalog, validateSpec, type Spec } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { Query } from "@fbs/contracts";
import { z } from "zod";
import { covers } from "./vocabulary.ts";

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
  Columns: { holds: true, props: z.strictObject({}), description: "Holds two pieces side by side, such as Need beside Breakdown. Only for narrow ones, never Compare, Design or Papers." },
  Text: { holds: false, props: z.strictObject({ text: z.string().min(1).max(300) }), description: "One or two sentences that the pieces around it can't say. Use at most one, and don't repeat your answer." },
  Hospitals: {
    holds: false,
    props: z.strictObject({ search: Search, columns: z.array(z.enum(["patients", "price", "shipping"])).max(4).describe("What to show beside the specimens available. patients adds something only when each gives several.") }),
    description: "A table of one search, with a row for each hospital: how many specimens it can send, or why it gave no count.",
  },
  Compare: { holds: false, props: z.strictObject({ searches: z.array(Search).min(2).max(5) }), description: "Searches side by side, a column each, with bars and your trade-off below each. For options the researcher has to choose between." },
  Funnel: { holds: false, props: z.strictObject({ searches: z.array(Search).min(2).max(5) }), description: "One bar for each search, from the loosest to the strictest, that shows what each added limit costs. Each search must add a limit to the one before it." },
  Need: { holds: false, props: z.strictObject({ search: Search, count: z.int().positive().max(1_000_000), of: z.enum(["patients", "specimens"]) }), description: "How far the hospitals together get towards the number the researcher said they need. Only if they gave a number." },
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

const piece = <N extends Name>(type: N) => z.strictObject({ id: Id, type: z.literal(type), props: PIECES[type].props as (typeof PIECES)[N]["props"], children: z.array(Id).max(8) });
/**
 * A page as the model writes it. json-render's own schema leaves the props open, lets any of them be an
 * expression and adds actions of its own, so the model gets this stricter one, and code turns it into a spec.
 */
export const View = z.strictObject({
  pieces: z.array(z.discriminatedUnion("type", [
    piece("Stack"), piece("Columns"), piece("Text"), piece("Hospitals"), piece("Compare"), piece("Funnel"), piece("Need"), piece("Breakdown"), piece("TryLimit"), piece("Design"), piece("Papers"), piece("Button"),
  ])).min(1).max(12).describe("The first piece holds the rest. Only Stack and Columns have children, by id. The others have an empty list."),
});
export type View = z.infer<typeof View>;

export const catalog = defineCatalog(schema, {
  components: Object.fromEntries(Object.entries(PIECES).map(([name, { holds, props, description }]) => [
    // A button's action goes into "on", where json-render expects it.
    name, { props: name === "Button" ? z.strictObject({ label: z.string() }) : props, description, ...(holds && { slots: ["default"] }), ...(name === "Button" && { events: ["press"] }) },
  ])) as { [N in Name]: { props: N extends "Button" ? z.ZodObject<{ label: z.ZodString }> : (typeof PIECES)[N]["props"]; description: string; slots?: string[]; events?: string[] } },
  actions: {
    ask: { params: z.strictObject({ question: z.string() }), description: "Ask the assistant." },
    change: { params: z.strictObject({ search: z.int(), path: z.string(), value: Value }), description: "Run a search again with one field changed." },
  },
});

export const pieceList = Object.entries(PIECES).map(([name, { description }]) => `- ${name}: ${description}`).join("\n");

/** What a change does, from the change itself, so that a button can't promise something else. */
export const changeName = (path: string, value: z.infer<typeof Value>) => (value === null ? `Without ${path}` : `${path}: ${value}`);

/** The page as json-render draws it. */
export function toSpec({ pieces }: View): Spec {
  return {
    root: pieces[0]!.id,
    elements: Object.fromEntries(pieces.map(({ id, type, props, children }) => {
      if (type !== "Button") return [id, { type, props, children }];
      const { press } = props;
      const [label, params] = press.name === "ask" ? [press.label, { question: press.question }] : [changeName(press.path, press.value), { search: press.search, path: press.path, value: press.value }];
      return [id, { type, props: { label }, children, on: { press: { action: press.name, params } } }];
    })),
  };
}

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

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const valueOf = (word: string) => (/^an?$/.test(word) ? 1 : WORDS.includes(word) ? WORDS.indexOf(word) : TENS.includes(word) ? TENS.indexOf(word) * 10 : Number(word));
/** "1,500", "1.5k" and "fifteen hundred" are written many ways, so all become plain digits. */
export const digits = (text: string) => text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").replace(/(\d+(?:\.\d+)?)\s?k\b/g, (_, n: string) => String(Math.round(Number(n) * 1000)))
  .replace(new RegExp(`\\b(an?|${[...WORDS, ...TENS.filter(Boolean)].join("|")}|\\d+)\\s+(hundred|thousand)\\b`, "g"), (_, n: string, of: string) => String(valueOf(n) * (of === "hundred" ? 100 : 1000)))
  .replace(new RegExp(`\\b(${[...WORDS.slice(2), ...TENS.filter(Boolean)].join("|")})\\b`, "g"), (n) => String(valueOf(n)));

const THING = "(?:patients?|people|persons?|adults|women|men|children|donors?|cases|individuals|participants|subjects|samples?|specimens?|tubes?|vials?|aliquots?|blocks?|slides|pairs?|sets?|controls)";
// Such as "200 lupus patients". A unit, a comparison or a joining word means that the number belongs to something else.
const KIND = "(?:(?!(?:years?|yrs?|days?|weeks?|months?|hours?|hrs?|h|ml|µl|ul|mg|g|draws?|visits?|cycles?|or|and|to|in|on|from|of|with|per|for|than|dollars|usd|trial)\\b)[a-z][\\w'-]*\\s+){0,4}?";
/** Right before something that is counted, unless it is what each patient gives. */
const COUNTED = new RegExp(`^(?:\\s*(?:-|–|to)\\s*\\d+)?\\s+(?:of\\s+(?:each|them)\\b|${KIND}${THING}\\b)(?!\\s+(?:from\\s+each|per|each|apiece)\\b)`);
/** Whether the researcher gave this number as an amount. Any other number, such as an age, a stage or a year, is not one. */
export function saidAmount(said: string, count: number): boolean {
  const text = digits(said);
  return [...text.matchAll(/(?<![\w.])\d+(?![\w.+%]*[\w+%])/g)].some((m) => {
    const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length);
    if (Number(m[0]) !== count || /\b(?:aged?|ages|type|stage|grade|phase|since|(?<!\bup )to|over the age of|(?:bmi|hba1c|score|level|count)\s+(?:of|over|under|above|below))\s*$/.test(before)) return false;
    return COUNTED.test(after) || (/(?:\b(?:need|want|require)(?:\s+(?:at least|about|around|up to|over|more than))?|\bn\s*=)\s*$/.test(before) && /^\s*(?:[.,;?!]|$|of\b|from\b|with\b|for\b)/.test(after));
  });
}

/** What code has to know to check a page before it is shown. */
export interface Known {
  /** Every query so far, and those sent along with the page. */
  queries: Query[];
  findings: number;
  /** The researcher's own words. */
  asked: string[];
  /** Checks text for figures the model may not type. */
  text(text: string): string[];
}

/** What is wrong with a page, in words the model can act on. */
export function viewProblems(view: View, { queries, findings, asked, text }: Known): string[] {
  const { pieces } = view, ids = pieces.map((p) => p.id), wrong: string[] = [];
  const held = pieces.flatMap((p) => p.children);
  if (new Set(ids).size < ids.length) wrong.push("Two pieces have the same id.");
  // Every piece but the first held once, and none held by itself further down, makes a tree.
  if (new Set(held).size < held.length || held.includes(ids[0]!)) wrong.push("Each piece can stand in one place only, and the first in none.");
  for (const { id, type, children } of pieces) if (!PIECES[type].holds && children.length > 0) wrong.push(`${id} is a ${type}, which can't hold pieces.`);
  const reached = new Set<string>(), walk = (id: string) => { if (!reached.has(id)) { reached.add(id); pieces.find((p) => p.id === id)?.children.forEach(walk); } };
  walk(ids[0]!);
  if (wrong.length === 0 && ids.some((id) => !reached.has(id))) wrong.push(`Nothing holds ${ids.filter((id) => !reached.has(id)).join(", ")}.`);
  const spec = toSpec(view), checked = catalog.validate(spec);
  if (!checked.success) wrong.push(z.prettifyError(checked.error!));
  wrong.push(...validateSpec(spec).issues.filter((i) => i.severity === "error").map((i) => i.message));

  const search = (n: number) => { if (!queries[n - 1]) wrong.push(`There is no search ${n}.`); return queries[n - 1]; };
  const limits = new Set(pieces.flatMap((p) => (p.type === "TryLimit" ? [`${p.props.search} ${p.props.path}`] : [])));
  for (const { type, props } of pieces) {
    if (type === "Text") wrong.push(...text(props.text));
    if (type === "Hospitals") search(props.search);
    if (type === "Compare" || type === "Funnel") {
      const asked = props.searches.map(search);
      if (type === "Funnel") asked.forEach((query, i) => { if (i > 0 && query && asked[i - 1] && !within(query, asked[i - 1])) wrong.push(`Search ${props.searches[i]} doesn't keep every limit of search ${props.searches[i - 1]}, so they can't stand in a Funnel. Use Compare.`); });
    }
    if (type === "Breakdown") { const query = search(props.search); if (query && !query.breakdown) wrong.push(`Search ${props.search} has no breakdown.`); }
    if (type === "Need") { search(props.search); if (!asked.some((t) => saidAmount(t, props.count))) wrong.push(`The researcher never said they need ${props.count}. Leave Need out.`); }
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
