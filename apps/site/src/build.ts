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

export async function createCanonicalSchema(db: DuckDBConnection): Promise<void> {
  for (const file of ["canonical.sql", "vocabulary.sql"]) {
    await db.run(await readFile(join(schemaDir, file), "utf8"));
  }
}

export async function checkStore(db: DuckDBConnection): Promise<void> {
  const failures: string[] = [];
  for (const [name, sql] of Object.entries(checks)) {
    const bad = Number((await db.runAndReadAll(sql)).getRows()[0]![0]);
    if (bad > 0) failures.push(`${name} (${bad})`);
  }
  if (failures.length > 0) throw new Error(`mapping checks failed: ${failures.join("; ")}`);
}

/**
 * Runs a site's mapping over its native data and writes a new canonical store.
 * The old store is replaced only if every check passes.
 */
export async function buildStore(paths: { packDir: string; nativeDir: string; storePath: string }): Promise<void> {
  const draft = `${paths.storePath}.draft`;
  await rm(draft, { force: true });
  const instance = await DuckDBInstance.create(draft);
  const db = await instance.connect();
  try {
    await createCanonicalSchema(db);
    await db.run(`SET VARIABLE native_dir = '${paths.nativeDir.replaceAll("'", "''")}'`);
    await db.run(await readFile(join(paths.packDir, "mapping.sql"), "utf8"));
    await checkStore(db);
  } finally {
    db.closeSync();
    instance.closeSync();
  }
  await rename(draft, paths.storePath);
}
