import type { DuckDBConnection } from "@duckdb/node-api";
import { DOMAINS, tubesFor, type Capability, type Code, type EventType, type Query, type RecordedEvent, type SpecimenGroup, type Undetermined } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";

/** What a hospital has to record before a specimen condition can be checked. "types" is not here: without it there is nothing to count. */
const NEEDS: Record<Exclude<keyof SpecimenGroup, "types">, Capability | undefined> = {
  timing: "specimen-date", minDraws: "specimen-date", donorAge: "donor-age", bodySites: "body-site", minVolumeMl: "volume", minTotalVolumeMl: "volume",
  maxFreezeThawCycles: "freeze-thaw-cycles", maxHoursToProcessing: "hours-to-processing", analyses: "analyses", tubes: undefined,
};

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
  const otherUnit = async ({ type, value }: RecordedEvent, code: Code) => value !== undefined && (await check(DOMAINS[type], code))?.unit !== value.unit;

  /** Something a patient must have. Undefined if the site can't say who does, not even roughly. */
  const must = async (event: RecordedEvent, path: string): Promise<RecordedEvent | undefined> => {
    if (!records(event.type)) { undetermined.push({ path: `${path}.type`, why: "not-recorded" }); return undefined; }
    const codes = await widen(`${path}.codes`, event.codes, DOMAINS[event.type], recordsOnly[event.type], doesNotRecord[event.type]);
    if (!codes) return undefined;
    const { value, result, ...rest } = event;
    for (const code of codes) {
      if (!(await otherUnit(event, code))) continue;
      undetermined.push({ path: `${path}.value`, why: "other-unit", code });
      return { ...rest, codes };
    }
    return { ...event, codes };
  };
  /** Something a patient must not have. Here a wider code would leave out people who fit, so a code goes or stays. */
  const mustNot = async (event: RecordedEvent, path: string): Promise<RecordedEvent | undefined> => {
    if (!records(event.type)) { undetermined.push({ path: `${path}.type`, why: "not-recorded" }); return undefined; }
    const codes: Code[] = [];
    for (const code of event.codes) {
      const known = await check(DOMAINS[event.type], code, recordsOnly[event.type], doesNotRecord[event.type]);
      if (!known?.recorded) undetermined.push({ path: `${path}.codes`, why: "not-recorded", code });
      else if (await otherUnit(event, code)) undetermined.push({ path: `${path}.value`, why: "other-unit", code });
      else codes.push(code);
    }
    return codes.length > 0 ? { ...event, codes } : undefined;
  };

  // No breakdown: a patient counts in only a few groups, so a wider question can lower one.
  const { breakdown: _, sex, has: wanted = [], lacks: unwanted = [], indexEvent: index, specimenGroups, ...rest } = query;
  if (sex && !records("sex")) undetermined.push({ path: "sex", why: "not-recorded" });
  const has: (RecordedEvent | undefined)[] = [], lacks: RecordedEvent[] = [];
  for (const [i, event] of wanted.entries()) has.push(await must(event, `has[${i}]`));
  for (const [i, event] of unwanted.entries()) {
    const kept = await mustNot(event, `lacks[${i}]`);
    if (kept) lacks.push(kept);
  }
  const exact = undetermined.length;
  const indexEvent = index && await must(index, "indexEvent");
  // The first of a wider event can be earlier than the one asked for, so nothing can be placed around it.
  const placed = undetermined.length === exact;

  let countable = records("specimen-type");
  if (!countable) undetermined.push({ path: "specimenGroups[0].types", why: "not-recorded" });
  const groups: SpecimenGroup[] = [];
  for (const [i, group] of specimenGroups.entries()) {
    const path = `specimenGroups[${i}]`;
    const kept = { ...group };
    for (const field of Object.keys(NEEDS) as (keyof typeof NEEDS)[]) {
      if (group[field] === undefined || (records(NEEDS[field]) && (field !== "timing" || placed))) continue;
      undetermined.push({ path: `${path}.${field}`, why: "not-recorded" });
      // Draws on so many days are at least that many specimens.
      if (field === "minDraws" && tubesFor(group) > 1) kept.tubes = tubesFor(group) as NonNullable<SpecimenGroup["tubes"]>;
      delete kept[field];
    }
    for (const type of group.types) {
      if (await check("Specimen", type)) continue;
      undetermined.push({ path: `${path}.types`, why: "not-recorded", code: type });
      countable = false;
    }
    if (kept.bodySites) {
      const sites = await widen(`${path}.bodySites`, kept.bodySites, "Spec Anatomic Site");
      if (sites) kept.bodySites = sites;
      else delete kept.bodySites;
    }
    groups.push(kept);
  }
  if (!countable || has.includes(undefined) || (index && !indexEvent)) return { checkable: undefined, undetermined };
  return {
    checkable: {
      ...rest, ...(sex && records("sex") && { sex }), ...(has.length > 0 && { has: has as RecordedEvent[] }), ...(lacks.length > 0 && { lacks }),
      ...(indexEvent && { indexEvent }), specimenGroups: groups,
    },
    undetermined,
  };
}
