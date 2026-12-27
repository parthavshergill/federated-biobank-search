import { perPatient } from "../src/answer.ts";
import type { Asked } from "./conversation.ts";

export const number = (n: number) => n.toLocaleString("en-US");
/** Hospitals add noise to every count and round it. */
export const about = (n: number) => `≈${number(n)}`;
export const usd = (n: number) => `$${number(n)}`;
export const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

export type Site = NonNullable<Asked["sites"]>["result"]["sites"][number];

/** What the researcher can order: specimens, or sets when each patient has to give several. */
export const wantsSets = ({ search }: Asked) => search.query.specimenGroups.length > 1;
export const inStockOnly = ({ search }: Asked) => search.query.specimenGroups.every((g) => g.availableNow);

/** The one figure that answers "how many can I get from this hospital". null means too few to show. */
export function available(asked: Asked, site: Site): number | null | undefined {
  if (site.status !== "answered") return undefined;
  return wantsSets(asked) ? site.patients : site.patients * perPatient(asked.search.query);
}

/** A sum over the hospitals that gave a count. One that found too few to show makes it "at least". */
export interface Total { sum: number; atLeast: boolean; sites: number }
export function total(asked: Asked, read: (site: Site) => number | null | undefined): Total {
  const all = (asked.sites?.result.sites ?? []).map(read).filter((n) => n !== undefined);
  return { sum: all.reduce<number>((sum, n) => sum + (n ?? 0), 0), atLeast: all.includes(null), sites: all.length };
}

/** One person can be a patient of two hospitals, so a total of people is "up to". */
export const amount = (t: Total, people: boolean) => `${t.atLeast ? "at least " : people && t.sites > 1 ? "up to " : ""}${about(t.sum)}`;

export const waiting = (site: Site) => site.status === "waiting" || site.status === "retrying";

/** JSON with short objects kept on one line. */
export const pretty = (value: unknown) => JSON.stringify(value, null, 2)
  .replace(/\{\s+("\w+": [^\s{[,]+),\s+("\w+": (?:"[^"]*"|[^\s{[,]+))\s+\}/g, "{ $1, $2 }").replace(/\[\s+(\{[^{}]*\})\s+\]/g, "[$1]");
