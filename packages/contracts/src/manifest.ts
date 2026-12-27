import { z } from "zod";
import type { Breakdown } from "./breakdown.ts";
import { AddOns } from "./add-on.ts";
import { TermsList } from "./terms.ts";
import { eventsIn, EventType, type Query } from "./query.ts";

/** Something a site must record before it can answer a question that needs it. */
export const Capability = z.enum([
  ...EventType.options, "sex", "donor-age", "specimen-type", "specimen-date", "body-site",
  "volume", "freeze-thaw-cycles", "hours-to-processing", "analyses",
]);
export type Capability = z.infer<typeof Capability>;

/** What a site tells the hub about itself. Contains no patient data. */
export const SiteManifest = z.strictObject({
  contractVersion: z.literal(2),
  name: z.string().min(1).max(100),
  capabilities: z.array(Capability),
  /** What the hospital offers at extra cost. */
  addOns: AddOns,
  /** Prices, shipping time and permitted uses for its specimens. */
  terms: TermsList,
  dataAsOf: z.iso.date(),
});
export type SiteManifest = z.infer<typeof SiteManifest>;

/** What a site must record to split its count. If it doesn't, it still answers, without the breakdown. */
export const BREAKDOWN_NEEDS: Record<Breakdown, Capability> = {
  "specimen-type": "specimen-type", "collection-year": "specimen-date", "donor-age": "donor-age", sex: "sex",
};

export function missingCapabilities(query: Query, has: readonly Capability[]): Capability[] {
  const needs = new Set<Capability>(["specimen-type", ...eventsIn(query).map((e) => e.type)]);
  if (query.sex) needs.add("sex");
  for (const group of query.specimenGroups) {
    if (group.timing || group.minDraws !== undefined) needs.add("specimen-date");
    if (group.donorAge) needs.add("donor-age");
    if (group.bodySites) needs.add("body-site");
    if (group.minVolumeMl !== undefined || group.minTotalVolumeMl !== undefined) needs.add("volume");
    if (group.maxFreezeThawCycles !== undefined) needs.add("freeze-thaw-cycles");
    if (group.maxHoursToProcessing !== undefined) needs.add("hours-to-processing");
    if (group.analyses) needs.add("analyses");
  }
  return [...needs].filter((n) => !has.includes(n));
}
