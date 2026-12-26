import type { Analysis, Code, EventType, Query, RecordedEvent, SpecimenGroup } from "@fbs/contracts";

type System = Code["system"];
interface Entry { system: System; code: string; name: string; /** What a measurement's numbers are in. */ unit?: string }
const list = (system: System, codes: Record<string, string>): Entry[] => Object.entries(codes).map(([code, name]) => ({ system, code, name }));

/**
 * The codes a question may use. The model picks from these lists and can't bring
 * its own, because a wrong code that happens to exist would quietly count the
 * wrong patients. A test keeps them equal to the sites' vocabulary. With a full
 * vocabulary this becomes a lookup tool instead.
 */
export const EVENTS: Record<EventType, Entry[]> = {
  diagnosis: list("SNOMED", {
    "363346000": "Malignant neoplastic disease",
    "254837009": "Malignant neoplasm of breast",
    "254637007": "Non-small cell lung cancer",
    "363406005": "Malignant tumor of colon",
    "38341003": "Hypertensive disorder",
    "408643008": "Infiltrating duct carcinoma of breast",
    "399068003": "Malignant neoplasm of prostate",
    "73211009": "Diabetes mellitus",
    "46635009": "Type 1 diabetes mellitus",
    "44054006": "Type 2 diabetes mellitus",
    "49601007": "Disorder of cardiovascular system",
    "84114007": "Heart failure",
    "709044004": "Chronic kidney disease",
    "118940003": "Disorder of nervous system",
    "26929004": "Alzheimer's disease",
    "49049000": "Parkinson's disease",
    "24700007": "Multiple sclerosis",
    "85828009": "Autoimmune disease",
    "69896004": "Rheumatoid arthritis",
    "55464009": "Systemic lupus erythematosus",
    "24526004": "Inflammatory bowel disease",
    "34000006": "Crohn's disease",
    "64766004": "Ulcerative colitis",
    "50043002": "Disorder of respiratory system",
    "195967001": "Asthma",
    "13645005": "Chronic obstructive pulmonary disease",
    "840539006": "COVID-19",
  }),
  treatment: list("RxNorm", {
    "6809": "Metformin", "1991302": "Semaglutide", "83367": "Atorvastatin", "327361": "Adalimumab", "6851": "Methotrexate",
    "135447": "Donepezil", "6375": "Levodopa", "224905": "Trastuzumab", "1547545": "Pembrolizumab",
  }),
  procedure: list("SNOMED", {
    "70536003": "Transplant of kidney", "232717009": "Coronary artery bypass graft",
    "69031006": "Excision of breast tissue", "23968004": "Excision of colon",
  }),
  measurement: [
    { system: "SNOMED", code: "399409002", name: "Distant metastasis present" },
    { system: "LOINC", code: "4548-4", name: "Hemoglobin A1c in blood", unit: "%" },
    { system: "LOINC", code: "1988-5", name: "C reactive protein in serum or plasma", unit: "mg/L" },
    { system: "LOINC", code: "2857-1", name: "Prostate specific antigen in serum or plasma", unit: "ng/mL" },
    { system: "LOINC", code: "13457-7", name: "LDL cholesterol in serum or plasma", unit: "mg/dL" },
    { system: "LOINC", code: "98979-8", name: "Glomerular filtration rate, estimated from creatinine", unit: "mL/min/{1.73_m2}" },
    { system: "LOINC", code: "16112-5", name: "Estrogen receptor in tissue" },
  ],
  observation: list("SNOMED", { "102512003": "Well adult", "77176002": "Smoker" }),
};
export const SPECIMEN_TYPES = list("SNOMED", {
  "123038009": "Specimen",
  "119297000": "Blood specimen",
  "119361006": "Plasma specimen",
  "119364003": "Serum specimen",
  "119376003": "Tissue specimen",
  "258566005": "DNA specimen",
  "258580003": "Whole blood specimen",
  "258587000": "Buffy coat",
  "441652008": "Formalin-fixed paraffin-embedded tissue specimen",
  "122575003": "Urine specimen",
  "258450006": "Cerebrospinal fluid specimen",
  "119339001": "Stool specimen",
  "119332005": "Synovial fluid specimen",
  "258500001": "Nasopharyngeal swab",
});
export const BODY_SITES = list("SNOMED", {
  "76752008": "Breast structure", "39607008": "Lung structure", "71854001": "Colon structure",
  "41216001": "Prostate", "64033007": "Kidney structure", "80891009": "Heart structure",
});

