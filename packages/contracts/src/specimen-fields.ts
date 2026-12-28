import { z } from "zod";
import { Codes } from "./code.ts";

// Every limit in a question comes from a short list or goes in steps. With free numbers,
// someone could ask for 0.0001 mL, 0.0002 mL and so on: the same specimens each time, but a
// different question with new noise, which averages away.
export const oneOf = <const T extends readonly number[]>(...values: T) => z.literal(values);

/** "from" is included, "under" is not. */
const range = <T extends z.ZodType<number | undefined>>(value: T) => z.strictObject({ from: value.optional(), under: value.optional() })
  .refine((r) => r.from !== undefined || r.under !== undefined, { message: "needs from or under" });

// Steps of 5 years, plus 18 for adults. The store groups 90 and over.
const Age = z.int().min(0).max(90).refine((n) => n % 5 === 0 || n === 18, { message: "ages go in steps of 5, or 18" });
const Year = z.int().min(1980).max(2040);

/** Analyses that may already have been run on a specimen. */
export const Analysis = z.enum(["whole-genome-sequencing", "whole-exome-sequencing", "genotyping-array", "targeted-sequencing", "dna-methylation", "rna-sequencing", "single-cell-rna-sequencing", "proteomics", "metabolomics"]);
export type Analysis = z.infer<typeof Analysis>;

/** The tube or additive that blood was drawn into. Serum is from one that lets it clot. */
export const TubeType = z.enum(["edta", "heparin", "citrate", "acid-citrate-dextrose", "clot-activator", "serum-separator", "cfdna-stabilizer", "rna-stabilizer", "no-additive"]);
/** How a specimen is kept. */
export const Preservation = z.enum(["frozen", "formalin-fixed", "alcohol-fixed", "dried", "fresh"]);
/** What a piece of tissue is, as a pathologist or the operating room recorded it. */
export const TissueStatus = z.enum(["tumor", "normal-adjacent", "affected", "normal"]);

/** Whether a piece of tumor is from where the cancer began or from where it has spread. */
export const TumorOrigin = z.enum(["primary", "metastasis"]);

/**
 * How a value is compared with what is on record. "codes" means any of them or a narrower one, "any-of" that
 * it is one of them, and "all-of" that every one is there.
 */
type Kind = "codes" | "any-of" | "range" | "at-least" | "at-most" | "all-of";
interface Field {
  kind: Kind;
  /** What a hospital has to record before it can check this. */
  needs: string;
  /** For codes, the OMOP domain they come from. */
  domain?: string;
  schema: z.ZodType;
}

/**
 * The one list of things a question can ask of a single specimen. A new one is an entry here and its
 * column in the site's COLUMNS, which doesn't compile without it. The question format, the capability a hospital
 * declares, the check that it records it, the SQL and what the language model reads all follow from this.
 */
export const SPECIMEN_FIELDS = {
  bodySites: { kind: "codes", needs: "body-site", domain: "Spec Anatomic Site", schema: Codes.describe("Taken from any of these parts of the body.") },
  donorAge: { kind: "range", needs: "donor-age", schema: range(Age).describe("Age at collection, in steps of 5 years, or 18.") },
  collectionYear: { kind: "range", needs: "specimen-date", schema: range(Year).describe("Can read up to a year early, because hospitals shift their dates to protect patients.") },
  minVolumeMl: { kind: "at-least", needs: "volume", schema: oneOf(0.1, 0.25, 0.5, 1, 2, 5, 10).describe("Left in this one tube.") },
  maxFreezeThawCycles: { kind: "at-most", needs: "freeze-thaw-cycles", schema: oneOf(0, 1, 2, 3, 4, 5) },
  maxHoursToProcessing: { kind: "at-most", needs: "hours-to-processing", schema: oneOf(1, 2, 4, 8, 24, 48, 72).describe("From collection to processing.") },
  tubeTypes: { kind: "any-of", needs: "tube-type", schema: z.array(TubeType).min(1).max(TubeType.options.length).describe("Any of these. The tube blood was drawn into. cfdna-stabilizer is a tube such as Streck, for cell-free DNA.") },
  preservations: { kind: "any-of", needs: "preservation", schema: z.array(Preservation).min(1).max(Preservation.options.length).describe("Any of these. formalin-fixed includes paraffin blocks.") },
  tissueStatuses: { kind: "any-of", needs: "tissue-status", schema: z.array(TissueStatus).min(1).max(TissueStatus.options.length).describe("Any of these, for tissue. normal-adjacent is healthy tissue from beside a tumor, and affected is tissue from another disease, such as an inflamed colon.") },
  tumorOrigins: { kind: "any-of", needs: "tumor-origin", schema: z.array(TumorOrigin).min(1).max(TumorOrigin.options.length).describe("Any of these, for tumor tissue: from where the cancer began, or from where it spread to.") },
  minTumorPercent: { kind: "at-least", needs: "tumor-percent", schema: oneOf(10, 20, 30, 50, 70, 80).describe("Tumor cells among all cells of the tissue, as a pathologist estimated it.") },
  minRnaIntegrity: { kind: "at-least", needs: "rna-integrity", schema: oneOf(3, 5, 6, 7, 8, 9).describe("The RNA integrity number (RIN), from 1 to 10.") },
  minViabilityPercent: { kind: "at-least", needs: "cell-viability", schema: oneOf(50, 70, 80, 90).describe("Living cells among all cells, when the cells were counted.") },
  minCellsMillions: { kind: "at-least", needs: "cell-count", schema: oneOf(1, 2, 5, 10, 20, 50).describe("Cells in this one tube, in millions.") },
  analyses: { kind: "all-of", needs: "analyses", schema: z.array(Analysis).min(1).max(5).describe("All of these were already done on the specimen.") },
} as const satisfies Record<string, Field>;
export type SpecimenField = keyof typeof SPECIMEN_FIELDS;

/** Fields that take values from a fixed list, with that list. */
export const LISTED_VALUES = { tubeTypes: TubeType.options, preservations: Preservation.options, tissueStatuses: TissueStatus.options, tumorOrigins: TumorOrigin.options } satisfies { [F in ListedField]: readonly string[] };
/** Fields that compare a number. */
export type NumberField = { [F in SpecimenField]: (typeof SPECIMEN_FIELDS)[F]["kind"] extends "at-least" | "at-most" ? F : never }[SpecimenField];
export type ListedField = { [F in SpecimenField]: (typeof SPECIMEN_FIELDS)[F]["kind"] extends "any-of" ? F : never }[SpecimenField];

type OptionalFields = { [F in SpecimenField]: z.ZodOptional<(typeof SPECIMEN_FIELDS)[F]["schema"]> };
/** The same as parts of a zod object, each of which can be left out. */
export const specimenFields = Object.fromEntries(Object.entries(SPECIMEN_FIELDS).map(([name, { schema }]) => [name, schema.optional()])) as OptionalFields;
