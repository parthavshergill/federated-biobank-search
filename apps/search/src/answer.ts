import { STATUS_LABELS, WHY_LABELS, type OfferedAddOn, type Query, type QueryResult, type SiteResult, type Terms } from "@fbs/contracts";
import { Marked } from "marked";
import type { Finding } from "./evidence.ts";
import { paperUrl } from "./literature.ts";
import { offer, type Catalogue } from "./offer.ts";
import { costText, sum, type Bill } from "./order.ts";
import { digits } from "./view.ts";
import { codeName, labelAt, wording } from "./vocabulary.ts";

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

/** The request on the page or one of its lines: [[request.cost]], [[request.2.cost]], [[request.patients]], [[request.2.patients]] and [[request.addons]]. */
const COST = /\[\[request(?:\.(\d))?\.(cost|patients|addons)\]\]/;
const everyCost = () => new RegExp(COST, "g");
function cost(bill: Bill | undefined, line: string | undefined, field: string): string | undefined {
  if (!bill?.lines.length) return undefined;
  if (field === "addons") return !line && bill.addOns.length > 0 ? costText(sum(bill.addOns)) : undefined;
  const at = Number(line) - 1;
  if (field === "patients") { const n = line ? bill.patients[at] : bill.patients.reduce((all, p) => all + p, 0); return n === undefined ? undefined : count(n); }
  return !line ? costText(bill) : bill.lines[at] && costText(sum(bill.lines[at]));
}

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
  indeterminate: "indeterminate", declined: "declined", failed: "failed",
};

function siteField(site: SiteResult, field: string): string | undefined {
  if (field === "name") return site.name;
  if (!["patients", "specimens", "date"].includes(field)) return undefined;
  if (field === "date" && "dataAsOf" in site) return date(site.dataAsOf);
  if (field === "date" && site.status === "indeterminate" && site.upTo) return date(site.upTo.dataAsOf);
  const counts = site.status === "answered" ? site : site.status === "indeterminate" ? site.upTo : null;
  if (!counts) return STATUS_WORDS[site.status as keyof typeof STATUS_WORDS];
  const n = counts[field as "patients" | "specimens"];
  return n === null ? undefined : `${site.status === "answered" ? "" : "up to "}${about(n)}`;
}

/** The text a reference stands for, or undefined if it points at nothing. */
export function resolve(searches: Search[], n: string, source: string, field: string, published: Catalogue = NOTHING): string | undefined {
  const { result, query } = searches[Number(n) - 1] ?? {};
  if (!result || !query) return undefined;
  if (field === "price") {
    const asked = offer(query, published.terms[source]);
    return asked ? `${costText({ usd: asked.perPatientUsd, unpriced: asked.unpriced })} per patient, about ${asked.turnaroundDays} days` : published.names[source] && "a price on request";
  }
  if (source === "total") {
    // Zero from nobody is not a count.
    if (!["patients", "specimens"].includes(field)) return undefined;
    if (result.total.sitesCounted === 0) return "no count";
    if (field === "specimens") return result.total.specimens === null ? undefined : about(result.total.specimens);
    return `${result.total.sitesCounted > 1 ? "up to " : ""}${about(result.total.patientsUpTo)}`;
  }
  const site = result.sites.find((s) => s.siteId === source);
  return site && siteField(site, field);
}

