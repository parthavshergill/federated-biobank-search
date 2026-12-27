import { z } from "zod";

/** A published paper, as its record gives it. */
export interface Paper {
  pmid: string;
  title: string;
  /** Such as "Meddeb R, Pisareva E, Thierry AR." */
  authors: string;
  journal: string;
  year: string;
  abstract: string;
}

/** Finds papers. It is given search terms and nothing else, so nothing about a hospital can reach it. */
export interface Literature {
  search(terms: string, signal: AbortSignal): Promise<Paper[]>;
}

export const paperUrl = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;

const PAPERS = 6;
const WAIT_MS = 8_000;
const TRIES = 3;

const Ids = z.object({ esearchresult: z.object({ idlist: z.array(z.string().regex(/^\d{1,9}$/)) }) });
const Records = z.object({
  resultList: z.object({
    result: z.array(z.object({
      pmid: z.string().regex(/^\d{1,9}$/), title: z.string(), authorString: z.string().default(""), pubYear: z.string(), abstractText: z.string().default(""),
      journalInfo: z.object({ journal: z.object({ isoabbreviation: z.string().optional(), title: z.string().optional() }) }).optional(),
    })),
  }),
});

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Records hold a little HTML, such as headings and superscripts. */
const text = (html: string) => html
  // Without this, 10 to the power of 5 would read as 105.
  .replace(/<sup>(?=[-−\d])/g, "^")
  .replace(/<h4>(.*?)<\/h4>/g, " $1: ").replace(/<\/?[a-z][^>]*>/gi, "")
  .replace(/&(?:#(x?[\da-f]+)|(\w+));/gi, (whole, n: string | undefined, name: string) => (n ? String.fromCodePoint(Number(/^x/i.test(n) ? `0${n}` : n)) : ENTITIES[name] ?? whole))
  .replace(/\s+/g, " ").trim();

/** PubMed's own records, which come only as XML. */
function parse(xml: string): Paper[] {
  return (xml.match(/<PubmedArticle>.*?<\/PubmedArticle>/gs) ?? []).map((record) => {
    // References at the end of a record hold other papers' ids and titles.
    const article = record.split("<PubmedData>")[0]!;
    const all = (tag: string, within = article) => [...within.matchAll(new RegExp(`<${tag}(?: ([^>]*))?>(.*?)</${tag}>`, "gs"))].map(([, attributes = "", inner]) => ({ attributes, inner: inner! }));
    const one = (tag: string, within?: string) => text(all(tag, within)[0]?.inner ?? "");
    return {
      pmid: one("PMID"), title: one("ArticleTitle").replace(/\.$/, ""), journal: one("ISOAbbreviation"), year: /\d{4}/.exec(one("PubDate"))?.[0] ?? "",
      authors: all("Author").map(({ inner }) => one("CollectiveName", inner) || `${one("LastName", inner)} ${one("Initials", inner)}`.trim()).join(", "),
      abstract: all("AbstractText").map(({ attributes, inner }) => `${/Label="([^"]+)"/.exec(attributes)?.[1]?.concat(": ") ?? ""}${text(inner)}`).join(" "),
    };
  }).filter((p) => /^\d{1,9}$/.test(p.pmid) && p.abstract !== "");
}

/** PubMed, and if it is busy, Europe PMC, which holds the same records but ranks them less well. Both are public and need no key. */
export function pubmed(request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)): Literature {
  async function get(url: string, params: Record<string, string>, signal: AbortSignal): Promise<string> {
    const within = AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]);
    for (let tried = 1; ; tried++) {
      const res = await request(`${url}?${new URLSearchParams(params)}`, { signal: within });
      if (res.ok) return res.text();
      // Both services turn away the odd request when they are busy.
      if (tried === TRIES) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
      await res.body?.cancel();
      await new Promise((done) => setTimeout(done, 250 * 2 ** tried * (1 + Math.random())));
    }
  }
  async function ncbi(words: string, signal: AbortSignal): Promise<Paper[]> {
    const base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils", db = "pubmed";
    const found = await get(`${base}/esearch.fcgi`, { db, retmode: "json", sort: "relevance", retmax: String(PAPERS), term: `${words} AND hasabstract NOT retracted publication[pt]` }, signal);
    const ids = Ids.parse(JSON.parse(found)).esearchresult.idlist;
    if (ids.length === 0) return [];
    const papers = parse(await get(`${base}/efetch.fcgi`, { db, retmode: "xml", id: ids.join(",") }, signal));
    return papers.sort((a, b) => ids.indexOf(a.pmid) - ids.indexOf(b.pmid));
  }
  async function europePmc(words: string, signal: AbortSignal): Promise<Paper[]> {
    const found = await get("https://www.ebi.ac.uk/europepmc/webservices/rest/search", {
      query: `TITLE_ABS:(${words}) AND SRC:MED AND HAS_ABSTRACT:Y NOT PUB_TYPE:"Retracted Publication"`, format: "json", resultType: "core", pageSize: String(PAPERS), sort: "CITED desc",
    }, signal);
    return Records.parse(JSON.parse(found)).resultList.result.map((r) => ({
      pmid: r.pmid, title: text(r.title).replace(/\.$/, ""), authors: text(r.authorString), year: r.pubYear, abstract: text(r.abstractText),
      journal: r.journalInfo?.journal.isoabbreviation ?? r.journalInfo?.journal.title ?? "",
    }));
  }
  return {
    async search(terms, signal) {
      const words = terms.replace(/[^\p{L}\p{N}\s.+-]/gu, " ").trim();
      try { return await ncbi(words, signal); } catch (error) {
        signal.throwIfAborted();
        console.error("PubMed failed, trying Europe PMC", error);
        return europePmc(words, signal);
      }
    },
  };
}
