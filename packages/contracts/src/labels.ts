import type { SiteAnswer, SiteResult, Undetermined } from "./answer.ts";
import type { EventType, Query, RecordedEvent, SpecimenGroup, TimedEvent, Timing } from "./query.ts";
import type { SPECIMEN_FIELDS } from "./specimen-fields.ts";

/** How people read one property of a question. Medical codes aren't here: they have an official name. */
export interface Label {
  label: string;
  /** Written after a number. */
  unit?: string;
  /** Written before a number. */
  is?: "≥" | "≤" | "<";
  /** For each value of a fixed list. */
  values?: Readonly<Record<string, string>>;
}

type Every<T> = T extends unknown ? keyof T : never;
type InRange = Every<{ [F in keyof typeof SPECIMEN_FIELDS]: NonNullable<SpecimenGroup[F]> }["donorAge"]> | Exclude<Every<NonNullable<RecordedEvent["value"]>>, "unit">;
type Named = Exclude<keyof Query, "version"> | keyof SpecimenGroup | keyof TimedEvent | keyof Timing | InRange;

const YEARS = { unit: "years" };
/**
 * One word or compound word for each property of a question, wherever it stands in one. A property added to the
 * question needs an entry here, or this doesn't compile, and a test looks for a missing value.
 */
export const LABELS: Readonly<Record<string, Label>> = {
  intendedUse: { label: "Use", values: { "academic-research": "Academic research", "commercial-research": "Commercial research", "genetic-research": "Genetic research", "ai-training": "AI training" } },
  sex: { label: "Sex", values: { female: "Female", male: "Male" } },
  has: { label: "Condition" },
  // Both stand before the kind of event, as in "Excluded diagnosis".
  hasAnyOf: { label: "Either" },
  lacks: { label: "Excluded" },
  type: { label: "Kind", values: { diagnosis: "Diagnosis", treatment: "Treatment", procedure: "Procedure", measurement: "Measurement", observation: "Observation" } satisfies Record<EventType, string> },
  codes: { label: "Code" },
  value: { label: "Value" },
  result: { label: "Result", values: { positive: "Positive", negative: "Negative", "above-normal": "Above normal", "below-normal": "Below normal" } },
  onTreatment: { label: "On treatment" },
  specimenGroups: { label: "Specimens" },
  types: { label: "Specimen" },
  bodySites: { label: "Body site" },
  donorAge: { label: "Age", ...YEARS },
  collectionYear: { label: "Year" },
  minVolumeMl: { label: "Volume", is: "≥", unit: "mL" },
  minTotalVolumeMl: { label: "Total volume", is: "≥", unit: "mL" },
  maxFreezeThawCycles: { label: "Freeze-thaw cycles", is: "≤" },
  maxHoursToProcessing: { label: "Processing time", is: "≤", unit: "hours" },
  tubeTypes: { label: "Tube", values: { edta: "EDTA", heparin: "Heparin", citrate: "Citrate", "acid-citrate-dextrose": "ACD", "clot-activator": "Clot activator", "serum-separator": "Serum separator", "cfdna-stabilizer": "cfDNA stabilizer", "rna-stabilizer": "RNA stabilizer", "no-additive": "No additive" } },
  preservations: { label: "Preservation", values: { frozen: "Frozen", "formalin-fixed": "Formalin-fixed", "alcohol-fixed": "Alcohol-fixed", dried: "Dried", fresh: "Fresh" } },
  tissueStatuses: { label: "Tissue status", values: { tumor: "Tumor", "normal-adjacent": "Normal adjacent", affected: "Affected", normal: "Normal" } },
  tumorOrigins: { label: "Tumor origin", values: { primary: "Primary", metastasis: "Metastasis" } },
  minTumorPercent: { label: "Tumor content", is: "≥", unit: "%" },
  minRnaIntegrity: { label: "RNA integrity", is: "≥" },
  minViabilityPercent: { label: "Viability", is: "≥", unit: "%" },
  minCellsMillions: { label: "Cells", is: "≥", unit: "million" },
  analyses: { label: "Analysis", values: { "whole-genome-sequencing": "Whole genome sequencing", "whole-exome-sequencing": "Whole exome sequencing", "genotyping-array": "Genotyping array", "targeted-sequencing": "Targeted sequencing", "dna-methylation": "DNA methylation", "rna-sequencing": "RNA sequencing", "single-cell-rna-sequencing": "Single-cell RNA sequencing", proteomics: "Proteomics", metabolomics: "Metabolomics" } },
  tubes: { label: "Tubes" },
  minDraws: { label: "Draws", is: "≥" },
  timing: { label: "Timing" },
  when: { label: "When", values: { before: "Before", after: "After", around: "Around" } },
  event: { label: "Event" },
  occurrence: { label: "Occurrence", values: { last: "Last", any: "Any" } },
  withinDays: { label: "Window", is: "≤", unit: "days" },
  atLeastDays: { label: "Gap", is: "≥", unit: "days" },
  sameDay: { label: "Same-day" },
  breakdown: { label: "Breakdown", values: { "specimen-type": "Specimen", "collection-year": "Year", "donor-age": "Age", sex: "Sex" } },
  // The ends of a range. The label and unit are those of what has the range.
  from: { label: "From", is: "≥" },
  under: { label: "Under", is: "<" },
  min: { label: "Minimum", is: "≥" },
  max: { label: "Maximum", is: "≤" },
} satisfies Record<Named, Label>;

/** What a hospital said, other than a count. */
export const STATUS_LABELS: Readonly<Record<SiteResult["status"], string>> = {
  answered: "Answered", waiting: "Waiting", retrying: "Retrying", "no-reply": "No reply", "too-few": "Too few",
  indeterminate: "Indeterminate", declined: "Declined", failed: "Failed",
};
/** Why. Each stands after what it is about. */
export const WHY_LABELS: Readonly<Record<Undetermined["why"] | NonNullable<Extract<SiteAnswer, { status: "declined" }>["why"]>, string>> = {
  "not-recorded": "not recorded", "other-unit": "in another unit", "intended-use": "use not offered",
};
