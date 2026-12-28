import { z } from "zod";
import type { Breakdown } from "./breakdown.ts";
import { AddOns } from "./add-on.ts";
import { Service } from "./service.ts";
import { TermsList } from "./terms.ts";
import { EventType } from "./query.ts";
import { SPECIMEN_FIELDS } from "./specimen-fields.ts";

/** Something a site must record before it can check a condition that needs it. */
export const Capability = z.enum([...EventType.options, "reference-range", "observation-treatment", "sex", "specimen-type", "specimen-date", ...Object.values(SPECIMEN_FIELDS).map((f) => f.needs)]);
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
  /** How it handles orders. */
  service: Service.optional(),
  dataAsOf: z.iso.date(),
});
export type SiteManifest = z.infer<typeof SiteManifest>;

/** What a site must record to split its count. If it doesn't, it still answers, without the breakdown. */
export const BREAKDOWN_NEEDS: Record<Breakdown, Capability> = {
  "specimen-type": "specimen-type", "collection-year": "specimen-date", "donor-age": "donor-age", sex: "sex",
};
