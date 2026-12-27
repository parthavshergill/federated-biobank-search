import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";

export const holdoutDir = import.meta.dirname;

/** Writes the hospital's own files, and returns the tables they came from. */
export async function generateHoldout(nativeDir: string): Promise<DuckDBConnection> {
  const native = await (await DuckDBInstance.create(":memory:")).connect();
  await native.run(await readFile(join(holdoutDir, "synth.sql"), "utf8"));
  for (const [table, file] of (await native.runAndReadAll("FROM exports")).getRows() as [string, string][]) {
    await native.run(`COPY ${table} TO '${join(nativeDir, file)}' (${file.endsWith(".csv") ? "FORMAT csv, HEADER" : "FORMAT parquet"})`);
  }
  return native;
}
