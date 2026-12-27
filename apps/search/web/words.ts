import type { Asked } from "./conversation.ts";

export const number = (n: number) => n.toLocaleString("en-US");
/** Hospitals add noise to every count and round it. */
export const about = (n: number) => `≈${number(n)}`;
export const usd = (n: number) => `$${number(n)}`;
export const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

export type Site = NonNullable<Asked["sites"]>["result"]["sites"][number];

/** What the researcher can order: specimens, or sets when each patient has to give several. */
export const wantsSets = ({ search }: Asked) => search.query.specimenGroups.length > 1;

/** Whether that figure is a number of patients: each gives one set, or nobody knows how many specimens they give. */
export const countsPeople = (asked: Asked) => wantsSets(asked) || asked.search.perPatient === null;

/**
 * Whether searches side by side have to be counted in patients. Two draws from each patient give twice
 * the specimens of one, so a stricter search could look like the larger supply.
 */
export const needsPeople = (perPatient: (number | null)[]) => perPatient.includes(null) || new Set(perPatient).size > 1;

/** The one figure that answers "how many can I get from this hospital". */
export function available(asked: Asked, site: Site, people = countsPeople(asked)): number | undefined {
  if (site.status !== "answered") return undefined;
  return people ? site.patients : site.specimens ?? undefined;
}

/** A sum over the hospitals that gave a count. */
export interface Total { sum: number; sites: number }
export function total(asked: Asked, read: (site: Site) => number | undefined): Total {
  const all = (asked.sites?.result.sites ?? []).map(read).filter((n) => n !== undefined);
  return { sum: all.reduce((sum, n) => sum + n, 0), sites: all.length };
}

/** One person can be a patient of two hospitals, so a total of people is "up to". */
export const amount = (t: Total, people: boolean) => `${people && t.sites > 1 ? "up to " : ""}${about(t.sum)}`;

export const waiting = (site: Site) => site.status === "waiting" || site.status === "retrying";

/** JSON with short objects kept on one line. */
export const pretty = (value: unknown) => JSON.stringify(value, null, 2)
  .replace(/\{\s+("\w+": [^\s{[,]+),\s+("\w+": (?:"[^"]*"|[^\s{[,]+))\s+\}/g, "{ $1, $2 }").replace(/\[\s+(\{[^{}]*\})\s+\]/g, "[$1]");
