import { readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { Analysis, LISTED_VALUES, Use, VOCABULARY, type Code, type ListedField, type NumberField } from "@fbs/contracts";
import { loadPack, type SitePack } from "./pack.ts";
import { COLUMNS } from "./runner.ts";

const schemaDir = join(import.meta.dirname, "../schema");

const LISTED = Object.keys(LISTED_VALUES) as ListedField[];
/** True for a specimen whose value is none of these, or is missing though it is always there. */
const breaks = (field: ListedField, values: readonly string[], always: boolean) => {
  const missing = `${COLUMNS[field]} IS NULL`, other = values.length > 0 ? `${COLUMNS[field]} NOT IN (${values.map((v) => `'${v}'`).join(", ")})` : "true";
  return always ? `(${missing} OR ${other})` : `(NOT ${missing} AND ${other})`;
};
const pairs = (codes: Code[]) => codes.map(({ system, code }) => `('${system}', '${code}')`).join(", ");
const collectedChecks = ({ specimenTypes, bodySites }: SitePack["collectsOnly"]) => Object.fromEntries(
  ([["specimen types", "specimen_concept_id", specimenTypes], ["body sites", "anatomic_site_concept_id", bodySites]] as const).flatMap(([what, column, codes]) => (codes ? [[`${what} are in collectsOnly`,
    `SELECT count(*) FROM specimen JOIN concept ON concept_id = ${column} WHERE (vocabulary_id, concept_code) NOT IN (${pairs(codes)})`]] : [])));
const ofTypes = (specimenTypes: Code[]) => `s.specimen_concept_id IN (
      SELECT a.descendant_concept_id FROM concept_ancestor a JOIN concept c ON c.concept_id = a.ancestor_concept_id
      WHERE (c.vocabulary_id, c.concept_code) IN (${pairs(specimenTypes)}))`;
const measuredChecks = (measured: SitePack["measuresOnly"]) => Object.fromEntries((Object.entries(measured) as [NumberField, Code[]][]).map(([field, types]) => [`${field} is as measuresOnly says`,
  `SELECT count(*) FROM specimen s JOIN specimen_inventory inv USING (specimen_id) WHERE ${COLUMNS[field]} IS NOT NULL AND NOT ${ofTypes(types)}`]));
const recordedChecks = (recorded: SitePack["recordsValues"]) => Object.fromEntries(LISTED.flatMap((field) => {
  const cases = recorded[field]?.map(({ specimenTypes, values, always }) => `WHEN ${specimenTypes ? ofTypes(specimenTypes) : "true"} THEN ${breaks(field, values, always)}`);
  return cases ? [[`${field} are as recordsValues says`, `SELECT count(*) FROM specimen s JOIN specimen_inventory inv USING (specimen_id) WHERE CASE ${cases.join("\n    ")} END`]] : [];
}));

/** Each query counts rows that would make answers wrong. All must be zero. */
const checks: Record<string, string> = {
  "store has a release date": "SELECT (count(*) != 1)::INT FROM cdm_source",
  "person ids are unique": "SELECT count(*) - count(DISTINCT person_id) FROM person",
  "specimen ids are unique": "SELECT count(*) - count(DISTINCT specimen_id) FROM specimen",
  "events belong to a person": `
    SELECT count(*) FROM (
      SELECT person_id FROM condition_occurrence
      UNION ALL SELECT person_id FROM drug_exposure
      UNION ALL SELECT person_id FROM procedure_occurrence
      UNION ALL SELECT person_id FROM measurement
      UNION ALL SELECT person_id FROM observation
    ) ANTI JOIN person USING (person_id)`,
  "specimens belong to a person": "SELECT count(*) FROM specimen ANTI JOIN person USING (person_id)",
  "specimens have an inventory row": "SELECT count(*) FROM specimen ANTI JOIN specimen_inventory USING (specimen_id)",
  "inventory rows are unique": "SELECT count(*) - count(DISTINCT specimen_id) FROM specimen_inventory",
  "aliquot parents exist":
    "SELECT count(*) FROM specimen_inventory i ANTI JOIN specimen s ON s.specimen_id = i.parent_specimen_id WHERE i.parent_specimen_id IS NOT NULL",
  "analyses belong to a specimen": "SELECT count(*) FROM specimen_analysis ANTI JOIN specimen USING (specimen_id)",
  "analyses are ones a question can ask for":
    `SELECT count(*) FROM specimen_analysis WHERE analysis NOT IN (${Analysis.options.map((a) => `'${a}'`).join(", ")})`,
  ...Object.fromEntries(LISTED.map((field) => [`${field} can be asked for`, `SELECT count(*) FROM specimen_inventory inv WHERE ${breaks(field, LISTED_VALUES[field], false)}`])),
  "specimens have a consent row": "SELECT count(*) FROM specimen ANTI JOIN specimen_consent USING (specimen_id)",
  "permitted uses are ones a question can name":
    `SELECT count(*) FROM specimen_permitted_use WHERE permitted_use NOT IN (${Use.options.map((u) => `'${u}'`).join(", ")})`,
  // A concept of the wrong kind would never match a question.
  "concepts are in the vocabulary": `
    SELECT count(*) FROM (
      SELECT condition_concept_id AS concept_id, 'Condition' AS domain_id FROM condition_occurrence
      UNION ALL SELECT drug_concept_id, 'Drug' FROM drug_exposure
      UNION ALL SELECT procedure_concept_id, 'Procedure' FROM procedure_occurrence
      UNION ALL SELECT measurement_concept_id, 'Measurement' FROM measurement
      UNION ALL SELECT observation_concept_id, 'Observation' FROM observation
      UNION ALL SELECT drug_concept_id, 'Drug' FROM observation WHERE drug_concept_id IS NOT NULL
      UNION ALL SELECT specimen_concept_id, 'Specimen' FROM specimen
      UNION ALL SELECT anatomic_site_concept_id, 'Spec Anatomic Site' FROM specimen WHERE anatomic_site_concept_id IS NOT NULL
      UNION ALL SELECT value_as_concept_id, 'Meas Value' FROM measurement WHERE value_as_concept_id IS NOT NULL
    ) ANTI JOIN concept USING (concept_id, domain_id)`,
  "sex is a known concept":
    "SELECT count(*) FROM person ANTI JOIN (SELECT concept_id FROM concept WHERE domain_id = 'Gender' OR concept_id = 0) c ON c.concept_id = gender_concept_id",
  "numeric results have a unit":
    "SELECT count(*) FROM measurement ANTI JOIN measurement_unit USING (measurement_concept_id) WHERE value_as_number IS NOT NULL",
  // A question's limits are cut to the scale, so a number off it or a missing one would be counted wrongly.
  "scores and percentages are on their scale": `
    SELECT count(*) FROM measurement JOIN measurement_unit USING (measurement_concept_id)
    WHERE lowest IS NOT NULL AND (value_as_number IS NULL OR value_as_number NOT BETWEEN lowest AND highest OR (whole AND value_as_number != round(value_as_number)))`,
  "normal ranges are for numbers":
    "SELECT count(*) FROM measurement WHERE value_as_number IS NULL AND (range_low IS NOT NULL OR range_high IS NOT NULL)",
  "only tumor tissue has a tumor origin or percent":
    "SELECT count(*) FROM specimen_inventory WHERE (tumor_origin IS NOT NULL OR tumor_percent IS NOT NULL) AND tissue_status IS DISTINCT FROM 'tumor'",
  "ages are possible": "SELECT count(*) FROM specimen_inventory WHERE donor_age NOT BETWEEN 0 AND 90",
};

/** What a mapping has to get right for de-identification. */
const identifiedChecks: Record<string, string> = {
  "people have a source id": "SELECT count(*) - count(DISTINCT person_source_value) FROM person",
  "specimens have a source id": "SELECT count(*) - count(DISTINCT specimen_source_id) FROM specimen",
  "specimens have one consent row":
    "SELECT count(*) FROM (SELECT specimen_id FROM specimen LEFT JOIN specimen_consent c USING (specimen_id) GROUP BY 1 HAVING count(c.basis) != 1)",
  // Otherwise a split tube whose aliquots were withheld would count as one that can still be requested.
  "aliquots have their parent's consent": `
    SELECT count(*) FROM specimen_inventory i
    JOIN specimen_permitted_use p ON p.specimen_id = i.parent_specimen_id
    ANTI JOIN specimen_permitted_use c ON c.specimen_id = i.specimen_id AND c.permitted_use = p.permitted_use`,
  "aliquots allow no more than their parent": `
    SELECT count(*) FROM specimen_inventory i JOIN specimen_permitted_use c USING (specimen_id)
    ANTI JOIN specimen_permitted_use p ON p.specimen_id = i.parent_specimen_id AND p.permitted_use = c.permitted_use
    WHERE i.parent_specimen_id IS NOT NULL`,
};

/** What must hold once the rest is left out. */
const storeChecks: Record<string, string> = {
  "specimens are no newer than the data": "SELECT count(*) FROM specimen WHERE specimen_date > (SELECT source_release_date FROM cdm_source)",
  "specimens may be used for something": "SELECT count(*) FROM specimen ANTI JOIN specimen_permitted_use USING (specimen_id)",
};

const quoted = (path: string) => `'${path.replaceAll("'", "''")}'`;

const runFile = async (db: DuckDBConnection, name: string) => {
  await db.run(await readFile(join(schemaDir, name), "utf8"));
};

/** Without a directory of OMOP vocabulary files, the store knows only the codes in vocabulary.json. */
export async function createCanonicalSchema(db: DuckDBConnection, vocabularyDir?: string): Promise<void> {
  await runFile(db, "canonical.sql");
  await db.run(`CREATE TEMP TABLE vocabulary AS SELECT position, unnest(entry) FROM (
    SELECT unnest(range(1, len(list) + 1)) AS position, unnest(list) AS entry FROM (
      SELECT from_json($1::JSON, '[{"domain":"VARCHAR","system":"VARCHAR","code":"VARCHAR","name":"VARCHAR","unit":"VARCHAR","scale":{"min":"DOUBLE","max":"DOUBLE","whole":"BOOLEAN"},"parents":["VARCHAR"],"icd10cm":["VARCHAR"]}]') AS list))`,
  [JSON.stringify(VOCABULARY)]);
  await db.run(`CREATE TEMP TABLE vocabulary_parent AS
    SELECT "system", code, CASE WHEN contains(parent, ':') THEN split_part(parent, ':', 1) ELSE "system" END AS parent_system, split_part(parent, ':', -1) AS parent
    FROM (SELECT "system", code, unnest(parents) AS parent FROM vocabulary)`);
  if (vocabularyDir) {
    await db.run(`SET VARIABLE vocabulary_dir = ${quoted(vocabularyDir)}`);
    await runFile(db, "omop-vocabulary.sql");
    // Search offers these, so a hospital that doesn't know one would look like a hospital that doesn't record it.
    const missing = (await db.runAndReadAll(`SELECT name FROM vocabulary v ANTI JOIN concept ON vocabulary_id = v."system" AND concept_code = v.code AND domain_id = v.domain`)).getRows();
    if (missing.length > 0) throw new Error(`the vocabulary files lack ${missing.length} codes the platform uses, such as ${missing[0]![0]}`);
  } else await runFile(db, "vocabulary.sql");
  await runFile(db, "mapping-helpers.sql");
  await db.run("DROP TABLE vocabulary; DROP TABLE vocabulary_parent");
}

export async function checkStore(db: DuckDBConnection, extra: Record<string, string> = {}): Promise<void> {
  const failures: string[] = [];
  for (const [name, sql] of Object.entries({ ...checks, ...extra })) {
    const bad = Number((await db.runAndReadAll(sql)).getRows()[0]![0]);
    if (bad > 0) failures.push(`${name} (${bad})`);
  }
  if (failures.length > 0) throw new Error(`mapping checks failed: ${failures.join("; ")}`);
}

/** Changes if any row of the vocabulary does. */
const vocabularyPrint = async (db: DuckDBConnection) =>
  String((await db.runAndReadAll(["concept", "concept_ancestor", "measurement_unit"]
    .map((table) => `SELECT '${table}', count(*), sum(hash(t)::HUGEINT) FROM ${table} t`).join(" UNION ALL ") + " ORDER BY 1")).getRows());

export interface BuildPaths {
  packDir: string;
  nativeDir: string;
  /** The de-identified store, for the site worker. */
  storePath: string;
  /** Source ids to random ids. Belongs to the hospital: keep it where the site worker can't reach it. */
  linkPath: string;
  /** The hospital's copy of the OMOP vocabulary, as Athena exports it. */
  vocabularyDir?: string | undefined;
}

export interface BuildSummary {
  dataAsOf: string;
  specimens: number;
  /** Left out because no use is permitted. */
  withheld: number;
}

/**
 * The hospital's data pipeline. Runs the site's mapping over its native data,
 * drops what has no consent, de-identifies the rest and writes a new store. The
 * old store is replaced only if every check passes. Run it again to refresh: a
 * running site worker picks up the new store by itself.
 */
export async function buildStore({ packDir, nativeDir, storePath, linkPath, vocabularyDir }: BuildPaths): Promise<BuildSummary> {
  const { alwaysPermitted, collectingSince, collectsOnly, doesNotRecord, measuresOnly, recordsValues } = await loadPack(packDir);
  const draft = `${storePath}.draft`;
  await rm(draft, { force: true });
  // Identified rows stay in memory: with no temp directory DuckDB can't spill them to disk.
  const instance = await DuckDBInstance.create(":memory:", { temp_directory: "" });
  const db = await instance.connect();
  let summary: BuildSummary;
  try {
    await createCanonicalSchema(db, vocabularyDir);
    await runFile(db, "identified.sql");
    await db.run(`SET VARIABLE native_dir = ${quoted(nativeDir)}`);
    const vocabulary = await vocabularyPrint(db);
    await db.run(await readFile(join(packDir, "mapping.sql"), "utf8"));
    // A site says which codes it doesn't know. If the vocabulary followed its patients, that would say what they have.
    if (await vocabularyPrint(db) !== vocabulary) throw new Error("mapping.sql must not change the vocabulary");
    await checkStore(db, { ...identifiedChecks, ...recordedChecks(recordsValues), ...measuredChecks(measuresOnly), ...collectedChecks(collectsOnly),
      ...(collectingSince && { [`specimens are from ${collectingSince} or later`]: `SELECT count(*) FROM specimen WHERE year(specimen_date) < ${collectingSince}` }),
      ...Object.fromEntries(Object.values(doesNotRecord).flat().map(({ system, code }) => [`${system} ${code} is not recorded`, `
      SELECT count(*) FROM (
        SELECT condition_concept_id AS concept_id FROM condition_occurrence UNION ALL SELECT drug_concept_id FROM drug_exposure
        UNION ALL SELECT procedure_concept_id FROM procedure_occurrence UNION ALL SELECT measurement_concept_id FROM measurement
        UNION ALL SELECT observation_concept_id FROM observation
      ) e JOIN concept_ancestor a ON a.descendant_concept_id = e.concept_id JOIN concept c ON c.concept_id = a.ancestor_concept_id
      WHERE c.vocabulary_id = '${system}' AND c.concept_code = '${code}'`])) });

    await db.run(`ATTACH ${quoted(draft)} AS store; ATTACH ${quoted(linkPath)} AS link; USE store`);
    await runFile(db, "canonical.sql");
    await db.run("USE memory");
    await runFile(db, "deidentify.sql");
    await db.run("USE store");
    await checkStore(db, { ...storeChecks, ...Object.fromEntries(alwaysPermitted.map((use) => [`${use} is always permitted`,
      `SELECT count(*) FROM specimen ANTI JOIN (FROM specimen_permitted_use WHERE permitted_use = '${use}') USING (specimen_id)`])) });
    summary = (await db.runAndReadAll(`
      SELECT (SELECT source_release_date::VARCHAR FROM cdm_source) AS "dataAsOf",
             (SELECT count(*)::INT FROM specimen) AS specimens,
             (SELECT count(*)::INT FROM memory.specimen ANTI JOIN memory.specimen_permitted_use USING (specimen_id)) AS withheld`)).getRowObjectsJS()[0] as unknown as BuildSummary;
    await db.run("USE memory; DETACH store; DETACH link");
  } finally {
    db.closeSync();
    instance.closeSync();
  }
  await rename(draft, storePath);
  return summary;
}
