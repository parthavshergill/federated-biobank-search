import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AddOns, Capability, Code, EventType, LISTED_VALUES, SMALLEST_COUNT, TermsList, Use, type ListedField } from "@fbs/contracts";
import { z } from "zod";
import { rarelyShowsTen } from "./privacy.ts";

/**
 * site.json: the per-hospital settings that sit beside mapping.sql in a site pack. After changing doesNotRecord, alwaysPermitted,
 * collectingSince or recordsValues, build the store again: only the build checks that they are true of the data, and the running site trusts them.
 */
const SitePack = z.strictObject({
  siteId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.string().min(1),
  capabilities: z.array(Capability),
  /**
   * For a hospital that records only some of a kind, such as only cancer among
   * diagnoses. A question about any other code gets "indeterminate", not a misleading "too few".
   */
  recordsOnly: z.partialRecord(EventType, z.array(Code).min(1)).default({}),
  /** Codes finer than the hospital's own, such as a cancer's cell type where only the organ is coded. Same answer, with the count for the closest wider code as an upper limit. */
  doesNotRecord: z.partialRecord(EventType, z.array(Code).min(1)).default({}),
  /**
   * Uses that every patient here who allows anything also allows, because one agreement covers them. The build
   * checks it. Naming one can't change a count, so a question gets the same noise with it or without.
   */
  alwaysPermitted: z.array(Use).default([]),
  /**
   * The year of the hospital's first specimen, or an earlier one. The build checks it. A question that asks for specimens
   * from before that gets the same noise as one with no limit. Without it, each such year is another look at one count.
   */
  collectingSince: z.int().min(1900).max(2100).optional(),
  /**
   * For a property with a fixed list of values, the ones that the hospital's records use at all. The build checks it. Naming another one
   * in a question adds no specimens, so it gets the same noise. Without it, each such value is another look at one count.
   */
  recordsValues: z.partialRecord(z.enum(Object.keys(LISTED_VALUES) as [ListedField]), z.array(z.string()).min(1)).default({}),
  /** What the hospital offers with its specimens at extra cost. Published as it stands. */
  addOns: AddOns.default([]),
  /** Prices, shipping time and permitted uses. Published as it stands. */
  terms: TermsList.default([]),
  /**
   * True only if every patient in the store is made up. The site then sends the hub
   * a trace of how it worked on each question, which a real hospital must never do.
   */
  synthetic: z.boolean().default(false),
  release: z.strictObject({
    /** Privacy per count: smaller means more noise. At 0.5, 95 in 100 patient counts are within 6. */
    epsilon: z.number().positive().max(1),
    /** A noisy patient count below this is reported as "too few". */
    minCount: z.int().min(SMALLEST_COUNT),
    /** Total epsilon this hospital will ever spend. null means no limit, for synthetic data only. */
    budget: z.number().positive().nullable(),
  }).refine(({ epsilon, minCount }) => rarelyShowsTen(epsilon, minCount), {
    message: "minCount is too low for this epsilon: a group of 10 would be shown more than 1 time in 100",
    path: ["minCount"],
  }),
}).refine(({ synthetic, release }) => synthetic || release.budget !== null, {
  message: "real data needs a privacy budget",
  path: ["release", "budget"],
});
export type SitePack = z.infer<typeof SitePack>;

export async function loadPack(dir: string): Promise<SitePack> {
  return SitePack.parse(JSON.parse(await readFile(join(dir, "site.json"), "utf8")));
}
