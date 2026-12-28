import type { DuckDBConnection } from "@duckdb/node-api";
import { breakdownGroups, SPECIMEN_FIELDS, stockQuery, tubesFor, type Breakdown, type Code, type EventType, type Query, type RecordedEvent, type SpecimenField, type TimedEvent, type Timing, type Use } from "@fbs/contracts";
import { GROUPS_PER_PATIENT } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import { canonical } from "./privacy.ts";
import { untraced, type Step } from "./tracer.ts";

type Param = string | number;

interface Compiled {
  /** The named subqueries, in the order they can run. */
  parts: { name: string; sql: string }[];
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

/** Where each thing a question can ask of a specimen is stored. A list for "all-of". */
export const COLUMNS: Record<SpecimenField, string> = {
  bodySites: "s.anatomic_site_concept_id",
  donorAge: "inv.donor_age",
  collectionYear: "year(s.specimen_date)",
  minVolumeMl: "inv.volume_ml",
  maxFreezeThawCycles: "inv.freeze_thaw_cycles",
  maxHoursToProcessing: "inv.hours_to_processing",
  tubeTypes: "inv.tube_type",
  preservations: "inv.preservation",
  tissueStatuses: "inv.tissue_status",
  tumorOrigins: "inv.tumor_origin",
  minTumorPercent: "inv.tumor_percent",
  minRnaIntegrity: "inv.rna_integrity",
  minViabilityPercent: "inv.viability_percent",
  minCellsMillions: "inv.cells_millions",
  analyses: "(SELECT list(analysis) FROM specimen_analysis a WHERE a.specimen_id = s.specimen_id)",
};

/** Counts what the last part found. */
const COUNT = "SELECT count(DISTINCT person_id)::INT FROM matched_specimens";

/** Turns a question into parameterised SQL over the store. notOffered lists specimen types the hospital doesn't offer for the intended use. */
function compile(query: Query, notOffered: Code[]): Compiled {
  const params: Param[] = [];
  const bind = (value: Param) => `$${params.push(value)}`;

  const codeList = (codes: Code[]) => codes.map((c) => `(${bind(c.system)}, ${bind(c.code)})`).join(", ");
  // Concepts for the given codes and everything narrower.
  const conceptsFor = (codes: Code[]) => `
    SELECT a.descendant_concept_id FROM concept_ancestor a
    JOIN concept c ON c.concept_id = a.ancestor_concept_id
    WHERE (c.vocabulary_id, c.concept_code) IN (${codeList(codes)})`;

  // Events that something is placed around, each once.
  const parts: Compiled["parts"] = [], anchors = new Map<string, string>();
  const at = (day: string, person: string, { when, event, occurrence, withinDays, atLeastDays }: Timing) => {
    const key = canonical([event, occurrence]);
    let name = anchors.get(key);
    if (!name) {
      anchors.set(key, name = `event_${anchors.size}`);
      const { date } = EVENTS[event.type];
      parts.push({ name, sql: `
      SELECT ${occurrence === "any" ? `DISTINCT person_id, ${date}` : `person_id, ${occurrence === "last" ? "max" : "min"}(${date})`} AS event_date
      ${eventRows(event)}${occurrence === "any" ? "" : "\n      GROUP BY person_id"}` });
    }
    const tests = [`e.person_id = ${person}`];
    if (when !== "around") tests.push(`${day} ${when === "before" ? "<" : ">"} e.event_date`);
    if (withinDays && when !== "after") tests.push(`${day} >= e.event_date - ${bind(withinDays)}::INT`);
    if (withinDays && when !== "before") tests.push(`${day} <= e.event_date + ${bind(withinDays)}::INT`);
    if (atLeastDays) tests.push(when === "before" ? `${day} <= e.event_date - ${bind(atLeastDays)}::INT` : `${day} >= e.event_date + ${bind(atLeastDays)}::INT`);
    return `EXISTS (SELECT 1 FROM ${name} e WHERE ${tests.join(" AND ")})`;
  };
  const eventRows = ({ type, codes, value, result, onTreatment, timing }: TimedEvent) => {
    const { table, concept, date } = EVENTS[type];
    const tests = [`${concept} IN (${conceptsFor(codes)})`];
    if (value?.min !== undefined) tests.push(`value_as_number >= ${bind(value.min)}`);
    if (value?.max !== undefined) tests.push(`value_as_number <= ${bind(value.max)}`);
    if (result === "above-normal") tests.push("value_as_number > range_high");
    else if (result === "below-normal") tests.push("value_as_number < range_low");
    else if (result) tests.push(`value_as_concept_id = (SELECT concept_id FROM concept WHERE vocabulary_id = 'LOINC' AND concept_code = ${bind(RESULT_CODES[result])})`);
    if (onTreatment) tests.push(`drug_concept_id IN (${conceptsFor(onTreatment)})`);
    if (timing) tests.push(at(`t.${date}`, "t.person_id", timing));
    return `FROM ${table} t
      WHERE ${tests.join("\n        AND ")}`;
  };
  const people = (event: TimedEvent) => `SELECT DISTINCT person_id ${eventRows(event)}`;

  const fieldTests = (field: SpecimenField, value: unknown): string[] => {
    const column = COLUMNS[field];
    switch (SPECIMEN_FIELDS[field].kind) {
      case "codes": return [`${column} IN (${conceptsFor(value as Code[])})`];
      case "any-of": return [`${column} IN (${(value as string[]).map(bind).join(", ")})`];
      case "at-least": return [`${column} >= ${bind(value as number)}`];
      case "at-most": return [`${column} <= ${bind(value as number)}`];
      case "range": {
        const { from, under } = value as { from?: number; under?: number };
        return [...(from !== undefined ? [`${column} >= ${bind(from)}`] : []), ...(under !== undefined ? [`${column} < ${bind(under)}`] : [])];
      }
      case "all-of": return (value as string[]).map((one) => `list_contains(${column}, ${bind(one)})`);
    }
  };

  const must = (query.has ?? []).map(people);
  for (const events of query.hasAnyOf ?? []) must.push(`(${events.map(people).join("\nUNION\n")})`);
  if (query.sex) {
    must.push(`SELECT person_id FROM person
      WHERE gender_concept_id = (SELECT concept_id FROM concept WHERE vocabulary_id = 'Gender' AND concept_code = ${bind(query.sex === "female" ? "F" : "M")})`);
  }
  if (must.length === 0) must.push("SELECT person_id FROM person");
  const mustNot = (query.lacks ?? []).map((event) => `\nEXCEPT\n${people(event)}`);
  parts.push({ name: "cohort", sql: `
      ${must.length > 1 ? `(${must.join("\nINTERSECT\n")})` : must[0]}${mustNot.join("")}` });

  /** What a patient's specimens have to share to be given together. */
  const visit = query.sameDay ? ["person_id", "specimen_date"] : ["person_id"];
  const perVisit = `PARTITION BY ${visit.map((c) => `s.${c}`).join(", ")}`;

  const groups = query.specimenGroups.map((group, i) => {
    const types = `s.specimen_concept_id IN (${conceptsFor(group.types)})`, tests: string[] = [];
    for (const field of Object.keys(COLUMNS) as SpecimenField[]) if (group[field] !== undefined) tests.push(...fieldTests(field, group[field]));
    if (group.timing) tests.push(at("s.specimen_date", "s.person_id", group.timing));
    for (const use of query.intendedUse) tests.push(`s.specimen_id IN (SELECT specimen_id FROM specimen_permitted_use WHERE permitted_use = ${bind(use)})`);
    // Exactly these types, not narrower ones, as in the published terms.
    if (notOffered.length > 0) tests.push(`s.specimen_concept_id NOT IN (
          SELECT concept_id FROM concept WHERE (vocabulary_id, concept_code) IN (${codeList(notOffered)}))`);
    // Aliquots are specimens of their own, and a tube that was split still counts while something is left in it.
    tests.push("inv.is_available");
    // What a patient's specimens have to come to together, once everything above has picked them. Rounded, or 0.1 mL fifty times falls short of 5.
    const together: string[] = [];
    if (group.minTotalVolumeMl !== undefined) together.push(`round(sum(inv.volume_ml) OVER (${perVisit}), 6) >= ${bind(group.minTotalVolumeMl)}`);
    if (group.minDraws !== undefined) together.push(`count(DISTINCT s.specimen_date) OVER (PARTITION BY s.person_id) >= ${bind(group.minDraws)}`);
    // The cohort's specimens first, or DuckDB may look up the uses of every specimen in the store.
    parts.push({ name: `group_${i}`, sql: `
      WITH theirs AS MATERIALIZED (
        SELECT s.* FROM specimen s JOIN cohort USING (person_id) WHERE ${types})
      SELECT s.person_id, s.specimen_date, s.specimen_id
      FROM theirs s
      JOIN specimen_inventory inv USING (specimen_id)
      WHERE ${tests.join("\n        AND ")}${together.length > 0 ? `\n      QUALIFY ${together.join("\n        AND ")}` : ""}` });
    return `group_${i}`;
  });
  // Which groups each specimen fits, as bits.
  const fits = `SELECT person_id, specimen_date, specimen_id, sum(fits) AS fits FROM (${groups.map((g, i) => `SELECT *, ${1 << i} AS fits FROM ${g}`).join(" UNION ALL ")}) GROUP BY ALL`;
  // Everyone needs enough specimens for all groups at once. That works out if, for every choice of groups,
  // the specimens that fit any of them are at least as many as those groups need together (Hall's theorem).
  const needs = query.specimenGroups.map(tubesFor);
  const enough = Array.from({ length: 2 ** groups.length - 1 }, (_, i) => i + 1).map((chosen) =>
    `count(*) FILTER (fits::INT & ${chosen} > 0) >= ${needs.reduce((sum, n, i) => (chosen & (1 << i) ? sum + n : sum), 0)}`);
  parts.push({ name: "matched", sql: `
      SELECT ${visit.join(", ")} FROM (${fits})
      GROUP BY ${visit.join(", ")}
      HAVING ${enough.join("\n        AND ")}` });
  parts.push({ name: "matched_specimens", sql: `
      SELECT DISTINCT person_id, specimen_id FROM (${groups.map((g) => `FROM ${g}`).join(" UNION ALL ")})
      SEMI JOIN matched USING (${visit.join(", ")})` });
  return { parts, params };
}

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
function breakdownSql(by: Breakdown, dataAsOf: string): string {
  const groups = breakdownGroups(by, dataAsOf);
  return `
    SELECT value, count(*)::INT AS patients
    FROM (
      SELECT person_id, CASE WHEN split IN (${groups.map((g) => `'${g}'`).join(", ")}) THEN split ELSE '${groups.at(-1)}' END AS value
      FROM (
        SELECT DISTINCT m.person_id, ${SPLITS[by]} AS split
        FROM matched_specimens m
        JOIN specimen s USING (specimen_id)
        JOIN specimen_inventory inv USING (specimen_id)
        JOIN person p ON p.person_id = m.person_id)
      GROUP BY 1, 2
      QUALIFY row_number() OVER (PARTITION BY person_id ORDER BY hash(person_id, value)) <= ${GROUPS_PER_PATIENT[by]})
    GROUP BY value`;
}

/** One column of a stock summary: these types and narrower ones, for this use, without those that aren't offered for it. */
export interface StockColumn { type: Code; use: Query["intendedUse"]; notOffered: Code[]; /** Specimens counted for one patient. */ most: number | null }
export interface Held { patients: number; specimens: number }

/**
 * Exact patients and specimens for every cohort and column, for the release gate only. Each number of patients is what runQuery gives for that stockQuery, but
 * hundreds of them take about as long as a few single questions. Without this, a hospital would be busy for minutes.
 */
export async function runStock(db: DuckDBConnection, cohorts: (RecordedEvent | null)[], columns: StockColumn[]): Promise<Held[][]> {
  const uses = [...new Set(columns.flatMap((c) => c.use))];
  const bits = (some: string[]) => some.reduce((sum, use) => sum | (1 << uses.indexOf(use as Use)), 0);
  const key = ({ system, code }: Code) => `${system} ${code}`;
  // Who has which column in stock.
  await db.run(`CREATE OR REPLACE TEMP TABLE stock AS
    WITH columns AS (SELECT unnest(from_json($1, '[{"n": "INT", "type": "VARCHAR", "uses": "INT", "most": "INT", "without": ["VARCHAR"]}]'), recursive := true)),
    fits AS (
      SELECT DISTINCT n, uses, most, c.concept_id FROM columns
      JOIN concept p ON p.vocabulary_id || ' ' || p.concept_code = columns.type
      JOIN concept_ancestor a ON a.ancestor_concept_id = p.concept_id
      JOIN concept c ON c.concept_id = a.descendant_concept_id AND NOT list_contains(without, c.vocabulary_id || ' ' || c.concept_code)),
    permitted AS (SELECT specimen_id, bit_or(1 << (list_position(string_split($2, ' '), permitted_use) - 1)) AS uses
      FROM specimen_permitted_use WHERE list_contains(string_split($2, ' '), permitted_use) GROUP BY 1),
    held AS (SELECT s.person_id, s.specimen_concept_id, permitted.uses, count(*) AS specimens
      FROM specimen s JOIN specimen_inventory inv USING (specimen_id) JOIN permitted USING (specimen_id) WHERE inv.is_available GROUP BY ALL)
    SELECT n, person_id, least(sum(specimens), any_value(most))::INT AS specimens FROM held JOIN fits ON concept_id = specimen_concept_id AND held.uses & fits.uses = fits.uses GROUP BY ALL`,
  [JSON.stringify(columns.map(({ type, use, notOffered, most }, n) => ({ n, most, type: key(type), uses: bits(use), without: notOffered.map(key) }))), uses.join(" ")]);
  try {
    const counts: Held[][] = [];
    for (const event of cohorts) {
      const { parts, params } = compile(stockQuery(event, columns[0]!.type, columns[0]!.use), []);
      const cohort = renumbered(parts.find((p) => p.name === "cohort")!.sql, params);
      const found = await db.runAndReadAll(`WITH cohort AS (${cohort.sql}) SELECT n, count(*)::INT, sum(specimens)::INT FROM stock JOIN cohort USING (person_id) GROUP BY n`, cohort.params);
      const byColumn = new Map((found.getRows() as [number, number, number][]).map(([n, patients, specimens]) => [n, { patients, specimens }]));
      counts.push(columns.map((_, n) => byColumn.get(n) ?? { patients: 0, specimens: 0 }));
    }
    return counts;
  } finally {
    await db.run("DROP TABLE IF EXISTS stock");
  }
}

/** Part of a statement on its own, with only the parameters it uses. */
function renumbered(sql: string, params: Param[]): { sql: string; params: Param[] } {
  const own: Param[] = [];
  return { sql: sql.replaceAll(/\$(\d+)/g, (_, n) => `$${own.push(params[Number(n) - 1]!)}`), params: own };
}

/**
 * Patients who fit the whole question, and how they split if asked. Exact, so for the release gate only.
 * Each named subquery runs alone into a temporary table. That is several times faster than one
 * statement on a large store, the split can reuse the tables, and each step can be timed.
 * The tables have fixed names, so one connection must never run two questions at once.
 */
export async function runQuery(db: DuckDBConnection, query: Query, notOffered: Code[], step: Step = untraced, split?: { by: Breakdown; dataAsOf: string }): Promise<{ patients: number; byValue?: Map<string, number> }> {
  const { parts, params } = compile(query, notOffered);
  const last = parts.pop()!;
  const save = ({ name, sql }: Compiled["parts"][number]) => {
    const own = renumbered(sql, params);
    return db.run(`CREATE OR REPLACE TEMP TABLE ${name} AS ${own.sql}`, own.params);
  };
  const rows = async (sql: string) => (await db.runAndReadAll(sql)).getRows();
  try {
    for (const part of parts) await step(part.name, "sql", readable(part.sql, params), () => save(part));
    const patients = await step(last.name, "sql", `${readable(last.sql, params)};\n\n${COUNT}`, async () => {
      await save(last);
      return (await rows(COUNT))[0]![0] as number;
    });
    if (!split) return { patients };
    const sql = breakdownSql(split.by, split.dataAsOf);
    return { patients, byValue: await step("breakdown", "sql", sql.trim(), async () => new Map(await rows(sql) as [string, number][])) };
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
