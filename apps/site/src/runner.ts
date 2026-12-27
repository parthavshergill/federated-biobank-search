import type { DuckDBConnection } from "@duckdb/node-api";
import { breakdownGroups, DOMAINS, eventsIn, type Breakdown, type Code, type EventType, type Query, type RecordedEvent, type SiteAnswer } from "@fbs/contracts";
import { GROUPS_PER_PATIENT, perGroup } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import type { Step } from "./tracer.ts";

/** Exact, so for the release gate only. */
export interface RawCounts {
  patients: number;
  specimens: number;
  availableSpecimens: number;
  /** Available specimens per specimen group. */
  byGroup: number[];
}

type Param = string | number;

interface Compiled {
  /** The named subqueries, in the order they can run. */
  parts: { name: string; sql: string }[];
  /** Counts what the last part found. */
  count: string;
  params: Param[];
}

/** LOINC answer codes. */
const RESULT_CODES = { positive: "LA6576-8", negative: "LA6577-6" };

/** Where each kind of event is stored. */
const EVENTS: Record<EventType, { table: string; concept: string; date: string }> = {
  diagnosis: { table: "condition_occurrence", concept: "condition_concept_id", date: "condition_start_date" },
  treatment: { table: "drug_exposure", concept: "drug_concept_id", date: "drug_exposure_start_date" },
  procedure: { table: "procedure_occurrence", concept: "procedure_concept_id", date: "procedure_date" },
  measurement: { table: "measurement", concept: "measurement_concept_id", date: "measurement_date" },
  observation: { table: "observation", concept: "observation_concept_id", date: "observation_date" },
};

export interface Rules {
  /** One patient adds at most this many to each specimen count, because the noise that hides them has to be as large. */
  maxPerPatient: number;
  /** Specimen types the hospital doesn't offer for the intended use. */
  notOffered: Code[];
}