/** What is wrong with a draft, in words the model can act on. Empty when it may be shown. */
export function problems(markdown: string, searches: Search[], userText: string, published: Catalogue = NOTHING, findings: Finding[] = [], bill?: Bill): string[] {
  const found: string[] = [];
  for (const [text, n, source, field] of markdown.matchAll(every())) {
    if (resolve(searches, n!, source!, field!, published) === undefined) found.push(`${text} does not point at a result.`);
  }
  for (const [text, kind, seller, id] of markdown.matchAll(everyPrice())) {
    if (price(published, kind!, seller!, id!) === undefined) found.push(`${text} is not on offer.`);
  }
  for (const [text, line, field] of markdown.matchAll(everyCost())) {
    if (cost(bill, line, field!) === undefined) found.push(`${text} stands for nothing. Put the search, or for .addons the add-on, in "request" of this message.`);
  }
  for (const [text, n] of markdown.matchAll(everyPaper())) {
    if (!findings[Number(n) - 1]) found.push(`${text} does not point at a finding.`);
  }
  const rest = markdown.replace(every(), " ").replace(everyPrice(), " ").replace(everyPaper(), " ").replace(everyCost(), " ").replace(/^\s*\d+[.)]\s/gm, " ");
  if (rest.includes("[[")) found.push("A reference is malformed. The forms are [[search.hospital.field]], [[addon.seller.id]], [[terms.hospital.code]], [[request.cost]], [[request.patients]], [[request.addons]] and [[paper.number]].");
  // Names such as HER2 or COVID-19 are fine, and so is a number the researcher, a query or a paper's quote used, such as an age.
  const numbers = (text: string) => (text.match(/(?<![\w.,-])\d[\d,.]*(?![\w-])/g) ?? []).map((n) => n.replace(/[.,]+$/, "").replaceAll(",", ""));
  const bands = (s: Search) => s.result.sites.flatMap((r) => (r.status === "answered" ? (r.breakdown ?? []).map((g) => g.value.replace(/[-+]/g, " ")) : []));
  const allowed = new Set(numbers([userText, ...searches.map((s) => wording(s.query)), ...searches.flatMap(bands), ...published.addOns.map((a) => `${a.name} ${a.description}`), ...findings.map((f) => f.quote)].join("\n")));
  // Code worked out how the request is divided, such as 50 for half of 100.
  if (bill) for (const n of [...bill.patients, bill.patients.reduce((all, p) => all + p, 0)]) allowed.add(String(n));
  const loose = numbers(rest).filter((n) => !allowed.has(n));
  if (loose.length > 0) {
    found.push(`These numbers are typed out: ${[...new Set(loose)].join(", ")}. Use a reference for a hospital's figure, take a study's figure only from a finding's quote, and leave out anything you worked out yourself.`);
  }
  const said = /\b(?:hundreds?|thousands?|millions?|dozens?|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|percent|per cent|twice|half of|(?:two|three|four|five|ten) times)\b/i.exec(rest)?.[0];
  if (said && !allowed.has(digits(said)) && !new RegExp(`\\b${said}\\b`, "i").test(userText)) found.push(`"${said}" is a figure in words. Use a reference.`);
  return found;
}

const MOST_NAMED = 2;
/** Why a hospital gave no count: its status, and what it couldn't check. */
export function reason(site: SiteResult): string | undefined {
  if (site.status === "answered") return undefined;
  const why = site.status === "declined" && site.why ? [WHY_LABELS[site.why]] : [];
  if (site.status === "indeterminate") for (const cause of new Set(site.undetermined.map((u) => u.why))) {
    const names = [...new Set(site.undetermined.filter((u) => u.why === cause).map((u) => (u.code && codeName(u.code)) ?? labelAt(u.path).toLowerCase()))];
    const more = names.length - MOST_NAMED;
    why.push(`${names.slice(0, MOST_NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""} ${WHY_LABELS[cause]}`);
  }
  return [STATUS_LABELS[site.status], ...(why.length > 0 ? [why.join(". ")] : [])].join(": ");
}

/** Turns a checked draft into safe HTML. The model's own HTML, links and images come out as plain text. */
export function render(markdown: string, searches: Search[], published: Catalogue = NOTHING, findings: Finding[] = [], bill?: Bill): string {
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
      name: "cost", level: "inline",
      start: (src) => src.search(COST),
      tokenizer(src) {
        const match = new RegExp(`^${COST.source}`).exec(src);
        return match ? { type: "cost", raw: match[0], line: match[1], field: match[2] } : undefined;
      },
      renderer: ({ line, field }) => escape(cost(bill, line, field) ?? ""),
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
        const text = resolve(searches, n, source, field, published);
        if (text === undefined) return "";
        if (field === "name" || field === "price") return escape(text);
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
