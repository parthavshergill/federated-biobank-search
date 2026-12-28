import { LABELS, tubesPerPatient, type OfferedAddOn, type Query, type SiteAnswer, type SiteManifest, type Terms } from "@fbs/contracts";
import { covers, specimenName } from "./vocabulary.ts";

/** What hospitals and the platform publish. Holds nothing about patients. */
export interface Catalogue {
  addOns: OfferedAddOn[];
  terms: Record<string, Terms[]>;
  /** Each hospital's name. */
  names: Record<string, string>;
}

/** What one hospital asks for what a query needs from each patient. */
export interface SiteOffer {
  /** Of everything that has a price. */
  perPatientUsd: number;
  /** The specimens left out of it: they have no published price, or nobody can say how many it takes. */
  unpriced: string[];
  turnaroundDays: number;
}

export const catalogue = (addOns: OfferedAddOn[], sites: { siteId: string; manifest: SiteManifest }[]): Catalogue => ({
  addOns,
  // A site registered before terms existed has none until it next connects.
  terms: Object.fromEntries(sites.map(({ siteId, manifest }) => [siteId, manifest.terms ?? []])),
  names: Object.fromEntries(sites.map(({ siteId, manifest }) => [siteId, manifest.name])),
});

/** Nothing if the hospital publishes no price for any of the specimen groups. A group that could be specimens with different terms has none. */
export function offer(query: Query, terms: Terms[] = []): SiteOffer | undefined {
  const found = query.specimenGroups.map((group) => {
    const each = group.types.map((type) => terms.find((t) => t.specimenTypes.some((s) => s.code === type.code)));
    return { group, terms: each.every((t) => t === each[0]) ? each[0] : undefined, tubes: tubesPerPatient([group]) };
  });
  const known = found.flatMap(({ terms: t, tubes }, i) => {
    if (!t) return [];
    // A price per patient covers every specimen under those terms.
    const times = t.per === "specimen" ? tubes : found.findIndex((f) => f.terms === t) === i ? 1 : 0;
    return times === null ? [] : [{ i, usd: t.priceUsd * times, days: t.turnaroundDays }];
  });
  if (known.length === 0) return undefined;
  return {
    perPatientUsd: known.reduce((sum, k) => sum + k.usd, 0),
    unpriced: [...new Set(found.filter((_, i) => !known.some((k) => k.i === i)).map(({ group }) => group.types.map((t) => specimenName(t.code)).join(" or ")))],
    turnaroundDays: Math.max(...known.map((k) => k.days)),
  };
}

/** The add-ons that fit a query, and how many of its specimens per patient each applies to, if that is known. */
export function fitting(query: Query, addOns: OfferedAddOn[]): (OfferedAddOn & { perPatient: number | null })[] {
  return addOns.flatMap((addOn) => {
    const groups = query.specimenGroups.filter((g) =>
      !(addOn.analysis && g.analyses?.includes(addOn.analysis)) &&
      (!addOn.specimenTypes || g.types.every((type) => addOn.specimenTypes!.some((wide) => covers(wide, type)))));
    return groups.length > 0 ? [{ ...addOn, perPatient: addOn.per === "specimen" ? tubesPerPatient(groups) : 1 }] : [];
  });
}

/** A breakdown as the page shows it, with a column for each hospital that gave one. */
export interface BreakdownTable {
  title: string;
  sites: string[];
  groups: { name: string; patients: (number | null)[] }[];
  /** Groups that no hospital could show. */
  hidden: number;
}

export function breakdownTable(query: Query, sites: ({ name: string } & (SiteAnswer | { status: "waiting" | "retrying" | "no-reply" }))[]): BreakdownTable | undefined {
  const by = query.breakdown;
  const given = sites.flatMap((s) => (s.status === "answered" && s.breakdown ? [{ name: s.name, groups: s.breakdown }] : []));
  if (!by || given.length === 0) return undefined;
  const label = (value: string) => (by === "specimen-type" ? specimenName(value) : value).replace(/^[a-z]/, (c) => c.toUpperCase());
  const values = [...new Set(given.flatMap((s) => s.groups.map((g) => g.value)))];
  const all = values.map((value) => ({ name: label(value), patients: given.map((s) => s.groups.find((g) => g.value === value)?.patients ?? null) }));
  const groups = all.filter((g) => g.patients.some((n) => n !== null));
  return { title: LABELS.breakdown!.values![by]!, sites: given.map((s) => s.name), groups, hidden: all.length - groups.length };
}
