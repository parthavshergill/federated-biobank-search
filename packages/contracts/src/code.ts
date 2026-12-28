import { z } from "zod";

/** A standard medical code. Local hospital codes never appear in a question. */
export const Code = z.strictObject({
  /** ClinVar is for specific mutations, and MED-RT for classes of drugs. */
  system: z.enum(["SNOMED", "LOINC", "RxNorm", "ClinVar", "MED-RT"]),
  code: z.string().regex(/^N?[0-9]{1,18}(-[0-9])?$/),
});
export type Code = z.infer<typeof Code>;

export const Codes = z.array(Code).min(1).max(20);
