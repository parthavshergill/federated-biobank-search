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
  /** Per specimen group, in the query's order. */
  prices: { priceUsd: number; per: Terms["per"] }[];
  /** null if the price is per specimen and nobody can say how many that takes. */
  perPatientUsd: number | null;
  turnaroundDays: number;
  /** What every one of the specimens may be used for. */
  permittedUses: Terms["permittedUses"];
}

export const catalogue = (addOns: OfferedAddOn[], sites: { siteId: string; manifest: SiteManifest }[]): Catalogue => ({
  addOns,
  // A site registered before terms existed has none until it next connects.
  terms: Object.fromEntries(sites.map(({ siteId, manifest }) => [siteId, manifest.terms ?? []])),
  names: Object.fromEntries(sites.map(({ siteId, manifest }) => [siteId, manifest.name])),
});

/** Nothing if the hospital publishes no price for one of the groups, or if a group could be specimens with different terms. */
export function offer(query: Query, terms: Terms[] = []): SiteOffer | undefined {
  const found = query.specimenGroups.map(({ types }) => {
    const each = types.map((type) => terms.find((t) => t.specimenTypes.some((s) => s.code === type.code)));
    return each.every((t) => t === each[0]) ? each[0] : undefined;
  });
  if (!found.every((t) => t !== undefined)) return undefined;
  return {
    prices: found.map(({ priceUsd, per }) => ({ priceUsd, per })),
    // A price per patient covers every specimen under those terms.
    perPatientUsd: found.reduce<number | null>((sum, t, i) => {
      const times = t.per === "specimen" ? tubesPerPatient([query.specimenGroups[i]!]) : found.indexOf(t) === i ? 1 : 0;
      return sum === null || times === null ? null : sum + t.priceUsd * times;
    }, 0),
    turnaroundDays: Math.max(...found.map((t) => t.turnaroundDays)),
    permittedUses: found[0]!.permittedUses.filter((use) => found.every((t) => t.permittedUses.includes(use))),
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
