import type { DuckDBConnection } from "@duckdb/node-api";
import type { Code, Query } from "@fbs/contracts";

export interface RawCounts {
  patients: number;
  specimens: number;
  availableSpecimens: number;
}

/** Turns a question into one parameterised SQL statement over the canonical store. */
export function compile(query: Query): { sql: string; params: string[] } {
  const params: string[] = [];
  const bind = (value: string) => `$${params.push(value)}`;

  // Concepts for the given codes and everything narrower.
  const conceptsFor = (codes: Code[]) => `
    SELECT a.descendant_concept_id FROM concept_ancestor a
    JOIN concept c ON c.concept_id = a.ancestor_concept_id
    WHERE ${codes.map((c) => `(c.vocabulary_id = ${bind(c.system)} AND c.concept_code = ${bind(c.code)})`).join(" OR ")}`;

  const ctes = [
    `cohort AS (
      SELECT DISTINCT person_id FROM condition_occurrence
      WHERE condition_concept_id IN (${conceptsFor(query.diagnoses)}))`,
  ];
  if (query.indexEvent) {
    ctes.push(`index_event AS (
      SELECT m.person_id, min(m.measurement_date) AS index_date
      FROM measurement m JOIN concept c ON c.concept_id = m.measurement_concept_id
      WHERE c.vocabulary_id = 'FBS' AND c.concept_code = ${bind(query.indexEvent)}
      GROUP BY m.person_id)`);
  }
  const eventJoin = query.indexEvent ? "JOIN index_event USING (person_id)" : "";

  const groups = query.specimenGroups.map((group, i) => {
    const timing =
      group.timing === "before-index-event" ? "AND s.specimen_date < index_date"
      : group.timing === "after-index-event" ? "AND s.specimen_date > index_date"
      : "";
    // A tube that was split is history; only its aliquots can still be requested.
    ctes.push(`group_${i} AS (
      SELECT s.person_id, s.specimen_id, inv.is_available
      FROM specimen s
      JOIN cohort USING (person_id) ${eventJoin}
      JOIN specimen_inventory inv USING (specimen_id)
      WHERE s.specimen_concept_id IN (${conceptsFor(group.types)}) ${timing}
        AND s.specimen_id NOT IN (
          SELECT parent_specimen_id FROM specimen_inventory WHERE parent_specimen_id IS NOT NULL))`);
    return `group_${i}`;
  });
  ctes.push(`matched AS (${groups.map((g) => `SELECT DISTINCT person_id FROM ${g}`).join(" INTERSECT ")})`);
  // UNION, not UNION ALL: a specimen that fits two groups is still one specimen.
  ctes.push(`matched_specimens AS (
      SELECT * FROM (${groups.map((g) => `SELECT * FROM ${g}`).join(" UNION ")}) SEMI JOIN matched USING (person_id))`);

  const sql = `WITH ${ctes.join(",\n")}
    SELECT (SELECT count(*) FROM matched)::INT AS patients,
           count(*)::INT AS "specimens",
           (count(*) FILTER (is_available))::INT AS "availableSpecimens"
    FROM matched_specimens`;
  return { sql, params };
}

export async function runQuery(db: DuckDBConnection, query: Query): Promise<RawCounts> {
  const { sql, params } = compile(query);
  return (await db.runAndReadAll(sql, params)).getRowObjectsJS()[0] as unknown as RawCounts;
}

export async function hasUnknownCode(db: DuckDBConnection, query: Query): Promise<boolean> {
  for (const { system, code } of [...query.diagnoses, ...query.specimenGroups.flatMap((g) => g.types)]) {
    const found = await db.runAndReadAll("SELECT 1 FROM concept WHERE vocabulary_id = $1 AND concept_code = $2", [system, code]);
    if (found.currentRowCount === 0) return true;
  }
  return false;
}
