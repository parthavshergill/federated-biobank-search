import type { DuckDBConnection } from "@duckdb/node-api";
import type { Capability, Code, EventType, Query, RecordedEvent, SpecimenGroup, Use } from "@fbs/contracts";
import type { SitePack } from "@fbs/site/pack";

// Counts a question the slow, obvious way: every person in the store in memory, one at a time. It exists to disagree
// with apps/site/src/runner.ts when that is wrong, so it must not import from it or copy how it works. When the
// meaning of a question changes, change it here from the description in the contract, not from the SQL.

/** Days are whole numbers, and null means not recorded. */
export interface Tube {
  type: string; bodySite: string | null; day: number; donorAge: number | null; ml: number | null; thaws: number | null; hours: number | null;
  inStock: boolean; wasSplit: boolean; analyses: string[]; uses: string[];
}
export interface Entry { type: EventType; code: string; day: number; value: number | null; result: string | null }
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
  const events = (type: EventType, table: string, concept: string, date: string, more = "NULL AS value, NULL AS result") =>
    `SELECT person_id::VARCHAR AS id, '${type}' AS type, ${code(concept)} AS code, ${date} - DATE '1900-01-01' AS day, ${more} FROM ${table}`;
  for (const { id, ...entry } of await rows<Entry & { id: string }>([
    events("diagnosis", "condition_occurrence", "condition_concept_id", "condition_start_date"),
    events("treatment", "drug_exposure", "drug_concept_id", "drug_exposure_start_date"),
    events("procedure", "procedure_occurrence", "procedure_concept_id", "procedure_date"),
    events("measurement", "measurement", "measurement_concept_id", "measurement_date", `value_as_number AS value, ${code("value_as_concept_id")} AS result`),
    events("observation", "observation", "observation_concept_id", "observation_date"),
  ].join(" UNION ALL ") + " ORDER BY ALL")) {
    people.get(id)!.entries.push({ ...entry, day: Number(entry.day) });
  }
  for (const { id, ...tube } of await rows<Tube & { id: string }>(`
    SELECT s.person_id::VARCHAR AS id, ${code("specimen_concept_id")} AS type, ${code("anatomic_site_concept_id")} AS "bodySite", specimen_date - DATE '1900-01-01' AS day,
      donor_age AS "donorAge", volume_ml AS ml, freeze_thaw_cycles AS thaws, hours_to_processing AS hours, is_available AS "inStock",
      EXISTS (FROM specimen_inventory child WHERE child.parent_specimen_id = s.specimen_id) AS "wasSplit",
      ARRAY(SELECT analysis FROM specimen_analysis a WHERE a.specimen_id = s.specimen_id ORDER BY 1) AS analyses,
      ARRAY(SELECT permitted_use FROM specimen_permitted_use u WHERE u.specimen_id = s.specimen_id ORDER BY 1) AS uses
    FROM specimen s JOIN specimen_inventory USING (specimen_id) ORDER BY s.specimen_id`)) {
    people.get(id)!.tubes.push({ ...tube, day: Number(tube.day) });
  }
  const wider = new Map((await rows<{ code: string; domain: string; codes: string[] }>(`
    SELECT c.vocabulary_id || ':' || c.concept_code AS code, c.domain_id AS domain, list(${code("ancestor_concept_id")} ORDER BY ancestor_concept_id) AS codes
    FROM concept c JOIN concept_ancestor ON descendant_concept_id = c.concept_id GROUP BY ALL ORDER BY 1`)).map(({ code, ...rest }) => [code, rest]));
  const units = new Map((await rows<{ code: string; unit: string }>(`SELECT ${code("measurement_concept_id")} AS code, unit FROM measurement_unit`)).map((u) => [u.code, u.unit]));
  return { people: [...people.values()], wider, units };
}

const falls = (store: Store, code: string | null, under: Code[]) => code !== null && under.some((u) => store.wider.get(code)!.codes.includes(key(u)));

function matches(store: Store, entry: Entry, asked: RecordedEvent) {
  if (entry.type !== asked.type || !falls(store, entry.code, asked.codes)) return false;
  if (asked.value?.min !== undefined && (entry.value === null || entry.value < asked.value.min)) return false;
  if (asked.value?.max !== undefined && (entry.value === null || entry.value > asked.value.max)) return false;
  return !asked.result || entry.result === { positive: "LOINC:LA6576-8", negative: "LOINC:LA6577-6" }[asked.result];
}

