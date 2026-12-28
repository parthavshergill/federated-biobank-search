import type { DuckDBConnection } from "@duckdb/node-api";
import type { Capability, Code, EventType, Query, RecordedEvent, SpecimenGroup, TimedEvent, Timing, Use } from "@fbs/contracts";
import type { SitePack } from "@fbs/site/pack";

// Counts a question the slow, obvious way: every person in the store in memory, one at a time. It exists to disagree
// with apps/site/src/runner.ts when that is wrong, so it must not import from it or copy how it works. When the
// meaning of a question changes, change it here from the description in the contract, not from the SQL.

/** Days are whole numbers, and null means not recorded. */
export interface Tube {
  type: string; bodySite: string | null; day: number; donorAge: number | null; ml: number | null; thaws: number | null; hours: number | null;
  tubeType: string | null; preservation: string | null; tissueStatus: string | null; tumorOrigin: string | null;
  tumorPercent: number | null; rnaIntegrity: number | null; viabilityPercent: number | null; cellsMillions: number | null;
  inStock: boolean; analyses: string[]; uses: string[];
}
export interface Entry {
  type: EventType; code: string; day: number; value: number | null; result: string | null;
  /** The normal range that came with the number. */
  low: number | null; high: number | null;
  /** The treatment an observation is about. */
  drug: string | null;
}
export interface Person { sex: "female" | "male" | null; entries: Entry[]; tubes: Tube[] }
export interface Store {
  people: Person[];
  /** Every code by its kind, with itself and everything wider. Codes are written "SNOMED:123". */
  wider: Map<string, { domain: string; codes: string[] }>;
  units: Map<string, string>;
}

export const key = ({ system, code }: Code) => `${system}:${code}`;
export const DOMAIN: Record<EventType, string> = { diagnosis: "Condition", treatment: "Drug", procedure: "Procedure", measurement: "Measurement", observation: "Observation" };

export async function readStore(db: DuckDBConnection): Promise<Store> {
  const rows = async <T>(sql: string) => (await db.runAndReadAll(sql)).getRowObjectsJson() as T[];
  const code = (id: string) => `(SELECT vocabulary_id || ':' || concept_code FROM concept WHERE concept_id = ${id})`;
  const people = new Map<string, Person>();
  for (const p of await rows<{ id: string; sex: string }>(`SELECT person_id::VARCHAR AS id, ${code("gender_concept_id")} AS sex FROM person ORDER BY 1`)) {
    people.set(p.id, { sex: p.sex === "Gender:F" ? "female" : p.sex === "Gender:M" ? "male" : null, entries: [], tubes: [] });
  }
  const events = (type: EventType, table: string, concept: string, date: string, { value = "NULL", result = "NULL", low = "NULL", high = "NULL", drug = "NULL" } = {}) =>
    `SELECT person_id::VARCHAR AS id, '${type}' AS type, ${code(concept)} AS code, ${date} - DATE '1900-01-01' AS day, ${value} AS value, ${result} AS result, ${low} AS low, ${high} AS high, ${drug} AS drug FROM ${table}`;
  for (const { id, ...entry } of await rows<Entry & { id: string }>([
    events("diagnosis", "condition_occurrence", "condition_concept_id", "condition_start_date"),
    events("treatment", "drug_exposure", "drug_concept_id", "drug_exposure_start_date"),
    events("procedure", "procedure_occurrence", "procedure_concept_id", "procedure_date"),
    events("measurement", "measurement", "measurement_concept_id", "measurement_date", { value: "value_as_number", result: code("value_as_concept_id"), low: "range_low", high: "range_high" }),
    events("observation", "observation", "observation_concept_id", "observation_date", { drug: code("drug_concept_id") }),
  ].join(" UNION ALL ") + " ORDER BY ALL")) {
    people.get(id)!.entries.push({ ...entry, day: Number(entry.day) });
  }
  for (const { id, ...tube } of await rows<Tube & { id: string }>(`
    SELECT s.person_id::VARCHAR AS id, ${code("specimen_concept_id")} AS type, ${code("anatomic_site_concept_id")} AS "bodySite", specimen_date - DATE '1900-01-01' AS day,
      donor_age AS "donorAge", volume_ml AS ml, freeze_thaw_cycles AS thaws, hours_to_processing AS hours, tube_type AS "tubeType", preservation, tissue_status AS "tissueStatus", tumor_origin AS "tumorOrigin",
      tumor_percent AS "tumorPercent", rna_integrity AS "rnaIntegrity", viability_percent AS "viabilityPercent", cells_millions AS "cellsMillions", is_available AS "inStock",
      ARRAY(SELECT analysis FROM specimen_analysis a WHERE a.specimen_id = s.specimen_id ORDER BY 1) AS analyses,
      ARRAY(SELECT permitted_use FROM specimen_permitted_use u WHERE u.specimen_id = s.specimen_id ORDER BY 1) AS uses
    FROM specimen s JOIN specimen_inventory USING (specimen_id) ORDER BY s.specimen_id`)) {
    people.get(id)!.tubes.push({ ...tube, day: Number(tube.day) });
  }
  const wider = new Map((await rows<{ code: string; domain: string; codes: string[] }>(`
    SELECT c.vocabulary_id || ':' || c.concept_code AS code, c.domain_id AS domain, list(${code("ancestor_concept_id")} ORDER BY ancestor_concept_id) AS codes
    FROM concept c JOIN concept_ancestor ON descendant_concept_id = c.concept_id GROUP BY ALL ORDER BY 1`)).map(({ code, ...rest }) => [code, rest]));
  const units = new Map((await rows<{ code: string; unit: string }>(`SELECT ${code("measurement_concept_id")} AS code, unit FROM measurement_unit`)).map((u) => [u.code, u.unit]));
  // Ids and dates are made up anew by every build, so put everything in an order that doesn't depend on them.
  const order = <T>(list: T[], name: (item: T) => string) => list.map((item) => [name(item), item] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item);
  for (const person of people.values()) {
    const first = Math.min(...[...person.entries, ...person.tubes].map((x) => x.day)), name = (x: Entry | Tube) => JSON.stringify({ ...x, day: x.day - first });
    person.entries = order(person.entries, name);
    person.tubes = order(person.tubes, name);
  }
  const named = ({ sex, entries, tubes }: Person) => {
    const first = Math.min(...[...entries, ...tubes].map((x) => x.day));
    return JSON.stringify([sex, [...entries, ...tubes].map((x) => ({ ...x, day: x.day - first }))]);
  };
  return { people: order([...people.values()], named), wider, units };
}

