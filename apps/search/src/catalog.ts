import { ANY_SPECIMEN, breakdownGroups, VOCABULARY, type AddOn, type Code, type RecordedEvent, type Service, type SiteManifest, type SiteStock, type Stock } from "@fbs/contracts";
import type { HubClient } from "./hub-client.ts";

/** One biobank as the catalog shows it. Everything here was published in advance, so browsing asks no hospital anything. */
export interface Biobank extends Pick<SiteManifest, "name" | "dataAsOf" | "addOns" | "terms"> {
  siteId: string;
  service?: Service | undefined;
  /** Missing until the hospital publishes its stock. */
  stock?: Omit<Stock, "breakdowns"> & { breakdowns: (Stock["breakdowns"][number] & { groups: string[] })[] };
}

export interface Catalog {
  biobanks: Biobank[];
  /** What the platform itself offers for any biobank's specimens. */
  addOns: AddOn[];
  anySpecimen: Code;
  /** Official names of the codes in it, by code. */
  names: Record<string, string>;
}

export async function catalog(hub: HubClient): Promise<Catalog> {
  const [sites, stocks, offered] = await Promise.all([hub.sites(), hub.stock(), hub.addOns()]);
  const stockOf = new Map<string, SiteStock["stock"]>(stocks.map((s) => [s.siteId, s.stock]));
  const biobanks = sites.map(({ siteId, manifest: { name, dataAsOf, addOns = [], terms = [], service } }): Biobank => {
    const stock = stockOf.get(siteId);
    return {
      siteId, name, dataAsOf, addOns, terms, ...(service && { service }),
      ...(stock && { stock: { ...stock, breakdowns: stock.breakdowns.map((b) => ({ ...b, groups: breakdownGroups(b.by, stock.dataAsOf) })) } }),
    };
  });
  const events = biobanks.flatMap((b) => b.stock?.cohorts.flatMap((c) => c.event ?? []) ?? []) as RecordedEvent[];
  const used = new Set([
    ...events.flatMap((e) => e.codes), ...biobanks.flatMap((b) => [...(b.stock?.specimenTypes ?? []), ...b.terms.flatMap((t) => t.specimenTypes)]),
  ].map((c) => c.code));
  return {
    biobanks, anySpecimen: ANY_SPECIMEN,
    addOns: offered.filter((a) => a.siteId === null).map(({ siteId: _, offeredBy: _by, ...addOn }) => addOn),
    names: Object.fromEntries(VOCABULARY.filter((c) => used.has(c.code)).map((c) => [c.code, c.name])),
  };
}