type Value<K extends keyof SpecimenGroup> = NonNullable<SpecimenGroup[K]>;
interface Field<V> {
  needs: Capability | null;
  /** True of one tube. indexDay is the first day of the indexEvent. */
  tube?: (tube: Tube, wanted: V, indexDay: number, store: Store) => boolean;
  /** True of all the person's tubes that passed every tube test. */
  together?: (tubes: Tube[], wanted: V) => boolean;
}
/** What each part of a specimen group means. A new one in the contract doesn't compile until it is described here. */
export const FIELDS: { [K in keyof Required<SpecimenGroup>]: Field<Value<K>> } = {
  types: { needs: "specimen-type", tube: (t, types, _, store) => falls(store, t.type, types) },
  bodySites: { needs: "body-site", tube: (t, sites, _, store) => falls(store, t.bodySite, sites) },
  timing: { needs: "specimen-date", tube: (t, { when, withinDays = Infinity }, indexDay) => {
    const daysAfter = when === "after" ? t.day - indexDay : indexDay - t.day;
    return daysAfter > 0 && daysAfter <= withinDays;
  } },
  donorAge: { needs: "donor-age", tube: (t, { from = 0, under = Infinity }) => t.donorAge !== null && t.donorAge >= from && t.donorAge < under },
  minVolumeMl: { needs: "volume", tube: (t, least) => t.ml !== null && t.ml >= least },
  maxFreezeThawCycles: { needs: "freeze-thaw-cycles", tube: (t, most) => t.thaws !== null && t.thaws <= most },
  maxHoursToProcessing: { needs: "hours-to-processing", tube: (t, most) => t.hours !== null && t.hours <= most },
  availableNow: { needs: null, tube: (t) => t.inStock },
  analyses: { needs: "analyses", tube: (t, wanted) => wanted.every((a) => t.analyses.includes(a)) },
  minTotalVolumeMl: { needs: "volume", together: (tubes, least) => Math.round(tubes.reduce((sum, t) => sum + (t.ml ?? 0), 0) * 1e6) / 1e6 >= least },
  minDraws: { needs: "specimen-date", together: (tubes, least) => new Set(tubes.map((t) => t.day)).size >= least },
};
const fieldsOf = (group: SpecimenGroup) => Object.entries(group).map(([name, wanted]) => ({ wanted, ...(FIELDS[name as keyof SpecimenGroup] as Field<unknown>) }));

/** The type's published terms leave out one of the uses. */
const notOffered = (pack: SitePack, type: string, uses: Use[]) =>
  pack.terms.some((t) => t.specimenTypes.some((s) => key(s) === type) && !uses.every((use) => t.permittedUses.includes(use)));

/** What the hospital should say before it looks at any patient. An indeterminate answer can come with an upper limit. */
export function expectedStatus(store: Store, pack: SitePack, query: Query): "indeterminate" | "declined" | "counted" {
  for (const { types } of query.specimenGroups) {
    const priced = [...store.wider.keys()].filter((type) => falls(store, type, types) && pack.terms.some((t) => t.specimenTypes.some((s) => key(s) === type)));
    if (priced.length > 0 && priced.every((type) => notOffered(pack, type, query.intendedUse))) return "declined";
  }
  const events = [...(query.has ?? []), ...(query.lacks ?? []), ...(query.indexEvent ? [query.indexEvent] : [])];
  const needs = [...events.map((e) => e.type), ...(query.sex ? ["sex" as const] : []), ...query.specimenGroups.flatMap((g) => fieldsOf(g).flatMap((f) => f.needs ?? []))];
  if (needs.some((n) => !pack.capabilities.includes(n))) return "indeterminate";
  for (const { type, codes, value } of events) {
    for (const code of codes) {
      if (pack.recordsOnly[type] && !falls(store, key(code), pack.recordsOnly[type])) return "indeterminate";
      if (falls(store, key(code), pack.doesNotRecord[type] ?? [])) return "indeterminate";
      if (value && store.units.get(key(code)) !== value.unit) return "indeterminate";
    }
  }
  return "counted";
}

/** A name for a group that is the same for groups that mean the same. A total that any one tube reaches means nothing. */
function meaning({ minTotalVolumeMl: total, ...group }: SpecimenGroup): string {
  const sorted = (value: unknown): unknown => Array.isArray(value) ? [...new Set(value.map((v) => JSON.stringify(sorted(v))))].sort()
    : value && typeof value === "object" ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]) : value;
  return JSON.stringify([sorted(group), total !== undefined && total > (group.minVolumeMl ?? 0) ? total : null]);
}

export interface Counts { patients: number; specimens: number; availableSpecimens: number; byGroup: number[] }

export function count(store: Store, pack: SitePack, query: Query): Counts {
  const cap = pack.release.maxSpecimensPerPatient;
  const groups = query.specimenGroups.filter((g, i, all) => all.findIndex((other) => meaning(other) === meaning(g)) === i);
  const share = Math.max(1, Math.floor(cap / groups.length));
  const total: Counts = { patients: 0, specimens: 0, availableSpecimens: 0, byGroup: groups.map(() => 0) };
  for (const person of store.people) {
    const on = (event: RecordedEvent) => person.entries.filter((entry) => matches(store, entry, event));
    if (query.sex && person.sex !== query.sex) continue;
    if (query.has?.some((e) => on(e).length === 0) || query.lacks?.some((e) => on(e).length > 0)) continue;
    const indexDay = query.indexEvent ? Math.min(...on(query.indexEvent).map((e) => e.day)) : 0;
    if (indexDay === Infinity) continue;
    const usable = person.tubes.filter((t) => !t.wasSplit && query.intendedUse.every((use) => t.uses.includes(use)) && !notOffered(pack, t.type, query.intendedUse));
    const found = groups.map((group) => {
      const fields = fieldsOf(group);
      const tubes = usable.filter((t) => fields.every((f) => !f.tube || f.tube(t, f.wanted, indexDay, store)));
      return fields.every((f) => !f.together || f.together(tubes, f.wanted)) ? tubes : [];
    });
    if (found.some((tubes) => tubes.length === 0)) continue;
    const all = [...new Set(found.flat())], inStock = (tubes: Tube[]) => tubes.filter((t) => t.inStock).length;
    total.patients++;
    total.specimens += Math.min(cap, all.length);
    total.availableSpecimens += Math.min(cap, inStock(all));
    found.forEach((tubes, i) => { total.byGroup[i]! += Math.min(share, inStock(tubes)); });
  }
  return total;
}
