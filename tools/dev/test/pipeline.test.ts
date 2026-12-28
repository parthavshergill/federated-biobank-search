import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { LISTED_VALUES, VOCABULARY, type Query } from "@fbs/contracts";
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
  assert.deepEqual(await rows(paths.storePath, "SELECT max(donor_age), count(*) FILTER (donor_age IS NULL) BETWEEN 1 AND count(*) * 0.05 FROM specimen_inventory"), [[90, true]], "2% of patients gave only a birth year, so their age is unknown and not 90");
  assert.deepEqual(await rows(paths.linkPath, "SELECT min(days_back) >= 1 AND max(days_back) <= 365 AND count(DISTINCT days_back) > 100 FROM person"), [[true]]);

  const query: Query = {
    version: 5, intendedUse: ["academic-research"], has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "38341003" }] }],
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

  // A summary that is being worked out when the store is replaced still ends well.
  const summary = site.stock!();
  await new Promise(setImmediate);
  await utimes(paths.storePath, new Date(), new Date());
  await patients();
  assert.ok((await summary)!.cohorts.length > 1);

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
  const one = [{ system: "SNOMED", code: "76752008" }];
  await writeFile(join(changed.packDir, "site.json"), JSON.stringify({ ...settings, collectsOnly: { specimenTypes: one } }));
  await assert.rejects(buildStore(changed), /specimen types are in collectsOnly/);
  await writeFile(join(changed.packDir, "site.json"), JSON.stringify({ ...settings, recordsValues: { tubeTypes: [{ values: ["heparin"] }] } }));
  await assert.rejects(buildStore(changed), /tubeTypes are as recordsValues says/);
  await writeFile(join(changed.packDir, "site.json"), JSON.stringify({ ...settings, recordsValues: { tubeTypes: [{ values: LISTED_VALUES.tubeTypes, always: true }] } }));
  await assert.rejects(buildStore(changed), /tubeTypes are as recordsValues says/, "some have none");
  await writeFile(join(changed.packDir, "mapping.sql"), `${mapping};\nUPDATE specimen_inventory SET volume_ml = 1;`);
  await writeFile(join(changed.packDir, "site.json"), JSON.stringify({ ...settings, measuresOnly: { minVolumeMl: one } }));
  await assert.rejects(buildStore(changed), /minVolumeMl is as measuresOnly says/);
  assert.deepEqual((await ids()).flat(), idsAfter, "the old store stays");
});

test("a hospital can use its own OMOP vocabulary files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fbs-"));
  t.after(() => rm(dir, { recursive: true }));
  // Our own list as Athena would export it, but with single diagnosis codes that overlap, and more that our list doesn't have.
  const own = [["0", "No matching concept", "Metadata", "None", "", "No matching concept", ""], ["8507", "MALE", "Gender", "Gender", "S", "M", ""], ["8532", "FEMALE", "Gender", "Gender", "S", "F", ""],
    ["45884084", "Positive", "Meas Value", "LOINC", "S", "LA6576-8", ""], ["45878583", "Negative", "Meas Value", "LOINC", "S", "LA6577-6", ""]];
  const id = (code: string) => String(1000 + VOCABULARY.findIndex((c) => c.code === code));
  const concepts = [...own, ...VOCABULARY.map((c) => [id(c.code), c.name, c.domain, c.system, "S", c.code, ""]),
    ["1", "Cancer of left \"breast\"", "Condition", "SNOMED", "S", "111", ""], ["2", "Retired", "Condition", "SNOMED", "", "222", "D"], ["3", "A drug class", "Drug", "MED-RT", "C", "N1", ""],
    ["10", "Breast", "Condition", "ICD10CM", "", "C50", ""], ["11", "Left breast", "Condition", "ICD10CM", "", "C50.912", ""], ["12", "Bone", "Condition", "ICD10CM", "", "C79.51", ""]];
  const write = (name: string, columns: string[], rows: string[][]) => writeFile(join(dir, `${name}.csv`), [columns, ...rows].map((r) => r.join("\t")).join("\n") + "\n");
  const writeConcepts = (rows: string[][]) => write("CONCEPT", ["concept_id", "concept_name", "domain_id", "vocabulary_id", "standard_concept", "concept_code", "invalid_reason"], rows);
  const cancer = id("363346000"), breast = id("254837009"), metastasis = id("399409002");
  await writeConcepts(concepts);
  await write("CONCEPT_ANCESTOR", ["ancestor_concept_id", "descendant_concept_id"], [[cancer, breast], [cancer, "1"], [breast, "1"], [breast, "2"], ["3", "1"]]);
  await write("CONCEPT_RELATIONSHIP", ["concept_id_1", "concept_id_2", "relationship_id", "invalid_reason"], [["10", breast, "Maps to", ""], ["11", "1", "Maps to", ""], ["12", metastasis, "Maps to", ""], ["12", cancer, "Is a", ""]]);

  const nativeDir = join(dir, "native");
  await generate("academic", nativeDir, 3_000);
  const paths = { packDir: join(import.meta.dirname, "../../../sites/academic"), nativeDir, storePath: join(dir, "store"), linkPath: join(dir, "link"), vocabularyDir: dir };
  await buildStore(paths);
  assert.deepEqual(await rows(paths.storePath, "SELECT concept_code FROM concept WHERE concept_id IN (1, 2, 3)"), [["111"]], "only standard codes a question can name");
  assert.deepEqual(await rows(paths.storePath, "SELECT concept_name FROM concept WHERE concept_id = 1"), [['Cancer of left "breast"']]);
  // Each diagnosis gets the closest entry, once, and lands in the table for its domain.
  const instance = await DuckDBInstance.create(":memory:");
  const db = await instance.connect();
  const expected = (await db.runAndReadAll(`SELECT CASE WHEN starts_with(icd10cm, 'C50.912') THEN '1' ELSE '${breast}' END AS concept, count(*)::INT
    FROM read_parquet('${nativeDir}/warehouse_condition.parquet') WHERE starts_with(icd10cm, 'C50') GROUP BY 1 ORDER BY 1`)).getRows();
  assert.ok(expected.length > 0);
  db.closeSync();
  instance.closeSync();
  // Rows the mapping adds by itself, for what a diabetes code says was damaged and where a cancer spread, don't come from the files.
  const added = `(${["127013003", "4855003", "230572002", "312912001", "371087003", "420422005", "94225005", "94381002", "94222008", "94391008", "94392001"].map(id).join()})`;
  const [[stored]] = await rows(paths.storePath, `SELECT count(*)::INT FROM condition_occurrence WHERE condition_concept_id NOT IN ${added}`) as [[number]];
  assert.ok(stored > 0 && stored <= expected.reduce((n, [, count]) => n + Number(count), 0));
  assert.deepEqual(await rows(paths.storePath, `SELECT DISTINCT condition_concept_id FROM condition_occurrence WHERE condition_concept_id NOT IN (1, ${breast}) AND condition_concept_id NOT IN ${added}`), []);
  assert.deepEqual(await rows(paths.storePath, `SELECT count(*) > 0 FROM measurement WHERE measurement_concept_id = ${metastasis}`), [[true]]);

  await writeConcepts(concepts.filter((c) => c[0] !== breast));
  await assert.rejects(buildStore(paths), /lack 1 codes the platform uses, such as Malignant neoplasm of breast/);
});
