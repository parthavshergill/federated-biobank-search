import type { OfferedAddOn, Query, QueryResult, SiteResult, Terms } from "@fbs/contracts";
import { Marked } from "marked";
import type { Finding } from "./evidence.ts";
import { paperUrl } from "./literature.ts";
import type { Catalogue } from "./offer.ts";
import { codeText, wording } from "./vocabulary.ts";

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

/** A finding from the literature, numbered through the conversation: [[paper.2]]. */
const PAPER = /\[\[paper\.(\d+)\]\]/;
const everyPaper = () => new RegExp(PAPER, "g");
/** Such as "Meddeb 2019". */
export const shortName = ({ paper }: Finding) => `${paper.authors.split(/\s+[A-Z]{1,4}(?=[,.]|$)/)[0] || paper.journal} ${paper.year}`;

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
/** Hospitals add noise to every count and round it. */
const about = (n: number) => `≈${count(n)}`;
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
  if (field === "patients") return about(site.patients);
  if (field === "specimens") return about(site.specimens);
  return site.availableSpecimens === null ? STATUS_WORDS["too-few"] : about(site.availableSpecimens);
}

/** Physical specimens that fit the request: what each matching patient gives, over all of them. */
export const perPatient = (query: Query) => query.specimenGroups.reduce((sum, g) => sum + (g.minDraws ?? 1), 0);

/** The text a reference stands for, or undefined if it points at nothing. */
export function resolve(searches: Search[], n: string, source: string, field: string): string | undefined {
  const search = searches[Number(n) - 1], result = search && fitting(search);
  if (!result) return undefined;
  if (source === "total") {
    // Zero from nobody is not a count.
    if (!["patients", "specimens", "available"].includes(field)) return undefined;
    if (result.total.sitesCounted === 0) return "no count";
    if (field === "patients") return `${result.total.sitesCounted > 1 ? "up to " : ""}${about(result.total.patientsUpTo)}`;
    if (field === "specimens") return about(result.total.specimens);
    const shown = result.sites.flatMap((s) => (s.status === "answered" ? [s.availableSpecimens] : []));
    return `${shown.includes(null) ? "at least " : ""}${about(shown.reduce<number>((sum, n) => sum + (n ?? 0), 0))}`;
  }
  const site = result.sites.find((s) => s.siteId === source);
  return site && siteField(site, field);
}

/** The result with only what fits the request counted as available. A stand-in until hospitals count it that way themselves. */
export function fitting({ query, result }: Search): QueryResult {
  const each = perPatient(query);
  return {
    ...result, total: { ...result.total, specimens: result.sites.reduce((sum, s) => sum + (s.status === "answered" ? s.patients * each : 0), 0) },
    sites: result.sites.map((s) => { if (s.status !== "answered") return s; const { availableByGroup: _, ...rest } = s; return { ...rest, specimens: s.patients * each, availableSpecimens: s.patients * each }; }),
  };
}

/** What is wrong with a draft, in words the model can act on. Empty when it may be shown. */
export function problems(markdown: string, searches: Search[], userText: string, published: Catalogue = NOTHING, findings: Finding[] = []): string[] {
  const found: string[] = [];
  for (const [text, n, source, field] of markdown.matchAll(every())) {
    if (resolve(searches, n!, source!, field!) === undefined) found.push(`${text} does not point at a result.`);
  }
  for (const [text, kind, seller, id] of markdown.matchAll(everyPrice())) {
    if (price(published, kind!, seller!, id!) === undefined) found.push(`${text} is not on offer.`);
  }
  for (const [text, n] of markdown.matchAll(everyPaper())) {
    if (!findings[Number(n) - 1]) found.push(`${text} does not point at a finding.`);
  }
  const rest = markdown.replace(every(), " ").replace(everyPrice(), " ").replace(everyPaper(), " ").replace(/^\s*\d+[.)]\s/gm, " ");
  if (rest.includes("[[")) found.push("A reference is malformed. The forms are [[search.hospital.field]], [[addon.seller.id]], [[terms.hospital.code]] and [[paper.number]].");
  // Names such as HER2 or COVID-19 are fine, and so is a number the researcher, a query or a paper's quote used, such as an age.
  const numbers = (text: string) => (text.match(/(?<![\w.,-])\d[\d,.]*(?![\w-])/g) ?? []).map((n) => n.replace(/[.,]+$/, "").replaceAll(",", ""));
  const bands = (s: Search) => s.result.sites.flatMap((r) => (r.status === "answered" ? (r.breakdown ?? []).map((g) => g.value.replace(/[-+]/g, " ")) : []));
  const allowed = new Set(numbers([userText, ...searches.map((s) => wording(s.query)), ...searches.flatMap(bands), ...published.addOns.map((a) => `${a.name} ${a.description}`), ...findings.map((f) => f.quote)].join("\n")));
  const loose = numbers(rest).filter((n) => !allowed.has(n));
  if (loose.length > 0) {
    found.push(`These numbers are typed out: ${[...new Set(loose)].join(", ")}. Use a reference for a hospital's figure, take a study's figure only from a finding's quote, and leave out anything you worked out yourself.`);
  }
  return found;
}

/** Why a hospital gave no count: its status and reasons as they came, with codes named. */
export function reason(site: SiteResult): string | undefined {
  if (site.status === "answered") return undefined;
  const why = site.status === "declined" && site.why ? [site.why]
    : site.status === "cannot-answer" ? [...site.missing, ...(site.codes ?? []).map((c) => `${c.why} ${codeText(c)}`)] : [];
  return [site.status, ...(why.length > 0 ? [why.join(", ")] : [])].join(": ");
}

/** Turns a checked draft into safe HTML. The model's own HTML, links and images come out as plain text. */
export function render(markdown: string, searches: Search[], published: Catalogue = NOTHING, findings: Finding[] = []): string {
  const marked = new Marked({
    extensions: [{
      name: "paper", level: "inline",
      start: (src) => src.search(PAPER),
      tokenizer(src) {
        const match = new RegExp(`^${PAPER.source}`).exec(src);
        return match ? { type: "paper", raw: match[0], n: match[1] } : undefined;
      },
      renderer({ n }) {
        const finding = findings[Number(n) - 1];
        return finding ? `<a class="paper" href="${paperUrl(finding.paper.pmid)}" target="_blank" rel="noopener">${escape(shortName(finding))}</a>` : "";
      },
    }, {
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
        return `<a class="cite" href="#s${n}-${source}">${escape(text)}</a>`;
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
