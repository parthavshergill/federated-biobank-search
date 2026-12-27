import type { Analysis, Code, EventType, Query, RecordedEvent, SpecimenGroup } from "@fbs/contracts";
import { Use } from "@fbs/contracts";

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
/** The specimen types that others belong to, apart from "Specimen", which every one does. */
const WIDER: Record<string, string[]> = { "119297000": ["119361006", "119364003", "258580003"], "119376003": ["441652008"] };
export const covers = (wide: Code, type: Code) => wide.code === type.code || wide.code === "123038009" || (WIDER[wide.code]?.includes(type.code) ?? false);
export function specimenName(code: string): string {
  const type = SPECIMEN_TYPES.find((t) => t.code === code);
  return type ? capital(plain(type)) : code;
}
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
  "genotyping-array": "genotyping", "rna-sequencing": "RNA sequencing", proteomics: "proteomics",
};

const USES: Record<Use, string> = {
  "academic-research": "academic research", "commercial-research": "commercial research", "genetic-research": "genetic research", "ai-training": "AI training",
};
export const usesText = (uses: Use[]) => new Intl.ListFormat("en").format(Use.options.filter((u) => uses.includes(u)).map((u) => USES[u]));

/** Everyday names for the page, where the official one is hard to read. */
const PLAIN: Record<string, string> = {
  "363346000": "cancer", "254837009": "breast cancer", "254637007": "non-small cell lung cancer", "363406005": "colon cancer",
  "38341003": "high blood pressure", "408643008": "invasive ductal breast cancer", "399068003": "prostate cancer", "73211009": "diabetes",
  "46635009": "type 1 diabetes", "44054006": "type 2 diabetes", "49601007": "cardiovascular disease", "118940003": "neurological disease",
  "69896004": "rheumatoid arthritis", "55464009": "lupus", "50043002": "respiratory disease",
  "26929004": "Alzheimer's disease", "49049000": "Parkinson's disease", "34000006": "Crohn's disease", "840539006": "COVID-19",
  "70536003": "kidney transplant", "232717009": "coronary artery bypass", "69031006": "breast tissue removal", "23968004": "colon removal",
  "399409002": "distant metastasis", "4548-4": "HbA1c", "1988-5": "C-reactive protein", "2857-1": "PSA", "13457-7": "LDL cholesterol",
  "98979-8": "eGFR", "16112-5": "estrogen receptor", "102512003": "healthy adult",
  "123038009": "any specimen", "119297000": "blood", "119361006": "plasma", "119364003": "serum", "119376003": "tissue", "258566005": "DNA",
  "258580003": "whole blood", "441652008": "fixed tissue block (FFPE)", "122575003": "urine", "258450006": "cerebrospinal fluid",
  "119339001": "stool", "119332005": "synovial fluid",
  "76752008": "breast", "39607008": "lung", "71854001": "colon", "64033007": "kidney", "80891009": "heart",
};
const plain = ({ code, name }: Entry) => PLAIN[code] ?? name[0]!.toLowerCase() + name.slice(1);
const UNITS: Record<string, string> = { "mL/min/{1.73_m2}": "mL/min/1.73 m²" };
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const METASTASIS = "399409002";

/** One condition of a query in words. `without` is the query that asks for everything else, if that can be asked. */
export interface Condition { text: string; without?: Query }
export interface Profile { use: { text: string; /** The same query for the other kind of researcher. */ other: Query }; patients: Condition[]; /** Per specimen group, the type first. */ specimens: Condition[][] }

const names = (codes: Code[], entries: Entry[]) => codes.map((c) => { const e = find(entries, c); return e ? plain(e) : c.code; }).join(" or ");

/** The everyday name of any listed code. */
export const codeName = (code: Code) => names([code], [...Object.values(EVENTS).flat(), ...SPECIMEN_TYPES, ...BODY_SITES]);
export const eventName = ({ type, codes }: RecordedEvent) => names(codes, EVENTS[type]);

