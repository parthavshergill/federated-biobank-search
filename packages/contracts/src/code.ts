import { z } from "zod";

/** A standard medical code. Local hospital codes never appear in a question. */
export const Code = z.strictObject({
  system: z.enum(["SNOMED", "LOINC", "RxNorm"]),
  code: z.string().regex(/^[0-9]{1,18}(-[0-9])?$/),
});
export type Code = z.infer<typeof Code>;

export const Codes = z.array(Code).min(1).max(20);
