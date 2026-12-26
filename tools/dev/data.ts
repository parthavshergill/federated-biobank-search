import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const root = join(import.meta.dirname, "../..");
const SIZES: Record<string, number> = { academic: 60_000 };

/** Writes a site's fake native data to parquet: every table whose name has an underscore. */
export async function generate(siteId: string, patients: number, outDir: string): Promise<void> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run(`SET VARIABLE patients = ${patients}`);
  await db.run(await readFile(join(root, "sites", siteId, "synth.sql"), "utf8"));
  const tables = await db.runAndReadAll("SELECT table_name FROM duckdb_tables() WHERE contains(table_name, '_')");
  for (const [table] of tables.getRows()) {
    await db.run(`COPY ${table} TO '${join(outDir, `${table}.parquet`)}' (FORMAT parquet)`);
  }
  db.closeSync();
}

if (import.meta.main) {
  for (const siteId of await readdir(join(root, "sites"))) {
    const patients = SIZES[siteId] ?? 1_000;
    await generate(siteId, patients, join(root, "data", siteId, "native"));
    console.log(`${siteId}: ${patients} patients`);
  }
}
