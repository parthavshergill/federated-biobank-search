import { z } from "zod";
import { SMALLEST_COUNT } from "./answer.ts";
import { Breakdown } from "./breakdown.ts";
import { Code } from "./code.ts";
import { Query, RecordedEvent } from "./query.ts";
import { VOCABULARY } from "./vocabulary.ts";

/** As the release gate gives them. null means too few patients to show, or not offered for that use. */
const Count = z.int().min(SMALLEST_COUNT).multipleOf(10).nullable();
/** What someone wants specimens for, as in a question. */
export const IntendedUse = Query.shape.intendedUse;

/**
 * What a hospital has in stock, for browsing without asking it anything. Every number of patients is the hospital's answer to an ordinary
 * question (see stockQuery), with the same noise. So it says nothing that asking wouldn't, and a search gives the same number.
 * The number of specimens is a count of its own, which no question gives: everything left in stock, not one tube from each patient.
 */
export const Stock = z.strictObject({
  /** Changes with the data and with the hospital's settings. */
  version: z.string().regex(/^[0-9a-f]{16}$/),
  dataAsOf: z.iso.date(),
  uses: z.array(IntendedUse).min(1).max(8),
  /** "Specimen" itself among them stands for any type. */
  specimenTypes: z.array(Code).min(1).max(60),
  /** How many specimens of each type are counted for one patient at most. The noise on specimens grows with it. null if the hospital hasn't said, and then it counts no specimens of that type. */
  mostPerPatient: z.array(z.int().positive().nullable()).min(1).max(60),
  cohorts: z.array(z.strictObject({
    /** What every patient counted here has on record. null for all patients. */
    event: RecordedEvent.nullable(),
    /** One list for each use, with one number for each specimen type. null if the hospital doesn't record this event. */
    patients: z.array(z.array(Count)).nullable(),
    /** All of these patients' specimens in stock, in the same places as patients. null beside a number of patients means that it would be mostly noise, or that mostPerPatient is null. */
    specimens: z.array(z.array(Count)).nullable(),
  })).min(1).max(60),
  /** Everyone with any specimen, split into the groups of breakdownGroups. One list for each use. */
  breakdowns: z.array(z.strictObject({ by: Breakdown, patients: z.array(z.array(Count)) })).max(4),
});
export type Stock = z.infer<typeof Stock>;

/** The widest specimen type, which every other one is a kind of. */
export const ANY_SPECIMEN: Code = (({ system, code }) => ({ system, code }))(VOCABULARY.find((c) => c.domain === "Specimen" && !c.parents)!);

/** The question that a number in a stock summary answers: who can give one such specimen for this use? */
export const stockQuery = (event: RecordedEvent | null, type: Code, intendedUse: Query["intendedUse"]): Query =>
  ({ version: 5, intendedUse, ...(event && { has: [event] }), specimenGroups: [{ types: [type] }] });

/** One hospital's latest summary. */
export interface SiteStock { siteId: string; stock: Stock }
