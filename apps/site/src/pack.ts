import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AddOns, Capability, Code, EventType, IntendedUse, LISTED_VALUES, RecordedEvent, Service, SMALLEST_COUNT, TermsList, Use, type ListedField, type NumberField } from "@fbs/contracts";
import { z } from "zod";
import { rarelyShowsTen } from "./privacy.ts";

/** Which values of a property the specimens of some types can have on record. */
const recordedValues = <const T extends string>(options: readonly T[]) => z.array(z.strictObject({
  /** These types and narrower ones. Every type that no other entry names, if left out. The first entry that fits a specimen counts. */
  specimenTypes: z.array(Code).min(1).optional(),
  /** Empty if the hospital has nowhere to record it for these types. */
  values: z.array(z.enum(options)),
  /** Every such specimen has a value on record, because the hospital's system demands one or its label for the specimen implies it. */
  always: z.boolean().default(false),
})).min(1).optional();

const measuredTypes = z.array(Code).min(1).optional();

/**
 * site.json: the per-hospital settings that sit beside mapping.sql in a site pack. After changing doesNotRecord, alwaysPermitted,
 * collectingSince, collectsOnly, recordsValues or measuresOnly, build the store again: only the build checks that they are true of the data, and the running site trusts them.
 */
export const SitePack = z.strictObject({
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
   * The specimen types and body sites that the hospital's specimen system can file something under, exactly as the mapping writes them. A question that also
   * names others gets the same noise. Without it, each of those is another look at one count. Take it from the system, never from the rows. The build checks it.
   */
  collectsOnly: z.strictObject({ specimenTypes: z.array(Code).min(1).optional(), bodySites: z.array(Code).min(1).optional() }).default({}),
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
   * For a property with a fixed list of values, the ones that the hospital's system can record for each specimen type. A question that also names
   * others, or that asks for what every such specimen has, gets the same noise as one that doesn't. Without it, each of those is another look at one count.
   * Take it from the system, such as the choices in its form, and never from the rows: a list that grew with them
   * would show when the first such specimen came in. The build checks that no row breaks it.
   */
  recordsValues: z.strictObject({
    tubeTypes: recordedValues(LISTED_VALUES.tubeTypes), preservations: recordedValues(LISTED_VALUES.preservations), tissueStatuses: recordedValues(LISTED_VALUES.tissueStatuses),
    tumorOrigins: recordedValues(LISTED_VALUES.tumorOrigins),
  } satisfies Record<ListedField, z.ZodType>).default({}),
  /**
   * For a number, the specimen types that can have one on record, narrower types included. A question that also names other types gets the same noise. As with recordsValues,
   * take it from the system, never from the rows. The build checks it.
   */
  measuresOnly: z.strictObject({
    minVolumeMl: measuredTypes, maxFreezeThawCycles: measuredTypes, maxHoursToProcessing: measuredTypes, minTumorPercent: measuredTypes,
    minRnaIntegrity: measuredTypes, minViabilityPercent: measuredTypes, minCellsMillions: measuredTypes,
  } satisfies Record<NumberField, z.ZodType>).default({}),
  /** What the hospital offers with its specimens at extra cost. Published as it stands. */
  addOns: AddOns.default([]),
  /** Prices, shipping time and permitted uses. Published as it stands. */
  terms: TermsList.default([]),
  /** Order handling, for the catalog. Published as it stands. */
  service: Service.optional(),
  /**
   * What to publish approximate stock counts for, so that people can browse without asking: each of these groups of patients, and all of them together,
   * for each of these uses and each specimen type in the terms. Without it, the hospital publishes none. Every number of patients is an ordinary question and
   * charged like one, and so is every number of specimens, again after each build, so with real data keep this short. budget is the most epsilon that one summary may cost. If it would cost more, none of it is published.
   */
  stock: z.strictObject({ cohorts: z.array(RecordedEvent).max(50), uses: z.array(IntendedUse).min(1).max(8), budget: z.number().positive().optional(),
    /**
     * The most specimens that one patient can have in stock, of any type together and of each type with its narrower ones. A type that isn't listed gets no number of specimens. More than that aren't counted, and
     * the noise on the number of specimens grows with it. Published. Take it from the collection protocol, never from the rows: it would show what one patient has.
     */
    mostPerPatient: z.strictObject({ any: z.int().min(1).max(200), types: z.array(z.strictObject({ specimenTypes: z.array(Code).min(1), specimens: z.int().min(1).max(200) })) }) }).optional(),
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
}).refine(({ synthetic, release, stock }) => !stock || (stock.budget === undefined ? synthetic : release.budget === null || stock.budget < release.budget), {
  message: "with real data, a stock summary needs a budget of its own, below the whole one, or it could leave nothing for questions",
  path: ["stock", "budget"],
});
export type SitePack = z.infer<typeof SitePack>;

export async function loadPack(dir: string): Promise<SitePack> {
  return SitePack.parse(JSON.parse(await readFile(join(dir, "site.json"), "utf8")));
}
