import type { DuckDBConnection } from "@duckdb/node-api";
import { DOMAINS, SPECIMEN_FIELDS, tubesFor, type Capability, type Code, type Query, type RecordedEvent, type SpecimenField, type SpecimenGroup, type TimedEvent, type Timing, type Undetermined } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";

/** What a hospital has to record before it can check a condition on a patient's specimens together. A single specimen's are in SPECIMEN_FIELDS. */
const NEEDS = { timing: "specimen-date", minDraws: "specimen-date", minTotalVolumeMl: "volume" } as const;

const NORMAL_RANGE: RecordedEvent["result"][] = ["above-normal", "below-normal"];

/**
 * One row if the code exists as this kind of thing: how it is measured, whether the site records it, and if not,
 * the closest wider codes that it does record: a patient could be under any of them. $4 lists what a site records of this kind (empty for
 * everything) and $5 what it doesn't.
 */
export const CODE_CHECK_SQL = `
WITH wider AS (
  SELECT a.descendant_concept_id AS id, p.concept_id AS wider_id, p.domain_id, p.vocabulary_id AS system, p.concept_code AS code, p.vocabulary_id || ':' || p.concept_code AS key
  FROM concept_ancestor a JOIN concept p ON p.concept_id = a.ancestor_concept_id),
recorded AS (
  SELECT c.concept_id, c.domain_id, ($4 = '' OR EXISTS (FROM wider w WHERE w.id = c.concept_id AND list_contains(string_split($4, ' '), w.key)))
    AND NOT EXISTS (FROM wider w WHERE w.id = c.concept_id AND list_contains(string_split($5, ' '), w.key)) AS recorded
  FROM concept c WHERE c.domain_id = $1)
SELECT (SELECT unit FROM measurement_unit WHERE measurement_concept_id = c.concept_id) AS unit, r.recorded,
  (SELECT list({'system': w.system, 'code': w.code} ORDER BY w.code) FROM wider w JOIN recorded o ON o.concept_id = w.wider_id AND o.recorded
   WHERE w.id = c.concept_id AND NOT EXISTS (FROM wider n JOIN recorded r ON r.concept_id = n.wider_id AND r.recorded JOIN concept_ancestor a ON a.descendant_concept_id = n.wider_id
     WHERE n.id = w.id AND a.ancestor_concept_id = w.wider_id AND n.wider_id != w.wider_id)) AS instead
FROM concept c JOIN recorded r USING (concept_id) WHERE c.vocabulary_id = $2 AND c.concept_code = $3`.trim();

interface Checked { unit: string | null; recorded: boolean; instead: Code[] | null }

export interface Coverage {
  /** The question with every condition the site can't check left out or widened. Undefined if what remains would be about other people. */
  checkable: Query | undefined;
  undetermined: Undetermined[];
}

/**
 * What a site can check of a question. Everyone who fits the question also fits what is left of it, so a count
 * of that is an upper limit. Decided by the vocabulary and the site's settings, never by its patients: otherwise
 * "indeterminate" would say something about them.
 */
