import { z } from "zod";
import { Breakdown } from "./breakdown.ts";

/** A standard medical code. Local hospital codes never appear in a question. */
export const Code = z.strictObject({
  system: z.enum(["SNOMED", "LOINC", "RxNorm"]),
  code: z.string().regex(/^[0-9]{1,18}(-[0-9])?$/),
});
export type Code = z.infer<typeof Code>;

const Codes = z.array(Code).min(1).max(20);

/** The kinds of thing a record can say happened to a patient. Each is one OMOP table. */
export const EventType = z.enum(["diagnosis", "treatment", "procedure", "measurement", "observation"]);
export type EventType = z.infer<typeof EventType>;

// Every limit in a question comes from a short list or goes in steps. With free numbers,
// someone could ask for 0.0001 mL, 0.0002 mL and so on: the same specimens each time, but a
// different question with new noise, which averages away.
const oneOf = <const T extends readonly number[]>(...values: T) => z.literal(values);
const LabValue = z.number().min(0.1).max(10_000)
  .refine((n) => Number(n.toPrecision(2)) === n, { message: "lab values go to two significant digits, such as 6.5 or 130" });

/**
 * What specimens may be used for. A patient agrees to some of these, a hospital publishes which it
 * offers for each specimen type, and a question names the ones it needs.
 */
export const Use = z.enum(["academic-research", "commercial-research", "genetic-research", "ai-training"]);
export type Use = z.infer<typeof Use>;

/** At least min and at most max, in the unit the measurement is stored in. */
const ValueRange = z.strictObject({ min: LabValue.optional(), max: LabValue.optional(), unit: z.string().min(1).max(30) })
  .refine((v) => v.min !== undefined || v.max !== undefined, { message: "needs min or max" });

/** Something on record with any listed code, or a narrower one. */
export const RecordedEvent = z.strictObject({
  type: EventType,
  codes: Codes,
  value: ValueRange.optional(),
  result: z.enum(["positive", "negative"]).optional(),
}).refine((e) => e.type === "measurement" || (!e.value && !e.result), { message: "only a measurement has a value or a result" });
export type RecordedEvent = z.infer<typeof RecordedEvent>;

/** Analyses that may already have been run on a specimen. */
export const Analysis = z.enum(["whole-genome-sequencing", "whole-exome-sequencing", "genotyping-array", "targeted-sequencing", "dna-methylation", "rna-sequencing", "single-cell-rna-sequencing", "proteomics", "metabolomics"]);
export type Analysis = z.infer<typeof Analysis>;

// Steps of 5 years, plus 18 for adults. The store groups 90 and over.
const Age = z.int().min(0).max(90).refine((n) => n % 5 === 0 || n === 18, { message: "ages go in steps of 5, or 18" });

/**
 * One specimen matches if everything given here is true of it and it is in stock: something is left of it, as of
 * the hospital's last data load. A property the hospital didn't record doesn't match.
 */
export const SpecimenGroup = z.strictObject({
  /** Any of these, or a narrower type. */
  types: Codes,
  /** Taken from any of these parts of the body. */
  bodySites: Codes.optional(),
  /** Relative to the indexEvent. Same-day collections are neither before nor after. */
  timing: z.strictObject({ when: z.enum(["before", "after"]), withinDays: oneOf(7, 14, 30, 60, 90, 180, 365, 730, 1825).optional() }).optional(),
  /** At collection. "from" is included, "under" is not. */
  donorAge: z.strictObject({ from: Age.optional(), under: Age.optional() }).optional(),
  minVolumeMl: oneOf(0.1, 0.25, 0.5, 1, 2, 5, 10).optional(),
  maxFreezeThawCycles: oneOf(0, 1, 2, 3, 4, 5).optional(),
  maxHoursToProcessing: oneOf(1, 2, 4, 8, 24, 48, 72).optional(),
  /** All of a patient's specimens in this group together. Ones with no recorded volume add nothing. */
  minTotalVolumeMl: oneOf(0.5, 1, 2, 5, 10, 20).optional(),
  /** Separate specimens needed from each patient, such as two tubes for one assay. One if left out, or one per draw. */
  tubes: oneOf(2, 3, 4, 5, 6, 8, 10).optional(),
  /** On how many different days the patient's specimens in this group were collected, at least. One specimen from each is needed. */
  minDraws: oneOf(2, 3, 4, 5, 6).optional(),
  /** All of these were already done on the specimen. */
  analyses: z.array(Analysis).min(1).max(5).optional(),
});
export type SpecimenGroup = z.infer<typeof SpecimenGroup>;

/** How many specimens each patient has to give for a group. */
export const tubesFor = ({ tubes, minDraws }: SpecimenGroup): number => Math.max(tubes ?? 1, minDraws ?? 1);
/** The same for several groups. null if one asks for a total volume, because how many tubes that takes differs per patient. */
export const tubesPerPatient = (groups: SpecimenGroup[]): number | null =>
  groups.some((g) => g.minTotalVolumeMl !== undefined) ? null : groups.reduce((sum, g) => sum + tubesFor(g), 0);

/**
 * The question a researcher asks. It is closed (unknown keys are rejected) and
 * bounded, so a hospital can review everything it could ever be asked to run.
 *
 * A patient matches if all of it is true of them, and they have enough specimens for
 * every group at once: a specimen that fits two groups fills only one place. Draws and total
 * volume are checked for each group on its own, over all of its specimens. Order means
 * nothing in any list, nor do repeats, except that a repeated specimen group needs specimens of its own.
 */
export const Query = z
  .strictObject({
    version: z.literal(4),
    /**
     * Only specimens that may be used for all of these count. There is no default, so nobody searches
     * without saying what for.
     */
    intendedUse: z.array(Use).min(1).max(4)
      .refine((uses) => uses.includes("academic-research") !== uses.includes("commercial-research"), { message: "needs either academic-research or commercial-research, not both" }),
    sex: z.enum(["female", "male"]).optional(),
    /** Every one of these is on record. */
    has: z.array(RecordedEvent).min(1).max(5).optional(),
    /** None of these is on record, which doesn't prove it never happened. */
    lacks: z.array(RecordedEvent).min(1).max(5).optional(),
    /** The patient must have this. "before" and "after" refer to the first time. */
    indexEvent: RecordedEvent.optional(),
    specimenGroups: z.array(SpecimenGroup).min(1).max(4),
    /** Also split the patients this way. It never changes who matches. */
    breakdown: Breakdown.optional(),
  })
  .refine((q) => q.indexEvent !== undefined || q.specimenGroups.every((g) => !g.timing), {
    message: "specimen timing needs an indexEvent",
    path: ["indexEvent"],
  });
export type Query = z.infer<typeof Query>;
