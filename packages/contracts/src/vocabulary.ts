import type { EventType } from "./query.ts";
import data from "./vocabulary.json" with { type: "json" };

/** One standard code that a question may use. */
export interface Concept {
  /** The OMOP domain: what kind of thing it is. */
  domain: string;
  system: "SNOMED" | "LOINC" | "RxNorm";
  code: string;
  name: string;
  /** What a measurement's numbers are in, in UCUM. */
  unit?: string;
  /** The next wider codes in the list, in the same system. */
  parents?: string[];
  /** ICD-10-CM codes that start like this mean it. For hospitals that code diagnoses that way. */
  icd10cm?: string[];
}

/**
 * Every code the platform knows. Hospitals build their stores with this list and search picks
 * from it, so a new disease, drug, test or specimen type is one line in vocabulary.json.
 */
export const VOCABULARY = data as Concept[];

/** The OMOP domain of each kind of event. */
export const DOMAINS: Record<EventType, string> = {
  diagnosis: "Condition", treatment: "Drug", procedure: "Procedure", measurement: "Measurement", observation: "Observation",
};
