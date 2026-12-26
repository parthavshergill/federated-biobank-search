import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const root = join(import.meta.dirname, "../..");

/** sites/<id>/synth.json: who a fake hospital sees. */
interface Settings {
  patients: number;
  /** Relative weights, by the names in patients.sql. */
  diagnoses: Record<string, number>;
}

/**
 * Writes a site's fake native data in the formats that hospital would export.
 * patients.sql makes the people. The site's synth.sql turns them into its own
 * tables and lists the files to write in a table called exports (table_name,
 * file_name); the file extension picks the format.
 */
export async function generate(siteId: string, outDir: string, patients?: number): Promise<number> {
  const siteDir = join(root, "sites", siteId);
  const settings = JSON.parse(await readFile(join(siteDir, "synth.json"), "utf8")) as Settings;
  const count = patients ?? settings.patients;
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run(`SET VARIABLE patients = ${count}; CREATE TABLE mix (diagnosis VARCHAR, weight DOUBLE)`);
  for (const [diagnosis, weight] of Object.entries(settings.diagnoses)) await db.run("INSERT INTO mix VALUES ($1, $2)", [diagnosis, weight]);
  await db.run(await readFile(join(import.meta.dirname, "patients.sql"), "utf8"));
  await db.run(await readFile(join(siteDir, "synth.sql"), "utf8"));
  const files = await db.runAndReadAll("SELECT table_name, file_name FROM exports");
  for (const [table, file] of files.getRows() as [string, string][]) {
    const format = { parquet: "FORMAT parquet", csv: "FORMAT csv, HEADER", ndjson: "FORMAT json" }[file.split(".").pop()!];
    if (!format) throw new Error(`no export format for ${file}`);
    await db.run(`COPY ${table} TO '${join(outDir, file)}' (${format})`);
  }
  db.closeSync();
  return count;
}

if (import.meta.main) {
  const wanted = process.argv.slice(2);
  for (const siteId of wanted.length > 0 ? wanted : await readdir(join(root, "sites"))) {
    console.log(`${siteId}: ${await generate(siteId, join(root, "data", siteId, "native"))} patients`);
  }
}
