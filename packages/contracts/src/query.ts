import { z } from "zod";
import { Breakdown } from "./breakdown.ts";
import { Codes } from "./code.ts";
import { oneOf, specimenFields } from "./specimen-fields.ts";

/** The kinds of thing a record can say happened to a patient. Each is one OMOP table. */
export const EventType = z.enum(["diagnosis", "treatment", "procedure", "measurement", "observation"]);
export type EventType = z.infer<typeof EventType>;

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

const event = {
  type: EventType,
  /** Any of these, or a narrower one. */
  codes: Codes,
  value: ValueRange.optional(),
  result: z.enum(["positive", "negative", "above-normal", "below-normal"]).optional()
    .describe("above-normal and below-normal are for numbers: outside the normal range that the laboratory reported with the result."),
  onTreatment: Codes.optional().describe("For an observation such as a response or a progression: it was recorded about any of these treatments, or a narrower one."),
};
const makesSense = (e: { type: EventType; value?: unknown; result?: unknown; onTreatment?: unknown }) =>
  (e.type === "measurement" || (e.value === undefined && e.result === undefined)) && !(e.value && (e.result === "above-normal" || e.result === "below-normal")) && (e.type === "observation" || e.onTreatment === undefined);
const NO_SENSE = { message: "only a measurement has a value or a result, not a value together with above-normal or below-normal, and only an observation has onTreatment" };

/** Something on record about a patient, whenever it was. */
export const RecordedEvent = z.strictObject(event).refine(makesSense, NO_SENSE);
export type RecordedEvent = z.infer<typeof RecordedEvent>;

/**
 * When something was, relative to an event of the same patient. Nothing is before, after or around an event the patient
 * doesn't have. The same day is neither before nor after, but it is around.
 */
export const Timing = z.strictObject({
  when: z.enum(["before", "after", "around"]).describe("around means on either side, the same day included. It needs withinDays."),
  event: RecordedEvent,
  occurrence: z.enum(["last", "any"]).optional().describe("Which one, if there are several. The first if left out. With several codes, the first or last of any of them."),
  withinDays: oneOf(1, 3, 7, 14, 30, 60, 90, 180, 365, 730, 1095, 1825).optional().describe("At most this many days apart."),
  atLeastDays: oneOf(7, 14, 30, 60, 90, 180, 365, 730, 1095, 1825).optional().describe("At least this many days apart. With withinDays, a window that starts and ends some time away from the event."),
}).refine((t) => t.when !== "around" || t.withinDays !== undefined, { message: "around needs withinDays", path: ["withinDays"] })
  .refine((t) => t.atLeastDays === undefined || (t.when !== "around" && t.atLeastDays < (t.withinDays ?? Infinity)), { message: "atLeastDays needs before or after, and must be less than withinDays", path: ["atLeastDays"] });
export type Timing = z.infer<typeof Timing>;

/** An event that can also be placed around another one. */
export const TimedEvent = z.strictObject({ ...event, timing: Timing.optional() }).refine(makesSense, NO_SENSE);
export type TimedEvent = z.infer<typeof TimedEvent>;

/**
 * One specimen matches if everything given here is true of it and it is in stock: something is left of it, as of
 * the hospital's last data load. A property the hospital didn't record doesn't match.
 */
export const SpecimenGroup = z.strictObject({
  /** Any of these, or a narrower type. */
  types: Codes,
  ...specimenFields,
  /** When it was collected. */
  timing: Timing.optional(),
  /** All of a patient's specimens in this group together. Ones with no recorded volume add nothing. */
  minTotalVolumeMl: oneOf(0.5, 1, 2, 5, 10, 20).optional(),
  /** Separate specimens needed from each patient, such as two tubes for one assay. One if left out, or one per draw. */
  tubes: oneOf(2, 3, 4, 5, 6, 8, 10).optional(),
  /** On how many different days the patient's specimens in this group were collected, at least. One specimen from each is needed. */
  minDraws: oneOf(2, 3, 4, 5, 6).optional(),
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
    version: z.literal(5),
    /**
     * Only specimens that may be used for all of these count. There is no default, so nobody searches
     * without saying what for.
     */
    intendedUse: z.array(Use).min(1).max(4)
      .refine((uses) => uses.includes("academic-research") !== uses.includes("commercial-research"), { message: "needs either academic-research or commercial-research, not both" }),
    sex: z.enum(["female", "male"]).optional(),
    /** Every one of these is on record. */
    has: z.array(TimedEvent).min(1).max(5).optional(),
    /** At least one event of each list is on record. */
    hasAnyOf: z.array(z.array(TimedEvent).min(2).max(5)).min(1).max(3).optional(),
    /** None of these is on record, which doesn't prove it never happened. With a timing, none at that time, so someone who never had the event it refers to counts too. */
    lacks: z.array(TimedEvent).min(1).max(5).optional(),
    specimenGroups: z.array(SpecimenGroup).min(1).max(4),
    /**
     * All the specimens a patient gives were collected on one day, such as tissue and blood from one visit. minTotalVolumeMl is
     * then what the group's specimens from that one day add up to.
     */
    sameDay: z.literal(true).optional(),
    /** Also split the patients this way. It never changes who matches. */
    breakdown: Breakdown.optional(),
  })
  .refine((q) => !q.sameDay || q.specimenGroups.every((g) => g.minDraws === undefined), { message: "several draws can't be on the same day", path: ["sameDay"] });
export type Query = z.infer<typeof Query>;

/** Every event a question names, those that others are placed around included. */
export const eventsIn = ({ has = [], hasAnyOf = [], lacks = [], specimenGroups }: Query): RecordedEvent[] =>
  [...[...has, ...hasAnyOf.flat(), ...lacks].flatMap(({ timing, ...e }) => [e, ...(timing ? [timing.event] : [])]), ...specimenGroups.flatMap((g) => (g.timing ? [g.timing.event] : []))];
