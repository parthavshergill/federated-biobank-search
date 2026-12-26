import type { Code, Query, SpecimenGroup } from "@fbs/contracts";

/**
 * The SNOMED codes a question may use. The model picks from this list and can't
 * bring its own, because a wrong code that happens to exist would quietly count
 * the wrong patients. A test keeps it equal to the sites' vocabulary. With a full
 * vocabulary this becomes a lookup tool instead.
 */
export const DIAGNOSES: Record<string, string> = {
  "363346000": "Malignant neoplastic disease",
  "254837009": "Malignant neoplasm of breast",
  "408643008": "Infiltrating duct carcinoma of breast",
  "254637007": "Non-small cell lung cancer",
  "363406005": "Malignant tumor of colon",
  "38341003": "Hypertensive disorder",
};
export const SPECIMEN_TYPES: Record<string, string> = {
  "123038009": "Specimen",
  "119297000": "Blood specimen",
  "119361006": "Plasma specimen",
  "119364003": "Serum specimen",
  "119376003": "Tissue specimen",
  "258566005": "DNA specimen",
};

export function unknownCodes(query: Query): string[] {
  const unknown = (codes: Code[], known: Record<string, string>) => codes.map((c) => c.code).filter((c) => !Object.hasOwn(known, c));
  return [...unknown(query.diagnoses, DIAGNOSES), ...query.specimenGroups.flatMap((g) => unknown(g.types, SPECIMEN_TYPES))];
}

const TIMING = { "before-index-event": ", collected before first distant metastasis", "after-index-event": ", collected after first distant metastasis" };

/** A query in words, written by code and not by the model, so a reader can check what was really asked. */
export function describe(query: Query): string {
  const names = (codes: Code[], known: Record<string, string>) => codes.map((c) => known[c.code] ?? c.code).join(" or ");
  const group = (g: SpecimenGroup) => names(g.types, SPECIMEN_TYPES) + (g.timing ? TIMING[g.timing] : "");
  const event = query.indexEvent && query.specimenGroups.every((g) => !g.timing) ? "; with a recorded distant metastasis" : "";
  return `${names(query.diagnoses, DIAGNOSES)}${event}; ${query.specimenGroups.map(group).join("; and ")}`;
}
