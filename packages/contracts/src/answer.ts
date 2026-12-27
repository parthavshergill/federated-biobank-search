import { z } from "zod";
import { Code } from "./query.ts";
import type { Trace } from "./trace.ts";

/** The smallest patient count any hospital may release. */
export const SMALLEST_COUNT = 20;

/** Counts leave a hospital with noise added and rounded, so the hub refuses one that looks exact. */
const Count = z.int().nonnegative().multipleOf(10);

/** What a hospital releases about the patients and specimens that fit. */
const Counts = z.strictObject({
  patients: Count.min(SMALLEST_COUNT),
  specimens: Count,
  /** null means too few to show. */
  availableSpecimens: Count.nullable(),
  /**
   * Available specimens in each of the question's specimen groups, in its order. A specimen that fits two
   * groups counts in both, and each has its own noise, so they don't add up to the count above. null means
   * too few to show. Answers saved by an earlier version don't have it.
   */
  availableByGroup: z.array(Count.nullable()).min(1).max(4).optional(),
  dataAsOf: z.iso.date(),
  /**
   * Only if the question asked for one: every group breakdownGroups lists, in that order. null means the site
   * doesn't record it. Groups overlap and each has its own noise, so they don't add up to the count above.
   */
  breakdown: z.array(z.strictObject({
    value: z.string().max(20),
    /** Patients with a matching specimen in the group. null means too few to show. */
    patients: Count.min(SMALLEST_COUNT).nullable(),
  })).min(1).max(30).nullable().optional(),
});
export type Counts = z.infer<typeof Counts>;

/** A condition of the question that a hospital can't check, and what it did about it. */
export const Undetermined = z.strictObject({
  /** Where it is in the question, such as has[0].codes. */
  path: z.string().max(60).regex(/^[A-Za-z0-9.[\]]+$/),
  /** "other-unit" means it is recorded, but not in the unit asked for. */
  why: z.enum(["not-recorded", "other-unit"]),
  /** Which of the codes there, if it is about one. */
  code: Code.optional(),
  /** The closest wider codes, any of which it looked for in place of that one. Without this, the condition was left out. */
  usedInstead: z.array(Code).min(1).max(20).optional(),
});
export type Undetermined = z.infer<typeof Undetermined>;

/**
 * A site's final word on a question. "failed" means asking again won't help. It
 * carries no detail on purpose: database errors can quote patient values, so the
 * detail stays in the site's log.
 */
export const SiteAnswer = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("answered"), ...Counts.shape }),
  /** Fewer patients than the hospital will show, which includes none at all. */
  z.strictObject({ status: z.literal("too-few"), dataAsOf: z.iso.date() }),
  /**
   * The hospital can't check every condition. Which ones is decided by its vocabulary and settings alone, never by
   * its patients. upTo is the answer to the same question without those conditions, or with a wider code, so the
   * true number is about that at most: like every count it is noisy, rounded and capped per patient. There is no
   * breakdown, because a patient counts in only a few groups and a wider question could move them out of one.
   * null means that what is left would be about other people altogether.
   */
  z.strictObject({ status: z.literal("indeterminate"), undetermined: z.array(Undetermined).min(1).max(400), upTo: Counts.omit({ breakdown: true }).nullable() }),
  /**
   * The hospital won't answer, such as when its privacy budget is spent. "intended-use" means its
   * published terms don't offer these specimen types for that use, which says nothing about patients.
   */
  z.strictObject({ status: z.literal("declined"), why: z.literal("intended-use").optional() }),
  z.strictObject({ status: z.literal("failed") }),
]);
export type SiteAnswer = z.infer<typeof SiteAnswer>;

/** Everything a site may send back. "try-again" is a passing problem: the hub offers the task again until it expires. */
export const SiteReply = z.discriminatedUnion("status", [...SiteAnswer.options, z.strictObject({ status: z.literal("try-again") })]);
export type SiteReply = z.infer<typeof SiteReply>;

/** One row of the researcher's result. The hub adds the states a site can't report. */
export type SiteResult = { siteId: string; name: string } & (
  | SiteAnswer
  | { status: "waiting" }
  | { status: "retrying" }
  | { status: "no-reply" }
);

export interface QueryResult {
  id: string;
  complete: boolean;
  sites: SiteResult[];
  /**
   * Sum of the sites that answered with a count, and nothing else, so a hidden
   * count can't be worked out from it. Upper limits from indeterminate sites are left out. Patients seen at two sites count twice,
   * so show it as "up to".
   */
  total: { patientsUpTo: number; specimens: number; sitesCounted: number; sitesAsked: number };
}

/**
 * When each site worked on a question, for the dev console. Kept out of
 * QueryResult because exact times hint at counts a hospital may have hidden.
 */
export interface QueryTimeline {
  /** ISO 8601, all by the hub's clock. */
  askedAt: string;
  sites: {
    siteId: string;
    /** When the site last took the task. null if it hasn't, or never needed to. */
    claimedAt: string | null;
    answeredAt: string | null;
    trace: Trace | null;
    tracedAt: string | null;
  }[];
}

export function summarize(id: string, sites: SiteResult[]): QueryResult {
  const counted = sites.filter((s) => s.status === "answered");
  return {
    id,
    complete: sites.every((s) => s.status !== "waiting" && s.status !== "retrying"),
    sites,
    total: {
      patientsUpTo: counted.reduce((n, s) => n + s.patients, 0),
      specimens: counted.reduce((n, s) => n + s.specimens, 0),
      sitesCounted: counted.length,
      sitesAsked: sites.length,
    },
  };
}
