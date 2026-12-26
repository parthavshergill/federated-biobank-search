import { z } from "zod";

/**
 * A standard medical code. Local hospital codes never appear in a question.
 * SNOMED covers diagnoses and specimen types; add LOINC with biomarkers and
 * RxNorm with treatments.
 */
export const Code = z.strictObject({
  system: z.enum(["SNOMED"]),
  code: z.string().regex(/^[0-9]{6,18}$/),
});
export type Code = z.infer<typeof Code>;

/** The dated event that "before" and "after" refer to: the patient's first one on record. */
export const IndexEvent = z.enum(["distant-metastasis"]);
export type IndexEvent = z.infer<typeof IndexEvent>;

/** Matches a specimen of any listed type. Same-day collections are neither before nor after. */
export const SpecimenGroup = z.strictObject({
  types: z.array(Code).min(1).max(10),
  timing: z.enum(["before-index-event", "after-index-event"]).optional(),
});
export type SpecimenGroup = z.infer<typeof SpecimenGroup>;

/**
 * The question a researcher asks. It is closed (unknown keys are rejected) and
 * bounded, so a hospital can review everything it could ever be asked to run.
 *
 * A patient matches with any listed diagnosis (or a narrower one) and at least
 * one specimen in every group.
 */
export const Query = z
  .strictObject({
    version: z.literal(1),
    diagnoses: z.array(Code).min(1).max(20),
    indexEvent: IndexEvent.optional(),
    specimenGroups: z.array(SpecimenGroup).min(1).max(4),
  })
  .refine((q) => q.indexEvent !== undefined || q.specimenGroups.every((g) => !g.timing), {
    message: "specimen timing needs an indexEvent",
    path: ["indexEvent"],
  });
export type Query = z.infer<typeof Query>;
