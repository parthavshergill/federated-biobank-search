import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import type { Query } from "@fbs/contracts";
import { buildStore } from "@fbs/site/build";
import { loadPack } from "@fbs/site/pack";
import { noLedger } from "@fbs/site/privacy";
import { Site } from "@fbs/site/site";
import { generate } from "../data.ts";

const rows = async (path: string, sql: string) => {
  const instance = await DuckDBInstance.create(path, { access_mode: "READ_ONLY" });
  const db = await instance.connect();
  const result = (await db.runAndReadAll(sql)).getRows();
  db.closeSync();
  instance.closeSync();
  return result;
};

test("the pipeline removes identity and withdrawn consent, and a running site follows a refresh", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fbs-"));
  t.after(() => rm(dir, { recursive: true }));
  const packDir = join(import.meta.dirname, "../../../sites/regional");
  const paths = { packDir, nativeDir: join(dir, "native"), storePath: join(dir, "store"), linkPath: join(dir, "link") };
  await generate("regional", paths.nativeDir, 3_000);
  const inventoryPath = join(paths.nativeDir, "inventory.csv");
  const [header, ...inventory] = (await readFile(inventoryPath, "utf8")).trim().split("\n");
  const optedOut = inventory.filter((line) => line.endsWith(",Y"));

  const first = await buildStore(paths);
  assert.equal(first.withheld, optedOut.length);
  assert.equal(first.specimens, inventory.length - optedOut.length);

  // Nothing in the store matches the source: not the ids, the labels or the dates.
  const [barcode, patient] = inventory.find((line) => line.endsWith(",N"))!.split(",") as [string, string];
  const columns = (await rows(paths.storePath, "SELECT DISTINCT column_name FROM information_schema.columns")).flat();
  assert.deepEqual(columns.filter((c) => /source_(value|id)|days_back|birth/.test(String(c))), []);
  const bytes = (await readFile(paths.storePath)).toString("latin1");
  assert.ok(!bytes.includes(barcode) && !bytes.includes(patient));
  assert.deepEqual(await rows(paths.storePath, "SELECT count(*)::INT FROM person WHERE person_id <= 3000"), [[0]]);
  // Every kind of event made it over, with ages in place of birth dates.
  for (const table of ["condition_occurrence", "drug_exposure", "procedure_occurrence", "measurement"]) {
    assert.deepEqual(await rows(paths.storePath, `SELECT count(*) > 0 AND count(DISTINCT person_id) > 0 FROM ${table} SEMI JOIN person USING (person_id)`), [[true]], table);
  }
  assert.deepEqual(await rows(paths.storePath, "SELECT max(donor_age), count(*) FILTER (donor_age IS NULL)::INT FROM specimen_inventory"), [[90, 0]]);
  assert.deepEqual(await rows(paths.linkPath, "SELECT min(days_back) >= 1 AND max(days_back) <= 365 AND count(DISTINCT days_back) > 100 FROM person"), [[true]]);

  const query: Query = {
    version: 3, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "38341003" }] }],
    specimenGroups: [{ types: [{ system: "SNOMED", code: "119361006" }] }],
  };
  const site = await Site.followFile(paths.storePath, await loadPack(packDir), { noise: () => 0.5, ledger: noLedger });
  const patients = async () => {
    const answer = await site.answer(query);
    return answer.status === "answered" ? answer.patients : 0;
  };
  const ids = () => rows(paths.storePath, "SELECT person_id FROM person ORDER BY 1");
  const [before, idsBefore] = [await patients(), new Set((await ids()).flat())];

  // Everyone in the first half opts out.
  const half = inventory.map((line, i) => (i < inventory.length / 2 ? line.replace(/,N$/, ",Y") : line));
  await writeFile(inventoryPath, [header, ...half].join("\n"));
  await buildStore(paths);
  assert.ok(await patients() < before * 0.6, "withdrawn patients are gone without a restart");
  const idsAfter = (await ids()).flat();
  assert.ok(idsAfter.length > 0 && idsAfter.every((id) => idsBefore.has(id)), "everyone else keeps their random id");
  assert.deepEqual(await rows(paths.linkPath, "SELECT count(*)::INT FROM person"), [[idsAfter.length]]);

  // Not knowing whether someone opted out is not the same as an opt-out.
  await writeFile(inventoryPath, [header, ...half.map((line, i) => (i === 0 ? line.replace(/[YN]$/, "") : line))].join("\n"));
  await assert.rejects(buildStore(paths), /NOT NULL/);
  await writeFile(inventoryPath, [header, ...half].join("\n"));

  // A vocabulary cut to what patients have, or added to, would give them away.
  const mapping = await readFile(join(packDir, "mapping.sql"), "utf8");
  const changed = { ...paths, packDir: join(dir, "changed") };
  await mkdir(changed.packDir);
  await copyFile(join(packDir, "site.json"), join(changed.packDir, "site.json"));
  for (const change of [
    "DELETE FROM concept WHERE domain_id = 'Condition' AND concept_id NOT IN (SELECT condition_concept_id FROM condition_occurrence)",
    "INSERT INTO concept_ancestor SELECT max(concept_id), 1 FROM concept",
    "UPDATE measurement_unit SET unit = 'other'",
  ]) {
    await writeFile(join(changed.packDir, "mapping.sql"), `${mapping};\n${change};`);
    await assert.rejects(buildStore(changed), /must not change the vocabulary/, change);
  }
  await writeFile(join(changed.packDir, "mapping.sql"), `${mapping};\nDELETE FROM specimen_permitted_use WHERE permitted_use = 'genetic-research' AND specimen_id % 2 = 0;`);
  await assert.rejects(buildStore(changed), /genetic-research is always permitted/);
  await writeFile(join(changed.packDir, "mapping.sql"), mapping);
  const settings = JSON.parse(await readFile(join(packDir, "site.json"), "utf8"));
  await writeFile(join(changed.packDir, "site.json"), JSON.stringify({ ...settings, doesNotRecord: { diagnosis: [{ system: "SNOMED", code: "363346000" }] } }));
  await assert.rejects(buildStore(changed), /SNOMED 363346000 is not recorded/); // it has narrower ones
  assert.deepEqual((await ids()).flat(), idsAfter, "the old store stays");
});
