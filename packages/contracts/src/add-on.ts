import { z } from "zod";
import { Code } from "./code.ts";
import { Analysis } from "./specimen-fields.ts";

/**
 * Something that can be ordered with specimens at extra cost, such as having them
 * sequenced or getting later health records. Published by a hospital or by the
 * platform. It is a price list entry and holds nothing about patients. Analyses
 * already done are not here: those are facts about specimens, asked for in a query.
 */
export const AddOn = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  name: z.string().min(1).max(100),
  description: z.string().min(1).max(300),
  /** The analysis it adds, if it adds one. The same names as in a query. */
  analysis: Analysis.optional(),
  /** Works only on these, or a narrower type. Left out if it doesn't matter. */
  specimenTypes: z.array(Code).min(1).max(20).optional(),
  priceUsd: z.number().nonnegative(),
  per: z.enum(["specimen", "patient", "order"]),
  turnaroundDays: z.int().positive(),
});
export type AddOn = z.infer<typeof AddOn>;

export const AddOns = z.array(AddOn).max(50).refine((list) => new Set(list.map((a) => a.id)).size === list.length, { message: "add-on ids must differ" });

/** An add-on and who offers it. The platform's own have no siteId. */
export type OfferedAddOn = AddOn & { siteId: string | null; offeredBy: string };