/** What a patient has or did, as in "Has breast cancer". */
function eventText({ type, codes, value, result }: RecordedEvent): string {
  const what = names(codes, EVENTS[type]);
  if (value) {
    const { min, max } = value, unit = value.unit === "%" ? "%" : ` ${UNITS[value.unit] ?? value.unit}`;
    return `Has ${what} of ${min !== undefined && max !== undefined ? `${min} to ${max}${unit}` : min !== undefined ? `${min}${unit} or more` : `${max}${unit} or less`}`;
  }
  switch (type) {
    case "diagnosis": return `Has ${what}`;
    case "treatment": return `Took ${what}`;
    case "procedure": return `Had ${what}`;
    case "measurement": return result ? `Tested ${result} for ${what}` : codes.every((c) => c.code === METASTASIS) ? `Has ${what}` : `Has a result for ${what}`;
    case "observation": return `Is a ${what}`;
  }
}
/** The same as a moment in time, as in "the first metformin dose". */
function momentText(event: RecordedEvent): string {
  const { type, codes, value, result } = event;
  const what = names(codes, EVENTS[type]);
  if (value || result) return `the patient first ${eventText(event).replace(/^(\w)/, (c) => c.toLowerCase())}`;
  switch (type) {
    case "diagnosis": return `the first ${what} diagnosis`;
    case "treatment": return `the first ${what} dose`;
    case "procedure": return `the first ${what}`;
    case "measurement": return codes.every((c) => c.code === METASTASIS) ? `the first ${what}` : `the first ${what} result`;
    case "observation": return `the first record as a ${what}`;
  }
}
/** The query with these fields replaced. A field set to undefined, or to an empty list, is left out. */
const replace = <T extends object>(from: T, fields: { [K in keyof T]?: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries({ ...from, ...fields }).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as T;

/** A query in words, written by code and not by the model, so a reader can check what was really asked. Covers every field. */
export function profile(query: Query): Profile {
  const { sex, has = [], lacks = [], indexEvent, specimenGroups: groups } = query;
  const drop = <T>(list: T[], i: number) => list.toSpliced(i, 1);
  const patients: Condition[] = [
    ...(sex ? [{ text: `Is ${sex}`, without: replace(query, { sex: undefined }) }] : []),
    ...has.map((e, i) => ({ text: eventText(e), without: replace(query, { has: drop(has, i) }) })),
    ...lacks.map((e, i) => ({ text: `${e.type === "observation" ? "Has no record of being a" : "Has no record of"} ${names(e.codes, EVENTS[e.type])}${e.value || e.result ? ` (${eventText(e).toLowerCase()})` : ""}`, without: replace(query, { lacks: drop(lacks, i) }) })),
    // When a group refers to the event, the group says so.
    ...(indexEvent && groups.every((g) => !g.timing) ? [{ text: eventText(indexEvent), without: replace(query, { indexEvent: undefined }) }] : []),
  ];
  const specimens = groups.map((g, i) => {
    const less = (field: keyof SpecimenGroup) => replace(query, { specimenGroups: groups.with(i, replace(g, { [field]: undefined })) });
    const { timing, donorAge } = g;
    const optional: [keyof SpecimenGroup, string | undefined][] = [
      ["bodySites", g.bodySites && `Comes from ${names(g.bodySites, BODY_SITES)}`],
      ["timing", timing && `Collected ${timing.withinDays ? `within ${timing.withinDays} days ` : ""}${timing.when} ${momentText(indexEvent!)}`],
      ["donorAge", donorAge && `Donor was ${[donorAge.from !== undefined && `${donorAge.from} or older`, donorAge.under !== undefined && `under ${donorAge.under}`].filter(Boolean).join(" and ") || "any age"}`],
      ["minVolumeMl", g.minVolumeMl === undefined ? undefined : `Holds at least ${g.minVolumeMl} mL`],
      ["maxFreezeThawCycles", g.maxFreezeThawCycles === undefined ? undefined : g.maxFreezeThawCycles === 0 ? "Never thawed" : `Thawed at most ${g.maxFreezeThawCycles === 1 ? "once" : `${g.maxFreezeThawCycles} times`}`],
      ["maxHoursToProcessing", g.maxHoursToProcessing === undefined ? undefined : `Processed within ${g.maxHoursToProcessing} ${g.maxHoursToProcessing === 1 ? "hour" : "hours"}`],
      ["availableNow", g.availableNow && "In stock"],
      ["analyses", g.analyses && `Already has ${g.analyses.map((a) => ANALYSES[a]).join(" and ")}`],
    ];
    return [
      { text: capital(names(g.types, SPECIMEN_TYPES)), ...(groups.length > 1 && { without: replace(query, { specimenGroups: drop(groups, i) }) }) },
      ...optional.flatMap(([field, text]) => (text ? [{ text, without: less(field) }] : [])),
    ];
  });
  const [from, to] = query.intendedUse.includes("commercial-research") ? ["commercial-research", "academic-research"] as const : ["academic-research", "commercial-research"] as const;
  const use = { text: capital(usesText(query.intendedUse)), other: { ...query, intendedUse: query.intendedUse.map((u) => (u === from ? to : u)) } };
  return { use, patients, specimens };
}

/** The same on one line. */
export function describe(query: Query): string {
  const { use, patients, specimens } = profile(query);
  const all = (conditions: Condition[], by: string) => conditions.map((c) => c.text).join(by);
  return `Intended use: ${use.text}. Patients: ${all(patients, "; ") || "anyone"}. Specimens: ${specimens.map((g) => all(g, ", ")).join("; and ")}`;
}
