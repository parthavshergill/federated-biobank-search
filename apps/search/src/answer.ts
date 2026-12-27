import { eventsIn, type OfferedAddOn, type Query, type QueryResult, type SiteResult, type Terms } from "@fbs/contracts";
import { Marked } from "marked";
import type { Catalogue } from "./offer.ts";
import { codeName, describe, eventName, usesText } from "./vocabulary.ts";

/** One question put to the hospitals. Its place in the conversation, from 1, is its number. */
export interface Search {
  id: string;
  query: Query;
  result: QueryResult;
}

// The page draws the hospitals' answers itself. The model adds a sentence or two,
// with a reference such as [[1.academic.patients]] wherever a figure goes. This
// file puts in the figure and links it to its row in the page's table, so a count
// on the page can only have come from a hospital.

const NOTHING: Catalogue = { addOns: [], terms: {}, names: {} };

const REFERENCE = /\[\[(\d+)\.([\w-]+)\.([a-z]+)\]\]/;
const every = () => new RegExp(REFERENCE, "g");

/** A published price and time: [[addon.academic.wgs-30x]], [[addon.platform.wgs-30x]], or a specimen's terms as [[terms.academic.119361006]]. */
const PRICE = /\[\[(addon|terms)\.([\w-]+)\.([\w-]+)\]\]/;
const everyPrice = () => new RegExp(PRICE, "g");

/** Who offers it, as written in a reference. */
export const sellerId = (addOn: OfferedAddOn) => addOn.siteId ?? "platform";
function price({ addOns, terms }: Catalogue, kind: string, seller: string, id: string): string | undefined {
  const found: OfferedAddOn | Terms | undefined = kind === "addon"
    ? addOns.find((a) => sellerId(a) === seller && a.id === id)
    : terms[seller]?.find((t) => t.specimenTypes.some((s) => s.code === id));
  return found && `$${count(found.priceUsd)} per ${found.per}, about ${found.turnaroundDays} days`;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const count = (n: number) => n.toLocaleString("en-US");
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** What to say in place of a count. */
export const STATUS_WORDS: Record<Exclude<SiteResult["status"], "answered">, string> = {
  waiting: "waiting", retrying: "trying again", "no-reply": "no reply", "too-few": "too few to show",
  "cannot-answer": "cannot answer", declined: "declined", failed: "failed",
};

function siteField(site: SiteResult, field: string): string | undefined {
  if (field === "name") return site.name;
  if (!["patients", "specimens", "available", "date"].includes(field)) return undefined;
  if (field === "date" && "dataAsOf" in site) return date(site.dataAsOf);
  if (site.status !== "answered") return STATUS_WORDS[site.status];
  if (field === "patients") return count(site.patients);
  if (field === "specimens") return count(site.specimens);
  return site.availableSpecimens === null ? STATUS_WORDS["too-few"] : count(site.availableSpecimens);
}

/** The text a reference stands for, or undefined if it points at nothing. */
export function resolve(searches: Search[], n: string, source: string, field: string): string | undefined {
  const result = searches[Number(n) - 1]?.result;
  if (!result) return undefined;
  if (source === "total") {
    // Zero from nobody is not a count.
    if (!["patients", "specimens", "available"].includes(field)) return undefined;
    if (result.total.sitesCounted === 0) return "no count";
    if (field === "patients") return `${result.total.sitesCounted > 1 ? "up to " : ""}${count(result.total.patientsUpTo)}`;
    if (field === "specimens") return count(result.total.specimens);
    const shown = result.sites.flatMap((s) => (s.status === "answered" ? [s.availableSpecimens] : []));
    return `${shown.includes(null) ? "at least " : ""}${count(shown.reduce<number>((sum, n) => sum + (n ?? 0), 0))}`;
  }
  const site = result.sites.find((s) => s.siteId === source);
  return site && siteField(site, field);
}

/** What is wrong with a draft, in words the model can act on. Empty when it may be shown. */
export function problems(markdown: string, searches: Search[], userText: string, published: Catalogue = NOTHING): string[] {
  const found: string[] = [];
  for (const [text, n, source, field] of markdown.matchAll(every())) {
    if (resolve(searches, n!, source!, field!) === undefined) found.push(`${text} does not point at a result.`);
  }
  for (const [text, kind, seller, id] of markdown.matchAll(everyPrice())) {
    if (price(published, kind!, seller!, id!) === undefined) found.push(`${text} is not on offer.`);
  }
  const rest = markdown.replace(every(), " ").replace(everyPrice(), " ").replace(/^\s*\d+[.)]\s/gm, " ");
  if (rest.includes("[[")) found.push("A reference is malformed. The forms are [[search.hospital.field]], [[addon.seller.id]] and [[terms.hospital.code]].");
  // Names such as HER2 or COVID-19 are fine, and so is a number the researcher or a query used, such as an age.
  const numbers = (text: string) => (text.match(/(?<![\w.,-])\d[\d,.]*(?![\w-])/g) ?? []).map((n) => n.replace(/[.,]+$/, "").replaceAll(",", ""));
  const bands = (s: Search) => s.result.sites.flatMap((r) => (r.status === "answered" ? (r.breakdown ?? []).map((g) => g.value.replace(/[-+]/g, " ")) : []));
  const allowed = new Set(numbers([userText, ...searches.map((s) => describe(s.query)), ...searches.flatMap(bands), ...published.addOns.map((a) => `${a.name} ${a.description}`)].join("\n")));
  const loose = numbers(rest).filter((n) => !allowed.has(n));
  if (loose.length > 0) {
    found.push(`These numbers are typed out: ${[...new Set(loose)].join(", ")}. Use a reference for a hospital's figure, and leave out anything you worked out yourself.`);
  }
  return found;
}

