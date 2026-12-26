import type { OfferedAddOn, Query, QueryResult, SiteResult } from "@fbs/contracts";
import { Marked, Renderer, type Tokens } from "marked";
import { describe } from "./vocabulary.ts";

/** One question put to the hospitals. Its place in the conversation, from 1, is its number. */
export interface Search {
  id: string;
  query: Query;
  result: QueryResult;
}

// The model writes markdown, with a reference such as [[1.academic.patients]]
// wherever a hospital's figure goes. This file puts in the figure and the
// citation, so a count on the page can only have come from a hospital.
//
// To add charts, have the model write a fenced block (```chart) that holds
// references in place of values, and render it in `code` below.

const REFERENCE = /\[\[(\d+)\.([\w-]+)\.([a-z]+)\]\]/;
const every = () => new RegExp(REFERENCE, "g");

/** An add-on's price and turnaround, as [[addon.academic.wgs-30x]] or [[addon.platform.wgs-30x]]. */
const ADD_ON = /\[\[addon\.([\w-]+)\.([\w-]+)\]\]/;
const everyAddOn = () => new RegExp(ADD_ON, "g");

/** Who offers it, as written in a reference. */
export const sellerId = (addOn: OfferedAddOn) => addOn.siteId ?? "platform";
function terms(addOns: OfferedAddOn[], seller: string, id: string): string | undefined {
  const found = addOns.find((a) => sellerId(a) === seller && a.id === id);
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
function resolve(searches: Search[], n: string, source: string, field: string): string | undefined {
  const result = searches[Number(n) - 1]?.result;
  if (!result) return undefined;
  if (source === "total") {
    // Zero from nobody is not a count.
    if (!["patients", "specimens", "available"].includes(field)) return undefined;
    if (result.total.sitesCounted === 0) return "no count";
    if (field === "patients") return `up to ${count(result.total.patientsUpTo)}`;
    if (field === "specimens") return count(result.total.specimens);
    const shown = result.sites.flatMap((s) => (s.status === "answered" ? [s.availableSpecimens] : []));
    return `${shown.includes(null) ? "at least " : ""}${count(shown.reduce<number>((sum, n) => sum + (n ?? 0), 0))}`;
  }
  const site = result.sites.find((s) => s.siteId === source);
  return site && siteField(site, field);
}

/** What is wrong with a draft, in words the model can act on. Empty when it may be shown. */
export function problems(markdown: string, searches: Search[], userText: string, addOns: OfferedAddOn[] = []): string[] {
  const found: string[] = [];
  for (const [text, n, source, field] of markdown.matchAll(every())) {
    if (resolve(searches, n!, source!, field!) === undefined) found.push(`${text} does not point at a result.`);
  }
  for (const [text, seller, id] of markdown.matchAll(everyAddOn())) {
    if (terms(addOns, seller!, id!) === undefined) found.push(`${text} is not an add-on on offer.`);
  }
  const rest = markdown.replace(every(), " ").replace(everyAddOn(), " ").replace(/^\s*\d+[.)]\s/gm, " ");
  if (rest.includes("[[")) found.push("A reference is malformed. The forms are [[search.hospital.field]] and [[addon.seller.id]].");
  // Names such as HER2 or COVID-19 are fine, and so is a number the researcher or a query used, such as an age.
  const numbers = (text: string) => (text.match(/(?<![\w.,-])\d[\d,.]*(?![\w-])/g) ?? []).map((n) => n.replace(/[.,]+$/, "").replaceAll(",", ""));
  const allowed = new Set(numbers([userText, ...searches.map((s) => describe(s.query)), ...addOns.map((a) => `${a.name} ${a.description}`)].join("\n")));
  const loose = numbers(rest).filter((n) => !allowed.has(n));
  if (loose.length > 0) {
    found.push(`These numbers are typed out: ${[...new Set(loose)].join(", ")}. Use a reference for a hospital's figure, and leave out anything you worked out yourself.`);
  }
  return found;
}

function referenceNote({ result }: Search, source: string): string {
  const { total } = result;
  if (source === "total") {
    return `Sum of the ${total.sitesCounted} of ${total.sitesAsked} hospitals that gave a count. A patient seen at two hospitals counts twice.`;
  }
  const site = result.sites.find((s) => s.siteId === source)!;
  const said = site.status === "answered"
    ? `${siteField(site, "patients")} patients, ${siteField(site, "specimens")} specimens, available now: ${siteField(site, "available")}`
    : site.status === "cannot-answer" ? `cannot answer, because it doesn't record ${site.missing.map((m) => (m === "code" ? "something the search asks about" : m.replaceAll("-", " "))).join(", ")}`
    : STATUS_WORDS[site.status];
  return `${site.name}: ${said}.${"dataAsOf" in site ? ` Data from ${date(site.dataAsOf)}.` : ""}`;
}

/**
 * Turns a checked draft into safe HTML. The model's own HTML, links and images
 * come out as plain text. `prefix` keeps ids apart when a page holds several answers.
 */
export function render(markdown: string, searches: Search[], prefix: string, addOns: OfferedAddOn[] = []): string {
  const cited: string[] = [];
  const cite = (n: string, source: string) => {
    const key = `${n}.${source}`;
    if (!cited.includes(key)) cited.push(key);
    return cited.indexOf(key) + 1;
  };
  const marked = new Marked({
    extensions: [{
      name: "addOn", level: "inline",
      start: (src) => src.indexOf("[[addon"),
      tokenizer(src) {
        const match = new RegExp(`^${ADD_ON.source}`).exec(src);
        return match ? { type: "addOn", raw: match[0], seller: match[1], id: match[2] } : undefined;
      },
      renderer: ({ seller, id }) => escape(terms(addOns, seller, id) ?? ""),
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
        const number = cite(n, source);
        return `<a class="cite" href="#${prefix}-${number}">${escape(text)}<sup>${number}</sup></a>`;
      },
    }],
    renderer: {
      html: ({ text }) => escape(text),
      link({ tokens }) { return this.parser.parseInline(tokens); },
      image: ({ text }) => escape(text),
      code: ({ text }) => `<pre>${escape(text)}</pre>`,
      table(token: Tokens.Table) { return `<div class="scroll">${Renderer.prototype.table.call(this, token)}</div>`; },
    },
  });
  const body = marked.parse(markdown, { async: false })
    // The model sometimes writes "up to" as well.
    .replace(/\bup to (<a class="cite"[^>]*>up to)/gi, "$1")
    .replace(/((?:<p>|<td[^>]*>|[.!?] )<a class="cite"[^>]*>)up to/g, "$1Up to");
  if (cited.length === 0) return body;
  const sources = cited.map((key) => key.split(".") as [string, string]);
  const used = [...new Set(sources.map(([n]) => Number(n)))];
  const which = (n: string) => (used.length > 1 ? `Search ${n}. ` : "");
  const notes = sources.map(([n, source], i) =>
    `<li id="${prefix}-${i + 1}">${escape(which(n) + referenceNote(searches[Number(n) - 1]!, source))}</li>`);
  // The query in our words, not the model's, so a misreading shows.
  const queries = used.map((n) => `<p>Search ${n}: ${escape(describe(searches[n - 1]!.query))}.</p>`);
  return `${body}<section class="references" aria-label="References">${queries.join("")}<ol>${notes.join("")}</ol></section>`;
}
