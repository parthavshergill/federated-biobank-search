import { z } from "zod";
import { Code } from "./code.ts";

const Percent = z.int().min(0).max(100);
const Days = z.int().nonnegative();
const Line = z.string().min(1).max(60);

/**
 * How a hospital handles orders. Typed in by hand from its own reports, never worked out from the store: the release gate doesn't
 * see any of this, and new patients and follow-up do come from patients, so those have to be rounded.
 */
export const Service = z.strictObject({
  /** The figures are made up, so whoever shows them has to say so. */
  sample: z.boolean(),
  /** What comes before and after the preparation time in the hospital's terms. */
  reviewDays: Days,
  agreementDays: Days,
  transitDays: Days,
  /** How much earlier or later than all of that together most orders arrive. */
  arrivalSpreadDays: z.strictObject({ earlier: Days, later: Days }),
  firstReplyDays: Days,
  /** Requests decided in the last 12 months. */
  requests: z.strictObject({ approved: Days, approvedWithChanges: Days, declined: Days }),
  /** Of the specimens delivered, how many passed the buyer's checks. */
  passedChecksPercent: Percent,
  accreditations: z.array(z.strictObject({ name: Line, until: z.iso.date().optional() })).max(10),
  minimumOrder: z.int().positive(),
  coldChain: z.strictObject({
    /** The usual temperature in °C at each step. Each specimen type is in one entry at most. */
    temperatures: z.array(z.strictObject({ specimenTypes: z.array(Code).min(1), collect: z.number(), process: z.number(), store: z.number(), ship: z.number() })).min(1).max(20),
    /** Shipments that stayed at the right temperature. */
    inRangePercent: Percent,
    medianHoursToProcessing: z.number().positive().optional(),
    backupPowerHours: Days,
    logger: Line,
    shipsOn: z.array(Line).min(1).max(5),
  }),
  shipsAbroad: Line,
  /** To the nearest 5. */
  newPatientsPerMonth: z.int().nonnegative().multipleOf(5),
  /** To one decimal. */
  medianFollowUpYears: z.number().nonnegative().multipleOf(0.1),
  pathologyReview: Line,
  ethicsApproval: Line,
});
export type Service = z.infer<typeof Service>;