/** Turns a question into parameterised SQL over the store. */
function compile(query: Query, { maxPerPatient, notOffered }: Rules): Compiled {
  const params: Param[] = [];
  const bind = (value: Param) => `$${params.push(value)}`;

  const codeList = (codes: Code[]) => codes.map((c) => `(${bind(c.system)}, ${bind(c.code)})`).join(", ");
  // Concepts for the given codes and everything narrower.
  const conceptsFor = (codes: Code[]) => `
    SELECT a.descendant_concept_id FROM concept_ancestor a
    JOIN concept c ON c.concept_id = a.ancestor_concept_id
    WHERE (c.vocabulary_id, c.concept_code) IN (${codeList(codes)})`;

  const eventRows = ({ type, codes, value, result }: RecordedEvent) => {
    const { table, concept } = EVENTS[type];
    const tests = [`${concept} IN (${conceptsFor(codes)})`];
    if (value?.min !== undefined) tests.push(`value_as_number >= ${bind(value.min)}`);
    if (value?.max !== undefined) tests.push(`value_as_number <= ${bind(value.max)}`);
    if (result) tests.push(`value_as_concept_id = (SELECT concept_id FROM concept WHERE vocabulary_id = 'LOINC' AND concept_code = ${bind(RESULT_CODES[result])})`);
    return `FROM ${table}
      WHERE ${tests.join("\n        AND ")}`;
  };
  const people = (event: RecordedEvent) => `SELECT DISTINCT person_id ${eventRows(event)}`;

  const must = (query.has ?? []).map(people);
  if (query.sex) {
    must.push(`SELECT person_id FROM person
      WHERE gender_concept_id = (SELECT concept_id FROM concept WHERE vocabulary_id = 'Gender' AND concept_code = ${bind(query.sex === "female" ? "F" : "M")})`);
  }
  if (must.length === 0) must.push("SELECT person_id FROM person");
  const mustNot = (query.lacks ?? []).map((event) => `\nEXCEPT\n${people(event)}`);
  const parts = [{ name: "cohort", sql: `
      ${must.length > 1 ? `(${must.join("\nINTERSECT\n")})` : must[0]}${mustNot.join("")}` }];

  if (query.indexEvent) {
    parts.push({ name: "index_event", sql: `
      SELECT person_id, min(${EVENTS[query.indexEvent.type].date}) AS index_date
      ${eventRows(query.indexEvent)}
      GROUP BY person_id` });
  }
  const eventJoin = query.indexEvent ? "JOIN index_event USING (person_id)" : "";

  const groups = query.specimenGroups.map((group, i) => {
    const { timing, donorAge, analyses } = group;
    const tests = [`s.specimen_concept_id IN (${conceptsFor(group.types)})`];
    if (group.bodySites) tests.push(`s.anatomic_site_concept_id IN (${conceptsFor(group.bodySites)})`);
    if (timing) {
      const before = timing.when === "before";
      tests.push(`s.specimen_date ${before ? "<" : ">"} index_date`);
      if (timing.withinDays) tests.push(`s.specimen_date ${before ? ">= index_date -" : "<= index_date +"} ${bind(timing.withinDays)}::INT`);
    }
    if (donorAge?.from !== undefined) tests.push(`inv.donor_age >= ${bind(donorAge.from)}`);
    if (donorAge?.under !== undefined) tests.push(`inv.donor_age < ${bind(donorAge.under)}`);
    if (group.minVolumeMl !== undefined) tests.push(`inv.volume_ml >= ${bind(group.minVolumeMl)}`);
    if (group.maxFreezeThawCycles !== undefined) tests.push(`inv.freeze_thaw_cycles <= ${bind(group.maxFreezeThawCycles)}`);
    if (group.maxHoursToProcessing !== undefined) tests.push(`inv.hours_to_processing <= ${bind(group.maxHoursToProcessing)}`);
    for (const analysis of analyses ?? []) tests.push(`s.specimen_id IN (SELECT specimen_id FROM specimen_analysis WHERE analysis = ${bind(analysis)})`);
    if (group.availableNow) tests.push("inv.is_available");
    for (const use of query.intendedUse) tests.push(`s.specimen_id IN (SELECT specimen_id FROM specimen_permitted_use WHERE permitted_use = ${bind(use)})`);
    // Exactly these types, not narrower ones, as in the published terms.
    if (notOffered.length > 0) tests.push(`s.specimen_concept_id NOT IN (
          SELECT concept_id FROM concept WHERE (vocabulary_id, concept_code) IN (${codeList(notOffered)}))`);
    // A tube that was split is history; only its aliquots can still be requested.
    tests.push(`s.specimen_id NOT IN (
          SELECT parent_specimen_id FROM specimen_inventory WHERE parent_specimen_id IS NOT NULL)`);
    // What a patient's specimens have to come to together, once everything above has picked them. Rounded, or 0.1 mL fifty times falls short of 5.
    const together: string[] = [];
    if (group.minTotalVolumeMl !== undefined) together.push(`round(sum(inv.volume_ml) OVER (PARTITION BY s.person_id), 6) >= ${bind(group.minTotalVolumeMl)}`);
    if (group.minDraws !== undefined) together.push(`count(DISTINCT s.specimen_date) OVER (PARTITION BY s.person_id) >= ${bind(group.minDraws)}`);
    parts.push({ name: `group_${i}`, sql: `
      SELECT s.person_id, s.specimen_id, inv.is_available
      FROM specimen s
      JOIN cohort USING (person_id) ${eventJoin}
      JOIN specimen_inventory inv USING (specimen_id)
      WHERE ${tests.join("\n        AND ")}${together.length > 0 ? `\n      QUALIFY ${together.join("\n        AND ")}` : ""}` });
    return `group_${i}`;
  });
  parts.push({ name: "matched", sql: groups.map((g) => `SELECT DISTINCT person_id FROM ${g}`).join("\nINTERSECT\n") });
  // UNION, not UNION ALL: a specimen that fits two groups is still one specimen.
  parts.push({ name: "matched_specimens", sql: `
      SELECT * FROM (
      ${groups.map((g) => `SELECT * FROM ${g}`).join(" UNION ")})
      SEMI JOIN matched USING (person_id)` });

  const count = `
    SELECT count(*)::INT AS patients,
           coalesce(sum(least(n, ${maxPerPatient})), 0)::INT AS specimens,
           coalesce(sum(least(n_available, ${maxPerPatient})), 0)::INT AS "availableSpecimens",
           [${groups.map((g) => `(
             SELECT coalesce(sum(least(n, ${perGroup(maxPerPatient, groups.length)})), 0)::INT
             FROM (SELECT count(*) AS n FROM ${g} SEMI JOIN matched USING (person_id) WHERE is_available GROUP BY person_id))`).join(", ")}] AS "byGroup"
    FROM (
      SELECT count(*) AS n, count(*) FILTER (is_available) AS n_available
      FROM matched_specimens GROUP BY person_id)`;
  return { parts, count, params };
}

