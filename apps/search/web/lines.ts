import type { AddOnPick, Want } from "../src/order.ts";
import { within } from "../src/view.ts";
import type { Asked, Entry } from "./conversation.ts";

/** Something the researcher did to the request, after so many questions. */
export interface Act {
  /** The question it was on. */
  of: string;
  at: number;
  /** The search they picked there, or the last one they made by changing a query. */
  search: number | "newest";
  /** Takes it out of the request instead. */
  remove?: true;
}

/** A search in the request card. */
export interface Requested { asked: Asked; want: Want; /** The question whose answer put it there, if one did. */ from?: string }

const counted = ({ sites }: Asked) => sites?.result.complete === true && sites.result.total.sitesCounted > 0;

/** The searches a page names, in order. In a funnel the last one is where it leads. */
const restsOn = ({ view }: Entry) => (view?.pieces ?? []).flatMap(({ type, props }) => {
  const { search, searches = [] } = props as { search?: number; searches?: number[] };
  return search ? [search] : type === "Funnel" ? searches.toReversed() : searches;
});

/** Everything asked under a question, the steps of its funnels included. */
export const askedIn = (entry: Entry) => [...entry.asked, ...[...entry.funnel.values()].flat()];
/** The search a question leads to: what the assistant suggests, then the first on the page with a count. */
export function baseOf(entry: Entry): Asked | undefined {
  const planned = entry.asked.filter((a) => !a.change);
  return planned.find((a) => a.search.number === entry.answer?.suggested) ?? restsOn(entry).map((n) => planned.find((a) => a.search.number === n && counted(a))).find(Boolean) ?? planned[0];
}
const newest = (entry: Entry) => entry.asked.findLast((a) => a.change);
/** The search whose fields a question shows. */
export function chosenIn(entry: Entry, acts: Act[]): Asked | undefined {
  const last = acts.findLast((a) => a.of === entry.key && !a.remove);
  return (typeof last?.search === "number" ? askedIn(entry).find((a) => a.search.number === last.search) : undefined) ?? newest(entry) ?? baseOf(entry);
}

/** Whether two searches are ways to get the same patients, so that a request has one or the other. */
const instead = (entry: Entry, a: Asked, b: Asked) => {
  const [m, n] = [a.search.number, b.search.number], options = entry.answer?.options.map((o) => o.search) ?? [];
  return (options.includes(m) && options.includes(n)) || within(a.search.query, b.search.query) || within(b.search.query, a.search.query);
};

/** The add-ons that the assistant last put in the request, with the question it did so for. */
export const addOnsOf = (entries: Entry[]): { of: string; picks: AddOnPick[] } => {
  const entry = entries.findLast((e) => e.answer?.request?.addOns);
  return { of: entry?.key ?? "", picks: entry?.answer?.request?.addOns ?? [] };
};

/** The request as the conversation leaves it: what the assistant last put in it, with every later choice of the researcher. */
export function linesOf(entries: Entry[], acts: Act[], /** The hospital to start with, if its storefront led here. */ from?: string): Requested[] {
  const all = new Map(entries.flatMap(askedIn).map((a) => [a.search.number, a]));
  let lines: Requested[] = [];
  for (const [i, entry] of entries.entries()) {
    const base = baseOf(entry), given = (entry.answer?.request?.lines ?? []).flatMap(({ search, want }) => { const asked = all.get(search); return asked ? [{ asked, want, from: entry.key }] : []; });
    if (given.length > 0) lines = given;
    // A side question, such as whether blood would do, leaves the request alone.
    else if (lines.length === 0 && (entry.direct || entry.answer) && base && counted(base)) lines = [{ asked: base, want: { patients: null, hospitals: from ? [from] : [], evenly: false } }];
    for (const act of acts.filter((a) => a.at === i + 1)) {
      const on = entries.find((e) => e.key === act.of), asked = act.search === "newest" ? on && newest(on) : all.get(act.search);
      if (!asked || !on) continue;
      if (act.remove) { lines = lines.filter((l) => l.asked !== asked); continue; }
      if (!counted(asked) || lines.some((l) => l.asked === asked)) continue;
      // A query changed by hand stands in for the one it came from.
      const at = lines.findIndex((l) => instead(on, l.asked, asked)), place = at < 0 && (asked.change || lines.length === 0) ? 0 : at;
      if (place < 0) lines = [...lines, { asked, want: { patients: null, hospitals: [], evenly: false } }];
      else lines = lines.toSpliced(place, 1, { asked, want: lines[place]?.want ?? { patients: null, hospitals: [], evenly: false } });
    }
  }
  return lines;
}