const falls = (store: Store, code: string | null, under: Code[]) => code !== null && under.some((u) => store.wider.get(code)!.codes.includes(key(u)));

function matches(store: Store, entry: Entry, asked: RecordedEvent) {
  if (entry.type !== asked.type || !falls(store, entry.code, asked.codes)) return false;
  if (asked.value?.min !== undefined && (entry.value === null || entry.value < asked.value.min)) return false;
  if (asked.value?.max !== undefined && (entry.value === null || entry.value > asked.value.max)) return false;
  if (asked.onTreatment && !falls(store, entry.drug, asked.onTreatment)) return false;
  switch (asked.result) {
    case undefined: return true;
    case "positive": return entry.result === "LOINC:LA6576-8";
    case "negative": return entry.result === "LOINC:LA6577-6";
    case "above-normal": return entry.value !== null && entry.high !== null && entry.value > entry.high;
    case "below-normal": return entry.value !== null && entry.low !== null && entry.value < entry.low;
  }
}

/** Whether a day is where the timing says it should be, seen from that event of the same person. */
function placed(store: Store, person: Person, day: number, { when, event, occurrence, withinDays, atLeastDays }: Timing): boolean {
  const least = atLeastDays ?? 1, most = withinDays ?? Infinity;
  const days = person.entries.filter((entry) => matches(store, entry, event)).map((entry) => entry.day).sort((a, b) => a - b);
  const from = occurrence === "any" ? days : occurrence === "last" ? days.slice(-1) : days.slice(0, 1);
  return from.some((other) => {
    if (when === "around") return Math.abs(day - other) <= most;
    const apart = when === "after" ? day - other : other - day;
    return apart >= least && apart <= most;
  });
}
const onRecord = (store: Store, person: Person, { timing, ...event }: TimedEvent) =>
  person.entries.some((entry) => matches(store, entry, event) && (!timing || placed(store, person, entry.day, timing)));

const atLeast = (recorded: number | null, least: number) => recorded !== null && recorded >= least;
const oneOf = (wanted: readonly string[], recorded: string | null) => recorded !== null && wanted.includes(recorded);
const yearOf = (day: number) => new Date(Date.UTC(1900, 0, 1 + day)).getUTCFullYear();
const inRange = (n: number, { from = -Infinity, under = Infinity }: { from?: number | undefined; under?: number | undefined }) => n >= from && n < under;