const counts = async (db: DuckDBConnection, sql: string, params: Param[]) =>
  (await db.runAndReadAll(sql, params)).getRowObjectsJson()[0] as unknown as RawCounts;

/** What each breakdown splits by, for one specimen. NULL means the last group. */
const SPLITS: Record<Breakdown, string> = {
  "specimen-type": "(SELECT concept_code FROM concept WHERE concept_id = s.specimen_concept_id)",
  "collection-year": "year(s.specimen_date)::VARCHAR",
  "donor-age": "CASE WHEN inv.donor_age >= 90 THEN '90+' ELSE (inv.donor_age // 10 * 10) || '-' || (inv.donor_age // 10 * 10 + 9) END",
  sex: "(SELECT CASE concept_code WHEN 'F' THEN 'female' WHEN 'M' THEN 'male' END FROM concept WHERE concept_id = p.gender_concept_id)",
};

/**
 * Patients per group. A patient in too many groups stays in a few picked by
 * hash, so that no group reads low more than another. The pick looks at nobody else,
 * or the noise wouldn't cover it.
 */
export function breakdownSql(by: Breakdown, dataAsOf: string): string {
  const groups = breakdownGroups(by, dataAsOf);
  return `
    SELECT value, count(*)::INT AS patients
    FROM (
      SELECT m.person_id, CASE WHEN ${SPLITS[by]} IN (${groups.map((g) => `'${g}'`).join(", ")}) THEN ${SPLITS[by]} ELSE '${groups.at(-1)}' END AS value
      FROM matched_specimens m
      JOIN specimen s USING (specimen_id)
      JOIN specimen_inventory inv USING (specimen_id)
      JOIN person p ON p.person_id = m.person_id
      GROUP BY 1, 2
      QUALIFY row_number() OVER (PARTITION BY m.person_id ORDER BY hash(m.person_id, value)) <= ${GROUPS_PER_PATIENT[by]})
    GROUP BY value`;
}
const groupCounts = async (db: DuckDBConnection, sql: string, params: Param[]) =>
  new Map((await db.runAndReadAll(sql, params)).getRows() as [string, number][]);

/** Exact patients per group. For the release gate only. */
export async function runBreakdown(db: DuckDBConnection, query: Query, notOffered: Code[], by: Breakdown, dataAsOf: string): Promise<Map<string, number>> {
  const { parts, params } = compile(query, { maxPerPatient: 1, notOffered });
  return groupCounts(db, `WITH ${parts.map((p) => `${p.name} AS (${p.sql})`).join(",\n")} ${breakdownSql(by, dataAsOf)}`, params);
}

/** The whole question as one statement. */
export async function runQuery(db: DuckDBConnection, query: Query, rules: Rules): Promise<RawCounts> {
  const { parts, count, params } = compile(query, rules);
  return counts(db, `WITH ${parts.map((p) => `${p.name} AS (${p.sql})`).join(",\n")} ${count}`, params);
}

/**
 * The same SQL, but each named subquery runs alone into a temporary table so that
 * it can be timed. A little slower, and only for tracing.
 */
export async function runQueryInSteps(db: DuckDBConnection, query: Query, rules: Rules, step: Step): Promise<RawCounts> {
  const { parts, count, params } = compile(query, rules);
  const last = parts.pop()!;
  const save = ({ name, sql }: Compiled["parts"][number]) => {
    const own: Param[] = [];
    const renumbered = sql.replaceAll(/\$(\d+)/g, (_, n) => `$${own.push(params[Number(n) - 1]!)}`);
    return db.run(`CREATE OR REPLACE TEMP TABLE ${name} AS ${renumbered}`, own);
  };
  try {
    for (const part of parts) await step(part.name, "sql", readable(part.sql, params), () => save(part));
    return await step(last.name, "sql", `${readable(last.sql, params)};\n\n${readable(count, params)}`, async () => {
      await save(last);
      return counts(db, count, []);
    });
  } finally {
    for (const { name } of [...parts, last]) await db.run(`DROP TABLE IF EXISTS temp.${name}`);
  }
}

/** For people: the question's codes in place, and indented by bracket depth. */
function readable(sql: string, params: Param[]): string {
  let depth = 0;
  return sql.replaceAll(/\$(\d+)/g, (_, n) => { const p = params[Number(n) - 1]; return typeof p === "number" ? String(p) : `'${p}'`; }).split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
    const indented = "  ".repeat(depth) + line;
    depth += line.split("(").length - line.split(")").length;
    return indented;
  }).join("\n");
}

