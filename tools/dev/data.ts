import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const root = join(import.meta.dirname, "../..");
const SIZES: Record<string, number> = { academic: 60_000, regional: 100_000, "cancer-center": 25_000 };

/**
 * Writes a site's fake native data in the formats that hospital would export.
 * synth.sql builds the tables and lists the files to write in a table called
 * exports (table_name, file_name); the file extension picks the format.
 */
export async function generate(siteId: string, patients: number, outDir: string): Promise<void> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run(`SET VARIABLE patients = ${patients}`);
  await db.run(await readFile(join(root, "sites", siteId, "synth.sql"), "utf8"));
  const files = await db.runAndReadAll("SELECT table_name, file_name FROM exports");
  for (const [table, file] of files.getRows() as [string, string][]) {
    const format = { parquet: "FORMAT parquet", csv: "FORMAT csv, HEADER", ndjson: "FORMAT json" }[file.split(".").pop()!];
    if (!format) throw new Error(`no export format for ${file}`);
    await db.run(`COPY ${table} TO '${join(outDir, file)}' (${format})`);
  }
  db.closeSync();
}

if (import.meta.main) {
  const wanted = process.argv.slice(2);
  for (const siteId of wanted.length > 0 ? wanted : await readdir(join(root, "sites"))) {
    const patients = SIZES[siteId] ?? 1_000;
    await generate(siteId, patients, join(root, "data", siteId, "native"));
    console.log(`${siteId}: ${patients} patients`);
  }
}