type Value<K extends keyof SpecimenGroup> = NonNullable<SpecimenGroup[K]>;
interface Field<V> {
  needs: Capability | null;
  /** True of one tube. */
  tube?: (tube: Tube, wanted: V, person: Person, store: Store) => boolean;
  /** True of all the person's tubes that passed every tube test. */
  together?: (tubes: Tube[], wanted: V) => boolean;
}
/** What each part of a specimen group means. A new one in the contract doesn't compile until it is described here. */
export const FIELDS: { [K in keyof Required<SpecimenGroup>]: Field<Value<K>> } = {
  types: { needs: "specimen-type", tube: (t, types, _, store) => falls(store, t.type, types) },
  bodySites: { needs: "body-site", tube: (t, sites, _, store) => falls(store, t.bodySite, sites) },
  timing: { needs: "specimen-date", tube: (t, timing, person, store) => placed(store, person, t.day, timing) },
  donorAge: { needs: "donor-age", tube: (t, range) => t.donorAge !== null && inRange(t.donorAge, range) },
  collectionYear: { needs: "specimen-date", tube: (t, range) => inRange(yearOf(t.day), range) },
  minVolumeMl: { needs: "volume", tube: (t, least) => t.ml !== null && t.ml >= least },
  maxFreezeThawCycles: { needs: "freeze-thaw-cycles", tube: (t, most) => t.thaws !== null && t.thaws <= most },
  maxHoursToProcessing: { needs: "hours-to-processing", tube: (t, most) => t.hours !== null && t.hours <= most },
  tubeTypes: { needs: "tube-type", tube: (t, any) => oneOf(any, t.tubeType) },
  preservations: { needs: "preservation", tube: (t, any) => oneOf(any, t.preservation) },
  tissueStatuses: { needs: "tissue-status", tube: (t, any) => oneOf(any, t.tissueStatus) },
  tumorOrigins: { needs: "tumor-origin", tube: (t, any) => oneOf(any, t.tumorOrigin) },
  minTumorPercent: { needs: "tumor-percent", tube: (t, least) => atLeast(t.tumorPercent, least) },
  minRnaIntegrity: { needs: "rna-integrity", tube: (t, least) => atLeast(t.rnaIntegrity, least) },
  minViabilityPercent: { needs: "cell-viability", tube: (t, least) => atLeast(t.viabilityPercent, least) },
  minCellsMillions: { needs: "cell-count", tube: (t, least) => atLeast(t.cellsMillions, least) },
  tubes: { needs: null }, // see places
  analyses: { needs: "analyses", tube: (t, wanted) => wanted.every((a) => t.analyses.includes(a)) },
  minTotalVolumeMl: { needs: "volume", together: (tubes, least) => Math.round(tubes.reduce((sum, t) => sum + (t.ml ?? 0), 0) * 1e6) / 1e6 >= least },
  minDraws: { needs: "specimen-date", together: (tubes, least) => new Set(tubes.map((t) => t.day)).size >= least },
};
const fieldsOf = (group: SpecimenGroup) => Object.entries(group).map(([name, wanted]) => ({ wanted, ...(FIELDS[name as keyof SpecimenGroup] as Field<unknown>) }));

/** Every event a question names, with the ones that others are placed around. */
export function namedEvents({ has = [], hasAnyOf = [], lacks = [], specimenGroups }: Query): RecordedEvent[] {
  const events: TimedEvent[] = [...has, ...hasAnyOf.flat(), ...lacks];
  return [...events, ...[...events, ...specimenGroups].flatMap((x) => (x.timing ? [x.timing.event] : []))];
}

/** Every list of codes a question names, by the kind of event they are. The treatment an observation is about is one too. */
export const namedCodes = (query: Query): Pick<RecordedEvent, "type" | "codes" | "value">[] =>
  namedEvents(query).flatMap((e) => [e, ...(e.onTreatment ? [{ type: "treatment" as const, codes: e.onTreatment }] : [])]);

/** What a hospital must record to check an event, besides the codes themselves. */
export const neededFor = ({ type, result, onTreatment }: RecordedEvent): Capability[] =>
  [type, ...(result === "above-normal" || result === "below-normal" ? ["reference-range" as const] : []), ...(onTreatment ? ["observation-treatment" as const] : [])];