/** One row if the code exists as this kind of thing, saying how it is measured and whether it falls under any of the given codes. */
export const CODE_CHECK_SQL = `
WITH wider AS (
  SELECT a.descendant_concept_id AS concept_id, p.vocabulary_id || ':' || p.concept_code AS code
  FROM concept_ancestor a JOIN concept p ON p.concept_id = a.ancestor_concept_id)
SELECT (SELECT unit FROM measurement_unit WHERE measurement_concept_id = c.concept_id) AS unit,
  EXISTS (FROM wider w WHERE w.concept_id = c.concept_id AND list_contains(string_split($4, ' '), w.code)) AS listed,
  EXISTS (FROM wider w WHERE w.concept_id = c.concept_id AND list_contains(string_split($5, ' '), w.code)) AS left_out
FROM concept c WHERE c.domain_id = $1 AND c.vocabulary_id = $2 AND c.concept_code = $3`.trim();

export type UnansweredCode = NonNullable<Extract<SiteAnswer, { status: "cannot-answer" }>["codes"]>[number];

/** The codes the site can't speak for: not in its vocabulary, not something it records, or in another unit. Looks at no patients. */
export async function unansweredCodes(db: DuckDBConnection, query: Query, { recordsOnly, doesNotRecord }: Pick<SitePack, "recordsOnly" | "doesNotRecord">): Promise<UnansweredCode[]> {
  const found = new Map<string, UnansweredCode>();
  const add = ({ system, code }: Code, why: UnansweredCode["why"]) => {
    const key = `${system}:${code}`;
    if (found.get(key)?.why !== "not-recorded") found.set(key, { system, code, why });
  };
  const keys = (codes: Code[] = []) => codes.map((c) => `${c.system}:${c.code}`).join(" ");
  const check = async (domain: string, { system, code }: Code, only?: Code[], not?: Code[]) =>
    (await db.runAndReadAll(CODE_CHECK_SQL, [domain, system, code, keys(only), keys(not)]))
      .getRowObjectsJS()[0] as { unit: string | null; listed: boolean; left_out: boolean } | undefined;

  for (const { type, codes, value } of eventsIn(query)) {
    for (const code of codes) {
      const known = await check(DOMAINS[type], code, recordsOnly[type], doesNotRecord[type]);
      if (!known || known.left_out || (recordsOnly[type] && !known.listed)) add(code, "not-recorded");
      else if (value && value.unit !== known.unit) add(code, "other-unit");
    }
  }
  for (const { types, bodySites } of query.specimenGroups) {
    for (const code of types) if (!(await check("Specimen", code))) add(code, "not-recorded");
    for (const code of bodySites ?? []) if (!(await check("Spec Anatomic Site", code))) add(code, "not-recorded");
  }
  return [...found.values()];
}

/**
 * What the hospital's published terms rule out for the intended use, among the specimen types asked for.
 * "refused" means that leaves nothing in some specimen group. A type without terms isn't on offer, so it
 * doesn't count as left. Decided by the terms and the vocabulary, never by patients.
 */
export async function termsFor(db: DuckDBConnection, query: Query, terms: SitePack["terms"]): Promise<{ notOffered: Code[]; refused: boolean }> {
  const key = ({ system, code }: Code) => `${system}:${code}`;
  const allowed = new Map(terms.flatMap((t) => t.specimenTypes.map((type) => [key(type), query.intendedUse.every((use) => t.permittedUses.includes(use))] as const)));
  const notOffered = new Set<string>();
  let refused = false;
  for (const { types } of query.specimenGroups) {
    const asked = (await db.runAndReadAll(`
      SELECT DISTINCT c.vocabulary_id || ':' || c.concept_code FROM concept_ancestor a
      JOIN concept c ON c.concept_id = a.descendant_concept_id JOIN concept p ON p.concept_id = a.ancestor_concept_id
      WHERE list_contains(string_split($1, ' '), p.vocabulary_id || ':' || p.concept_code)`, [types.map(key).join(" ")])).getRows().flat() as string[];
    const covered = asked.filter((type) => allowed.has(type));
    const out = covered.filter((type) => !allowed.get(type));
    if (out.length > 0 && out.length === covered.length) refused = true;
    for (const type of out) notOffered.add(type);
  }
  return { notOffered: terms.flatMap((t) => t.specimenTypes).filter((type) => notOffered.has(key(type))), refused };
}