/** Why a hospital gave no count, in words for a reader. */
export function reason(site: SiteResult, query: Query): string | undefined {
  if (site.status === "answered") return undefined;
  if (site.status === "too-few") return "Fewer than about 20 patients, possibly none";
  if (site.status === "cannot-answer") {
    const { missing, codes = [] } = site;
    const WORDS: Partial<Record<(typeof missing)[number], string>> = {
      // Results from before hospitals named the codes: it can be named only if there was no other.
      code: eventsIn(query).length === 1 ? eventName(eventsIn(query)[0]!) : "a diagnosis, drug or test in this search", "donor-age": "donor age", "specimen-type": "specimen type", "specimen-date": "collection dates",
      "body-site": "where tissue came from", "freeze-thaw-cycles": "how often specimens thawed", "hours-to-processing": "time to processing",
      analyses: "past analyses", observation: "observations", diagnosis: "diagnoses", treatment: "treatments", procedure: "procedures", measurement: "lab results",
    };
    const named = (why: (typeof codes)[number]["why"]) => codes.filter((c) => c.why === why).map(codeName);
    const list = (items: string[], type: "conjunction" | "disjunction") => new Intl.ListFormat("en", { type }).format(items);
    const absent = missing.flatMap((m) => (m === "code" && codes.length > 0 ? named("not-recorded") : [WORDS[m] ?? m]));
    const units = named("other-unit");
    return [
      ...(absent.length > 0 ? [`Doesn't record ${list(absent, "disjunction")}`] : []),
      ...(units.length > 0 ? [`${absent.length > 0 ? "records" : "Records"} ${list(units, "conjunction")} in another unit`] : []),
    ].join(", and ");
  }
  if (site.status === "declined" && site.why) return `Doesn't offer these specimens for ${usesText(query.intendedUse)}`;
  const words = STATUS_WORDS[site.status];
  return words[0]!.toUpperCase() + words.slice(1);
}

/** The number of a search's first table row. Rows are numbered on through the conversation. */
export const firstRow = (searches: Search[], number: number) =>
  1 + searches.slice(0, number - 1).reduce((rows, s) => rows + s.result.sites.length, 0);

/** Turns a checked draft into safe HTML. The model's own HTML, links and images come out as plain text. */
export function render(markdown: string, searches: Search[], published: Catalogue = NOTHING): string {
  const marked = new Marked({
    extensions: [{
      name: "price", level: "inline",
      start: (src) => src.search(PRICE),
      tokenizer(src) {
        const match = new RegExp(`^${PRICE.source}`).exec(src);
        return match ? { type: "price", raw: match[0], kind: match[1], seller: match[2], id: match[3] } : undefined;
      },
      renderer: ({ kind, seller, id }) => escape(price(published, kind, seller, id) ?? ""),
    }, {
      name: "figure", level: "inline",
      start: (src) => src.indexOf("[["),
      tokenizer(src) {
        const match = new RegExp(`^${REFERENCE.source}`).exec(src);
        return match ? { type: "figure", raw: match[0], n: match[1], source: match[2], field: match[3] } : undefined;
      },
      renderer({ n, source, field }) {
        const text = resolve(searches, n, source, field);
        if (text === undefined) return "";
        if (field === "name") return escape(text);
        const row = searches[Number(n) - 1]!.result.sites.findIndex((s) => s.siteId === source);
        const mark = row < 0 ? "" : `<sup>${firstRow(searches, Number(n)) + row}</sup>`;
        return `<a class="cite" href="#s${n}-${source}">${escape(text)}${mark}</a>`;
      },
    }],
    renderer: {
      html: ({ text }) => escape(text),
      link({ tokens }) { return this.parser.parseInline(tokens); },
      image: ({ text }) => escape(text),
      code: ({ text }) => `<pre>${escape(text)}</pre>`,
    },
  });
  return marked.parse(markdown, { async: false })
    // The model sometimes writes "up to" as well.
    .replace(/\bup to (<a class="cite"[^>]*>up to)/gi, "$1")
    .replace(/((?:<p>|[.!?] )<a class="cite"[^>]*>)up to/g, "$1Up to");
}