export async function coverage(db: DuckDBConnection, query: Query, { capabilities, recordsOnly, doesNotRecord }: Pick<SitePack, "capabilities" | "recordsOnly" | "doesNotRecord">): Promise<Coverage> {
  const undetermined: Undetermined[] = [];
  const records = (capability: Capability | undefined) => !capability || capabilities.includes(capability);
  const list = (codes: Code[] = []) => codes.map((c) => `${c.system}:${c.code}`).join(" ");
  const check = async (domain: string, { system, code }: Code, only?: Code[], not?: Code[]) =>
    (await db.runAndReadAll(CODE_CHECK_SQL, [domain, system, code, list(only), list(not)])).getRowObjectsJson()[0] as unknown as Checked | undefined;
  const unique = (codes: Code[]) => [...new Map(codes.map((c) => [`${c.system}:${c.code}`, c])).values()];

  /** Any of these codes counts, so one that can't be widened leaves the whole list open. */
  const widen = async (path: string, codes: Code[], domain: string, only?: Code[], not?: Code[]) => {
    const found: Code[] = [];
    let whole = true;
    for (const code of codes) {
      const known = await check(domain, code, only, not);
      if (known?.recorded) { found.push(code); continue; }
      undetermined.push({ path, why: "not-recorded", code, ...(known?.instead && { usedInstead: known.instead }) });
      if (known?.instead) found.push(...known.instead);
      else whole = false;
    }
    return whole ? unique(found) : undefined;
  };
  /** What the site can't check of a number it has: it is in another unit, or came without a normal range. */
  const unchecked = async ({ type, value, result }: RecordedEvent, code: Code): Promise<{ part: "value" | "result"; why: Undetermined["why"] } | undefined> => {
    if (value === undefined && !NORMAL_RANGE.includes(result)) return undefined;
    const unit = (await check(DOMAINS[type], code))?.unit;
    if (value !== undefined && unit !== value.unit) return { part: "value", why: "other-unit" };
    return NORMAL_RANGE.includes(result) && (!unit || !records("reference-range")) ? { part: "result", why: "not-recorded" } : undefined;
  };

  /** The treatments that an observation is about, or wider ones. Undefined if the site can't say. */
  const treatments = async (codes: Code[], path: string) => {
    if (records("observation-treatment")) return widen(`${path}.onTreatment`, codes, DOMAINS.treatment, recordsOnly.treatment, doesNotRecord.treatment);
    undetermined.push({ path: `${path}.onTreatment`, why: "not-recorded" });
    return undefined;
  };

  /** Something a patient must have, whenever it was. Undefined if the site can't say who does, not even roughly. */
  const wider = async (event: RecordedEvent, path: string): Promise<RecordedEvent | undefined> => {
    if (!records(event.type)) { undetermined.push({ path: `${path}.type`, why: "not-recorded" }); return undefined; }
    const codes = await widen(`${path}.codes`, event.codes, DOMAINS[event.type], recordsOnly[event.type], doesNotRecord[event.type]);
    if (!codes) return undefined;
    const { onTreatment, ...kept } = { ...event, codes };
    const about = onTreatment && await treatments(onTreatment, path);
    if (about) Object.assign(kept, { onTreatment: about });
    for (const code of codes) {
      const problem = await unchecked(kept, code);
      if (!problem) continue;
      undetermined.push({ path: `${path}.${problem.part}`, why: problem.why, code });
      delete kept[problem.part];
    }
    return kept;
  };
  /**
   * When something was. If the site can only tell roughly which event that refers to, the timing goes and what is left is that the patient has the
   * wider event: its first can be earlier than the first of the one asked for, and its last later. Around any of them still holds.
   */
  const place = async (timing: Timing, path: string, dated = true): Promise<{ timing?: Timing; has?: RecordedEvent } | undefined> => {
    const before = undetermined.length;
    const event = await wider(timing.event, `${path}.event`);
    if (!event) return undefined;
    if (dated && (undetermined.length === before || timing.occurrence === "any")) return { timing: { ...timing, event } };
    undetermined.push({ path, why: "not-recorded" });
    return { has: event };
  };
  const implied: RecordedEvent[] = [];
  const must = async ({ timing, ...event }: TimedEvent, path: string, alone = true): Promise<TimedEvent | undefined> => {
    const kept = await wider(event, path);
    const placed = timing && await place(timing, `${path}.timing`);
    if (!kept || (timing && !placed)) return undefined;
    if (alone && placed?.has) implied.push(placed.has);
    return { ...kept, ...(placed?.timing && { timing: placed.timing }) };
  };
  /** Something a patient must not have. Here a wider code would leave out people who fit, so a code goes or stays. */
  const mustNot = async ({ timing, ...event }: TimedEvent, path: string): Promise<TimedEvent | undefined> => {
    if (!records(event.type)) { undetermined.push({ path: `${path}.type`, why: "not-recorded" }); return undefined; }
    if (timing) {
      const before = undetermined.length;
      await wider(timing.event, `${path}.timing.event`);
      if (undetermined.length > before) {
        undetermined.push(...undetermined.splice(before).map(({ usedInstead: _, ...rest }) => rest), { path, why: "not-recorded" });
        return undefined;
      }
    }
    const sure = async (codes: Code[], at: string, domain: string, only?: Code[], not?: Code[]) => {
      const found: Code[] = [];
      for (const code of codes) {
        if ((await check(domain, code, only, not))?.recorded) found.push(code);
        else undetermined.push({ path: `${path}.${at}`, why: "not-recorded", code });
      }
      return found;
    };
    const about = event.onTreatment && records("observation-treatment") ? await sure(event.onTreatment, "onTreatment", DOMAINS.treatment, recordsOnly.treatment, doesNotRecord.treatment) : [];
    if (event.onTreatment && !records("observation-treatment")) undetermined.push({ path: `${path}.onTreatment`, why: "not-recorded" });
    const codes: Code[] = [];
    for (const code of await sure(event.codes, "codes", DOMAINS[event.type], recordsOnly[event.type], doesNotRecord[event.type])) {
      const problem = await unchecked(event, code);
      if (problem) undetermined.push({ path: `${path}.${problem.part}`, why: problem.why, code });
      else codes.push(code);
    }
    if (codes.length === 0 || (event.onTreatment && about.length === 0)) return undefined;
    return { ...event, codes, ...(event.onTreatment && { onTreatment: about }), ...(timing && { timing }) };
  };

  // No breakdown: a patient counts in only a few groups, so a wider question can lower one.
  const { breakdown: _, sex, has: wanted = [], hasAnyOf: either = [], lacks: unwanted = [], specimenGroups, sameDay, ...rest } = query;
  if (sex && !records("sex")) undetermined.push({ path: "sex", why: "not-recorded" });
  const has: (TimedEvent | undefined)[] = [], hasAnyOf: (TimedEvent | undefined)[][] = [], lacks: TimedEvent[] = [];
  for (const [i, event] of wanted.entries()) has.push(await must(event, `has[${i}]`));
  for (const [i, events] of either.entries()) {
    hasAnyOf.push([]);
    for (const [j, event] of events.entries()) hasAnyOf[i]!.push(await must(event, `hasAnyOf[${i}][${j}]`, false));
  }
  for (const [i, event] of unwanted.entries()) {
    const kept = await mustNot(event, `lacks[${i}]`);
    if (kept) lacks.push(kept);
  }

  let countable = records("specimen-type");
  if (!countable) undetermined.push({ path: "specimenGroups[0].types", why: "not-recorded" });
  const groups: SpecimenGroup[] = [];
  for (const [i, group] of specimenGroups.entries()) {
    const path = `specimenGroups[${i}]`;
    const kept = { ...group };
    for (const type of group.types) {
      if (await check("Specimen", type)) continue;
      undetermined.push({ path: `${path}.types`, why: "not-recorded", code: type });
      countable = false;
    }
    for (const name of Object.keys(SPECIMEN_FIELDS) as SpecimenField[]) {
      const field = SPECIMEN_FIELDS[name];
      if (group[name] === undefined) continue;
      if (!records(field.needs)) { undetermined.push({ path: `${path}.${name}`, why: "not-recorded" }); delete kept[name]; continue; }
      if (field.kind !== "codes") continue;
      const codes = await widen(`${path}.${name}`, group[name] as Code[], field.domain);
      if (codes) Object.assign(kept, { [name]: codes });
      else delete kept[name];
    }
    if (group.timing) {
      const placed = await place(group.timing, `${path}.timing`, records(NEEDS.timing));
      if (!placed) countable = false;
      if (placed?.has) implied.push(placed.has);
      if (placed?.timing) kept.timing = placed.timing;
      else delete kept.timing;
    }
    for (const name of ["minDraws", "minTotalVolumeMl"] as const) {
      if (group[name] === undefined || records(NEEDS[name])) continue;
      undetermined.push({ path: `${path}.${name}`, why: "not-recorded" });
      delete kept[name];
      // Draws on so many days are at least that many specimens.
      if (name === "minDraws") kept.tubes = tubesFor(group) as NonNullable<SpecimenGroup["tubes"]>;
    }
    groups.push(kept);
  }
  if (sameDay && !records("specimen-date")) undetermined.push({ path: "sameDay", why: "not-recorded" });
  if (!countable || has.includes(undefined) || hasAnyOf.some((events) => events.includes(undefined))) return { checkable: undefined, undetermined };
  const required = [...has, ...implied] as TimedEvent[];
  return {
    checkable: {
      ...rest, ...(sex && records("sex") && { sex }), ...(required.length > 0 && { has: required }), ...(hasAnyOf.length > 0 && { hasAnyOf: hasAnyOf as TimedEvent[][] }), ...(lacks.length > 0 && { lacks }),
      specimenGroups: groups, ...(sameDay && records("specimen-date") && { sameDay }),
    },
    undetermined,
  };
}
