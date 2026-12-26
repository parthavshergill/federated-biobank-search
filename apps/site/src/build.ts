import { readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";

const schemaDir = join(import.meta.dirname, "../schema");

/** Each query counts rows that would make answers wrong. All must be zero. */
const checks: Record<string, string> = {
  "store has a release date": "SELECT (count(*) != 1)::INT FROM cdm_source",
  "person ids are unique": "SELECT count(*) - count(DISTINCT person_id) FROM person",
  "specimen ids are unique": "SELECT count(*) - count(DISTINCT specimen_id) FROM specimen",
  "conditions belong to a person": "SELECT count(*) FROM condition_occurrence ANTI JOIN person USING (person_id)",
  "measurements belong to a person": "SELECT count(*) FROM measurement ANTI JOIN person USING (person_id)",
  "specimens belong to a person": "SELECT count(*) FROM specimen ANTI JOIN person USING (person_id)",
  "specimens have an inventory row": "SELECT count(*) FROM specimen ANTI JOIN specimen_inventory USING (specimen_id)",
  "inventory rows are unique": "SELECT count(*) - count(DISTINCT specimen_id) FROM specimen_inventory",
  "aliquot parents exist":
    "SELECT count(*) FROM specimen_inventory i ANTI JOIN specimen s ON s.specimen_id = i.parent_specimen_id WHERE i.parent_specimen_id IS NOT NULL",
  "concepts are in the vocabulary": `
    SELECT count(*) FROM (
      SELECT condition_concept_id AS concept_id FROM condition_occurrence
      UNION ALL SELECT measurement_concept_id FROM measurement
      UNION ALL SELECT specimen_concept_id FROM specimen
    ) ANTI JOIN concept USING (concept_id)`,
};

/** What a mapping has to get right for de-identification. */
const identifiedChecks: Record<string, string> = {
  "people have a source id": "SELECT count(*) - count(DISTINCT person_source_value) FROM person",
  "specimens have a source id": "SELECT count(*) - count(DISTINCT specimen_source_id) FROM specimen",
  "specimens have one consent row":
    "SELECT count(*) FROM (SELECT specimen_id FROM specimen LEFT JOIN specimen_consent USING (specimen_id) GROUP BY 1 HAVING count(is_permitted) != 1)",
  // Otherwise a split tube whose aliquots were withheld would count as one that can still be requested.
  "aliquots have their parent's consent": `
    SELECT count(*) FROM specimen_inventory i
    JOIN specimen_consent c USING (specimen_id) JOIN specimen_consent p ON p.specimen_id = i.parent_specimen_id
    WHERE p.is_permitted AND NOT c.is_permitted`,
};

const runFile = async (db: DuckDBConnection, name: string) => {
  await db.run(await readFile(join(schemaDir, name), "utf8"));
};

export async function createCanonicalSchema(db: DuckDBConnection): Promise<void> {
  await runFile(db, "canonical.sql");
  await runFile(db, "vocabulary.sql");
}

export async function checkStore(db: DuckDBConnection, extra: Record<string, string> = {}): Promise<void> {
  const failures: string[] = [];
  for (const [name, sql] of Object.entries({ ...checks, ...extra })) {
    const bad = Number((await db.runAndReadAll(sql)).getRows()[0]![0]);
    if (bad > 0) failures.push(`${name} (${bad})`);
  }
  if (failures.length > 0) throw new Error(`mapping checks failed: ${failures.join("; ")}`);
}

export interface BuildPaths {
  packDir: string;
  nativeDir: string;
  /** The de-identified store, for the site worker. */
  storePath: string;
  /** Source ids to random ids. Belongs to the hospital: keep it where the site worker can't reach it. */
  linkPath: string;
}

export interface BuildSummary {
  dataAsOf: string;
  specimens: number;
  /** Left out because research use isn't permitted. */
  withheld: number;
}

/**
 * The hospital's data pipeline. Runs the site's mapping over its native data,
 * drops what has no consent, de-identifies the rest and writes a new store. The
 * old store is replaced only if every check passes. Run it again to refresh: a
 * running site worker picks up the new store by itself.
 */
export async function buildStore({ packDir, nativeDir, storePath, linkPath }: BuildPaths): Promise<BuildSummary> {
  const draft = `${storePath}.draft`;
  await rm(draft, { force: true });
  const quoted = (path: string) => `'${path.replaceAll("'", "''")}'`;
  // Identified rows stay in memory: with no temp directory DuckDB can't spill them to disk.
  const instance = await DuckDBInstance.create(":memory:", { temp_directory: "" });
  const db = await instance.connect();
  let summary: BuildSummary;
  try {
    await createCanonicalSchema(db);
    await runFile(db, "identified.sql");
    await db.run(`SET VARIABLE native_dir = ${quoted(nativeDir)}`);
    await db.run(await readFile(join(packDir, "mapping.sql"), "utf8"));
    await checkStore(db, identifiedChecks);

    await db.run(`ATTACH ${quoted(draft)} AS store; ATTACH ${quoted(linkPath)} AS link; USE store`);
    await runFile(db, "canonical.sql");
    await db.run("USE memory");
    await runFile(db, "deidentify.sql");
    await db.run("USE store");
    await checkStore(db);
    summary = (await db.runAndReadAll(`
      SELECT (SELECT source_release_date::VARCHAR FROM cdm_source) AS "dataAsOf",
             (SELECT count(*)::INT FROM specimen) AS specimens,
             (SELECT count(*)::INT FROM memory.specimen_consent WHERE NOT is_permitted) AS withheld`)).getRowObjectsJS()[0] as unknown as BuildSummary;
    await db.run("USE memory; DETACH store; DETACH link");
  } finally {
    db.closeSync();
    instance.closeSync();
  }
  await rename(draft, storePath);
  return summary;
}
