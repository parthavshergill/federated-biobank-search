import type { Code } from "./code.ts";
import type { EventType } from "./query.ts";
import data from "./vocabulary.json" with { type: "json" };

/** One standard code that a question may use. */
export interface Concept {
  /** The OMOP domain: what kind of thing it is. */
  domain: string;
  system: Code["system"];
  code: string;
  name: string;
  /** What a measurement's numbers are in, in UCUM. */
  unit?: string;
  /** The lowest and highest number that a score or percentage can be, and whether it only comes in whole ones. */
  scale?: { min: number; max: number; whole?: true };
  /** The next wider codes in the list. One from another system has that in front, such as LOINC:21702-6. */
  parents?: string[];
  /** ICD-10-CM codes that start like this mean it. For hospitals that code diagnoses that way. */
  icd10cm?: string[];
}

/**
 * Every code the platform knows. Hospitals build their stores with this list and search picks
 * from it, so a new disease, drug, test or specimen type is one line in vocabulary.json.
 */
export const VOCABULARY = data as Concept[];

/** The next wider codes, each with its system. */
export const parentsOf = ({ system, parents = [] }: Concept): Code[] => parents.map((parent) => {
  const [code, other] = parent.split(":").reverse() as [string, Code["system"]?];
  return { system: other ?? system, code };
});

/** The OMOP domain of each kind of event. */
export const DOMAINS: Record<EventType, string> = {
  diagnosis: "Condition", treatment: "Drug", procedure: "Procedure", measurement: "Measurement", observation: "Observation",
};
