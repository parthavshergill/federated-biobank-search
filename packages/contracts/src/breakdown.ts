import { z } from "zod";
import { VOCABULARY } from "./vocabulary.ts";

/** The ways a hospital can split its patient count, one per question. */
export const Breakdown = z.enum(["specimen-type", "collection-year", "donor-age", "sex"]);
export type Breakdown = z.infer<typeof Breakdown>;

// "Specimen" itself, the only one with nothing wider, would say nothing.
const SPECIMEN_TYPE_CODES = VOCABULARY.filter((c) => c.domain === "Specimen" && c.parents).map((c) => c.code);
const YEARS = 15;

/**
 * Every group of a breakdown, in order. Fixed here and never taken from a
 * hospital's data, because which groups exist would itself say something about
 * patients. Whatever fits no other group goes in the last one.
 */
export function breakdownGroups(by: Breakdown, dataAsOf: string): string[] {
  const latest = Number(dataAsOf.slice(0, 4));
  switch (by) {
    case "specimen-type": return [...SPECIMEN_TYPE_CODES, "other"]; // SNOMED codes
    // Up to a year early, because the store's dates are shifted.
    case "collection-year": return [...Array.from({ length: YEARS }, (_, i) => String(latest - i)), "earlier"];
    case "donor-age": return [...Array.from({ length: 9 }, (_, i) => `${i * 10}-${i * 10 + 9}`), "90+", "not recorded"];
    case "sex": return ["female", "male", "not recorded"];
  }
}
