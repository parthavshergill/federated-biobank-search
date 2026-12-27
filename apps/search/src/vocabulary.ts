import { Query, type Code, type EventType, type Use } from "@fbs/contracts";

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
export const specimenName = (code: string) => SPECIMEN_TYPES.find((t) => t.code === code)?.name ?? code;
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

/** A code's official name, if it is listed. */
const codeName = (code: Code) => find([...Object.values(EVENTS).flat(), ...SPECIMEN_TYPES, ...BODY_SITES], code)?.name;
export const codeText = (code: Code) => [codeName(code), code.system, code.code].filter(Boolean).join(" ");

/** One field of a query as it is, such as specimenGroups[0].timing.withinDays with 90. */
export interface Field {
  path: string;
  value: string;
  /** The query without this field, or without the object that starts with it. Missing if that can't be asked. */
  without?: { path: string; query: Query };
  /** The query for the other kind of researcher, on intendedUse only, where exactly one of the two is needed. */
  swap?: { value: Use; query: Query };
}

type Path = (string | number)[];
const isCode = (value: unknown): value is Code => typeof value === "object" && value !== null && "system" in value;
const written = (path: Path) => path.reduce<string>((text, key) => (typeof key === "number" ? `${text}[${key}]` : text ? `${text}.${key}` : key), "");

/** Every value in a query with where it is. A list of plain values or codes is one value. */
function* leaves(value: unknown, path: Path = []): Generator<{ path: Path; values: unknown[] }> {
  if (typeof value !== "object" || value === null || isCode(value)) yield { path, values: [value] };
  else if (Array.isArray(value) && value.every((v) => typeof v !== "object" || isCode(v))) yield { path, values: value };
  else for (const [key, v] of Object.entries(value)) yield* leaves(v, [...path, Array.isArray(value) ? Number(key) : key]);
}

/** The value without what is at the path, and without anything that leaves empty. */
function remove(value: unknown, [key, ...rest]: Path): unknown {
  if (key === undefined) return undefined;
  const left = Object.entries(value as object).flatMap(([k, v]) => {
    const kept = k === String(key) ? remove(v, rest) : v;
    return kept === undefined ? [] : [[k, kept] as const];
  });
  if (left.length === 0) return undefined;
  return Array.isArray(value) ? left.map(([, v]) => v) : Object.fromEntries(left);
}

/**
 * A query as rows of field and value, so a reader can check what was really asked. It knows none of the
 * fields by name except version and intendedUse, so a new field or value needs no change here or on the page.
 */
export function fields(query: Query): Field[] {
  const { version: _, ...asked } = query;
  const all = [...leaves(asked)];
  return all.map(({ path, values }, i): Field => {
    // The first row of an object also stands for the object, when the row can't go on its own.
    const without = path.map((_, up) => path.slice(0, path.length - up))
      .filter((part) => all.findIndex((l) => part.every((key, k) => l.path[k] === key)) === i)
      .flatMap((part) => {
        const left = Query.safeParse(remove(query, part));
        return left.success ? [{ path: written(part), query: left.data }] : [];
      })[0];
    return { path: written(path), value: values.map((v) => (isCode(v) ? codeText(v) : String(v))).join(", "), ...(without && { without }), ...(path[0] === "intendedUse" && { swap: swapped(query) }) };
  });
}

function swapped(query: Query): NonNullable<Field["swap"]> {
  const [from, to] = query.intendedUse.includes("commercial-research") ? ["commercial-research", "academic-research"] as const : ["academic-research", "commercial-research"] as const;
  return { value: to, query: { ...query, intendedUse: query.intendedUse.map((use) => (use === from ? to : use)) } };
}

/** The same on one line. */
export const describe = (query: Query) => fields(query).map(({ path, value }) => `${path}: ${value}`).join("; ");

/** The numbers someone may repeat from a query: its values and the names of its codes, but not the codes themselves. */
export const wording = ({ version: _, ...asked }: Query) =>
  [...leaves(asked)].flatMap(({ values }) => values.map((v) => (isCode(v) ? codeName(v) ?? "" : String(v)))).join("\n");
