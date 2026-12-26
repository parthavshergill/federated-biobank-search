import { z } from "zod";
import { Code } from "./query.ts";

/** What a hospital asks for its specimens of these types, and what they may be used for. Holds nothing about patients. */
export const Terms = z.strictObject({
  /** Exactly these, not narrower ones. */
  specimenTypes: z.array(Code).min(1).max(20),
  priceUsd: z.number().nonnegative(),
  per: z.enum(["specimen", "patient"]),
  /** From approval to shipping. */
  turnaroundDays: z.int().positive(),
  permittedUses: z.array(z.enum(["academic-research", "commercial-research", "genetic-research"])).min(1).max(3),
});
export type Terms = z.infer<typeof Terms>;

/** One set of terms for any type, so a price is never ambiguous. */
export const TermsList = z.array(Terms).max(50).refine((list) => {
  const types = list.flatMap((t) => t.specimenTypes.map((c) => c.code));
  return new Set(types).size === types.length;
}, { message: "a specimen type has two sets of terms" });
