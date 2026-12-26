import type { DuckDBConnection } from "@duckdb/node-api";
import type { Code, Query } from "@fbs/contracts";
import type { Step } from "./tracer.ts";

/** Exact, so for the release gate only. */
export interface RawCounts {
  patients: number;
  specimens: number;
  availableSpecimens: number;
}

interface Compiled {
  /** The named subqueries, in the order they can run. */
  parts: { name: string; sql: string }[];
  /** Counts what the last part found. */
  count: string;
  params: string[];
}

/**
 * Turns a question into parameterised SQL over the store. One patient adds at
 * most maxPerPatient to each specimen count, because the noise that hides a
 * patient has to be as large as the most they can add.
 */
function compile(query: Query, maxPerPatient: number): Compiled {
  const params: string[] = [];
  const bind = (value: string) => `$${params.push(value)}`;

  // Concepts for the given codes and everything narrower.
  const conceptsFor = (codes: Code[]) => `
    SELECT a.descendant_concept_id FROM concept_ancestor a
    JOIN concept c ON c.concept_id = a.ancestor_concept_id
    WHERE ${codes.map((c) => `(c.vocabulary_id = ${bind(c.system)} AND c.concept_code = ${bind(c.code)})`).join(" OR ")}`;

  const parts = [
    { name: "cohort", sql: `
      SELECT DISTINCT person_id FROM condition_occurrence
      WHERE condition_concept_id IN (${conceptsFor(query.diagnoses)})` },
  ];
  if (query.indexEvent) {
    parts.push({ name: "index_event", sql: `
      SELECT m.person_id, min(m.measurement_date) AS index_date
      FROM measurement m JOIN concept c ON c.concept_id = m.measurement_concept_id
      WHERE c.vocabulary_id = 'FBS' AND c.concept_code = ${bind(query.indexEvent)}
      GROUP BY m.person_id` });
  }
  const eventJoin = query.indexEvent ? "JOIN index_event USING (person_id)" : "";

  const groups = query.specimenGroups.map((group, i) => {
    const timing =
      group.timing === "before-index-event" ? "AND s.specimen_date < index_date"
      : group.timing === "after-index-event" ? "AND s.specimen_date > index_date"
      : "";
    // A tube that was split is history; only its aliquots can still be requested.
    parts.push({ name: `group_${i}`, sql: `
      SELECT s.person_id, s.specimen_id, inv.is_available
      FROM specimen s
      JOIN cohort USING (person_id) ${eventJoin}
      JOIN specimen_inventory inv USING (specimen_id)
      WHERE s.specimen_concept_id IN (${conceptsFor(group.types)}) ${timing}
        AND s.specimen_id NOT IN (
          SELECT parent_specimen_id FROM specimen_inventory WHERE parent_specimen_id IS NOT NULL)` });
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
           coalesce(sum(least(n_available, ${maxPerPatient})), 0)::INT AS "availableSpecimens"
    FROM (
      SELECT count(*) AS n, count(*) FILTER (is_available) AS n_available
      FROM matched_specimens GROUP BY person_id)`;
  return { parts, count, params };
}

const counts = async (db: DuckDBConnection, sql: string, params: string[]) =>
  (await db.runAndReadAll(sql, params)).getRowObjectsJS()[0] as unknown as RawCounts;

/** The whole question as one statement. */
export async function runQuery(db: DuckDBConnection, query: Query, maxPerPatient: number): Promise<RawCounts> {
  const { parts, count, params } = compile(query, maxPerPatient);
  return counts(db, `WITH ${parts.map((p) => `${p.name} AS (${p.sql})`).join(",\n")} ${count}`, params);
}

/**
 * The same SQL, but each named subquery runs alone into a temporary table so that
 * it can be timed. A little slower, and only for tracing.
 */
export async function runQueryInSteps(db: DuckDBConnection, query: Query, maxPerPatient: number, step: Step): Promise<RawCounts> {
  const { parts, count, params } = compile(query, maxPerPatient);
  const last = parts.pop()!;
  const save = ({ name, sql }: Compiled["parts"][number]) => {
    const own: string[] = [];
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
function readable(sql: string, params: string[]): string {
  let depth = 0;
  return sql.replaceAll(/\$(\d+)/g, (_, n) => `'${params[Number(n) - 1]}'`).split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
    const indented = "  ".repeat(depth) + line;
    depth += line.split("(").length - line.split(")").length;
    return indented;
  }).join("\n");
}

export const KNOWN_CODE_SQL = "SELECT 1 FROM concept WHERE vocabulary_id = $1 AND concept_code = $2";

export async function hasUnknownCode(db: DuckDBConnection, query: Query): Promise<boolean> {
  for (const { system, code } of [...query.diagnoses, ...query.specimenGroups.flatMap((g) => g.types)]) {
    const found = await db.runAndReadAll(KNOWN_CODE_SQL, [system, code]);
    if (found.currentRowCount === 0) return true;
  }
  return false;
}