const find = (entries: Entry[], { system, code }: Code) => entries.find((e) => e.system === system && e.code === code);

/** What in a query is not on the lists, in words the model can act on. */
export function unknownCodes(query: Query): string[] {
  const unknown = (codes: Code[] | undefined, entries: Entry[], as: string) =>
    (codes ?? []).filter((c) => !find(entries, c)).map((c) => `${c.system} ${c.code} is not a listed ${as}`);
  const events = [...(query.has ?? []), ...(query.lacks ?? []), ...(query.indexEvent ? [query.indexEvent] : [])];
  return [
    ...events.flatMap(({ type, codes, value }) => [
      ...unknown(codes, EVENTS[type], type),
      ...(value ? codes.map((c) => find(EVENTS[type], c)).filter((e) => e && e.unit !== value.unit)
        .map((e) => (e!.unit ? `${e!.name} is measured in ${e!.unit}` : `${e!.name} has no numeric value`)) : []),
    ]),
    ...query.specimenGroups.flatMap((g) => [...unknown(g.types, SPECIMEN_TYPES, "specimen type"), ...unknown(g.bodySites, BODY_SITES, "body site")]),
  ];
}

const ANALYSES: Record<Analysis, string> = {
  "whole-genome-sequencing": "whole genome sequencing", "whole-exome-sequencing": "whole exome sequencing",
  "genotyping-array": "a genotyping array", "rna-sequencing": "RNA sequencing", proteomics: "proteomics",
};
const VERBS: Record<EventType, string> = {
  diagnosis: "diagnosed with", treatment: "treated with", procedure: "had procedure", measurement: "measured", observation: "recorded as",
};

/** A query in words, written by code and not by the model, so a reader can check what was really asked. Covers every field. */
export function describe(query: Query): string {
  const names = (codes: Code[], entries: Entry[]) => codes.map((c) => find(entries, c)?.name ?? c.code).join(" or ");
  const event = ({ type, codes, value, result }: RecordedEvent) => {
    const range = value && [value.min !== undefined && `at least ${value.min}`, value.max !== undefined && `at most ${value.max}`].filter(Boolean).join(" and ");
    return `${VERBS[type]} ${names(codes, EVENTS[type])}${range ? ` ${range} ${value!.unit}` : ""}${result ? ` ${result}` : ""}`;
  };
  const group = (g: SpecimenGroup) => [
    names(g.types, SPECIMEN_TYPES),
    g.bodySites && `from ${names(g.bodySites, BODY_SITES)}`,
    g.timing && `collected ${g.timing.withinDays ? `within ${g.timing.withinDays} days ` : ""}${g.timing.when} first ${event(query.indexEvent!)}`,
    g.donorAge && `donor aged ${[g.donorAge.from !== undefined && `${g.donorAge.from} or over`, g.donorAge.under !== undefined && `under ${g.donorAge.under}`].filter(Boolean).join(" and ") || "any"}`,
    g.minVolumeMl !== undefined && `at least ${g.minVolumeMl} mL`,
    g.maxFreezeThawCycles !== undefined && `at most ${g.maxFreezeThawCycles} freeze-thaw cycles`,
    g.maxHoursToProcessing !== undefined && `processed within ${g.maxHoursToProcessing} hours`,
    g.analyses && `already analysed by ${g.analyses.map((a) => ANALYSES[a]).join(" and ")}`,
  ].filter(Boolean).join(", ");
  const people = [
    query.sex && `${query.sex}`,
    ...(query.has ?? []).map(event),
    ...(query.lacks ?? []).map((e) => `no record of: ${event(e)}`),
    // When a group refers to the event, the group says so.
    query.indexEvent && query.specimenGroups.every((g) => !g.timing) && event(query.indexEvent),
  ].filter(Boolean);
  return `Patients: ${people.join("; ") || "anyone"}. Specimens: ${query.specimenGroups.map(group).join("; and ")}`;
}
