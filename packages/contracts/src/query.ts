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

/** At least min and at most max, in the unit the measurement is stored in. */
const ValueRange = z.strictObject({ min: z.number().optional(), max: z.number().optional(), unit: z.string().min(1).max(30) })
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
export const Analysis = z.enum(["whole-genome-sequencing", "whole-exome-sequencing", "genotyping-array", "rna-sequencing", "proteomics"]);
export type Analysis = z.infer<typeof Analysis>;

// Steps of 5 years, plus 18 for adults. Any age at all would let someone ask many
// near-identical questions and average the noise away. The store groups 90 and over.
const Age = z.int().min(0).max(90).refine((n) => n % 5 === 0 || n === 18, { message: "ages go in steps of 5, or 18" });

/** One specimen matches if everything given here is true of it. A property the hospital didn't record doesn't match. */
export const SpecimenGroup = z.strictObject({
  /** Any of these, or a narrower type. */
  types: Codes,
  /** Taken from any of these parts of the body. */
  bodySites: Codes.optional(),
  /** Relative to the indexEvent. Same-day collections are neither before nor after. */
  timing: z.strictObject({ when: z.enum(["before", "after"]), withinDays: z.int().min(1).max(36_500).optional() }).optional(),
  /** At collection. "from" is included, "under" is not. */
  donorAge: z.strictObject({ from: Age.optional(), under: Age.optional() }).optional(),
  minVolumeMl: z.number().positive().max(1_000).optional(),
  maxFreezeThawCycles: z.int().min(0).max(100).optional(),
  maxHoursToProcessing: z.number().positive().max(1_000).optional(),
  /** All of these were already done on the specimen. */
  analyses: z.array(Analysis).min(1).max(5).optional(),
});
export type SpecimenGroup = z.infer<typeof SpecimenGroup>;

/**
 * The question a researcher asks. It is closed (unknown keys are rejected) and
 * bounded, so a hospital can review everything it could ever be asked to run.
 *
 * A patient matches if all of it is true of them, with at least one specimen in
 * every group. Every list is a set: order and repeats mean nothing.
 */
export const Query = z
  .strictObject({
    version: z.literal(2),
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

/** Every event a question mentions. */
export const eventsIn = (query: Query): RecordedEvent[] =>
  [...(query.has ?? []), ...(query.lacks ?? []), ...(query.indexEvent ? [query.indexEvent] : [])];