/** The types whose published terms leave out one of the uses. */
const notOffered = (pack: SitePack, uses: Use[]) =>
  new Set(pack.terms.filter((t) => !uses.every((use) => t.permittedUses.includes(use))).flatMap((t) => t.specimenTypes.map(key)));

/** What the hospital should say before it looks at any patient. An indeterminate answer can come with an upper limit. */
export function expectedStatus(store: Store, pack: SitePack, query: Query): "indeterminate" | "declined" | "counted" {
  const refused = notOffered(pack, query.intendedUse);
  for (const { types } of query.specimenGroups) {
    const priced = [...store.wider.keys()].filter((type) => falls(store, type, types) && pack.terms.some((t) => t.specimenTypes.some((s) => key(s) === type)));
    if (priced.length > 0 && priced.every((type) => refused.has(type))) return "declined";
  }
  const events = namedEvents(query);
  const needs = [...events.flatMap(neededFor), ...(query.sex ? ["sex" as const] : []), ...(query.sameDay ? ["specimen-date" as const] : []), ...query.specimenGroups.flatMap((g) => fieldsOf(g).flatMap((f) => f.needs ?? []))];
  if (needs.some((n) => !pack.capabilities.includes(n))) return "indeterminate";
  for (const { type, codes, value } of namedCodes(query)) {
    for (const code of codes) {
      if (pack.recordsOnly[type] && !falls(store, key(code), pack.recordsOnly[type])) return "indeterminate";
      if (falls(store, key(code), pack.doesNotRecord[type] ?? [])) return "indeterminate";
      if (value && store.units.get(key(code)) !== value.unit) return "indeterminate";
    }
  }
  // Outside the normal range is for numbers, so for a code that has none, such as a gene, it can't be told.
  if (events.some((e) => (e.result === "above-normal" || e.result === "below-normal") && e.codes.some((c) => !store.units.has(key(c))))) return "indeterminate";
  return "counted";
}

/** One place for each specimen a group needs, listing the tubes that would do. */
const places = (group: SpecimenGroup, fitting: Tube[]) => Array.from({ length: Math.max(1, group.tubes ?? 1, group.minDraws ?? 1) }, () => fitting);

/** Whether every place can have a tube of its own. A place takes a free tube, or one whose holder can move to another. */
function canFill(all: Tube[][]): boolean {
  const holder = new Map<Tube, number>();
  const seat = (place: number, tried: Set<Tube>): boolean => all[place]!.some((tube) => {
    if (tried.has(tube)) return false;
    tried.add(tube);
    if (holder.has(tube) && !seat(holder.get(tube)!, tried)) return false;
    holder.set(tube, place);
    return true;
  });
  return all.every((_, place) => seat(place, new Set()));
}

/** Exactly how many patients can give everything the question asks for. */
export function count(store: Store, pack: SitePack, query: Query): number {
  const refused = notOffered(pack, query.intendedUse);
  return store.people.filter((person) => {
    const on = (event: TimedEvent) => onRecord(store, person, event);
    if (query.sex && person.sex !== query.sex) return false;
    if (!(query.has ?? []).every(on) || !(query.hasAnyOf ?? []).every((list) => list.some(on)) || (query.lacks ?? []).some(on)) return false;
    const usable = person.tubes.filter((t) => t.inStock && query.intendedUse.every((use) => t.uses.includes(use)) && !refused.has(t.type));
    const canGive = (tubes: Tube[]) => {
      const needed: Tube[][] = [];
      for (const group of query.specimenGroups) {
        const fields = fieldsOf(group);
        const fitting = tubes.filter((t) => fields.every((f) => !f.tube || f.tube(t, f.wanted, person, store)));
        if (!fields.every((f) => !f.together || f.together(fitting, f.wanted))) return false;
        needed.push(...places(group, fitting));
      }
      return canFill(needed);
    };
    if (!query.sameDay) return canGive(usable);
    return [...new Set(usable.map((t) => t.day))].some((day) => canGive(usable.filter((t) => t.day === day)));
  }).length;
}

/** Specimens for each patient. Not known for a total volume, because some patients need more tubes for it than others. */
export const perPatient = (query: Query): number | null =>
  query.specimenGroups.some((g) => g.minTotalVolumeMl) ? null : query.specimenGroups.flatMap((g) => places(g, [])).length;
