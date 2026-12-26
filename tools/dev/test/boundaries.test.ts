import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { breakdownGroups } from "@fbs/contracts";
import { BODY_SITES, EVENTS, SPECIMEN_TYPES } from "@fbs/search/vocabulary";

const root = join(import.meta.dirname, "../../..");
const text = (path: string) => readFileSync(join(root, path), "utf8");
const sources = (dir: string) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|sql)$/.test(f) && !f.includes("node_modules"))
    .map((f) => `${dir}/${f}`);

test("hub, site and search share only the contracts package", () => {
  for (const dir of ["packages/contracts", "apps/hub", "apps/site", "apps/search"]) {
    const deps = Object.keys(JSON.parse(text(`${dir}/package.json`)).dependencies);
    const internal = deps.filter((d) => d.startsWith("@fbs/"));
    assert.deepEqual(internal, dir === "packages/contracts" ? [] : ["@fbs/contracts"], dir);
    for (const file of sources(dir)) assert.doesNotMatch(text(file), /from "(\.\.\/){2,}/, `${file} reaches into another package`);
  }
});

test("platform code never names a hospital", () => {
  const siteIds = readdirSync(join(root, "sites"));
  for (const file of [...sources("packages/contracts/src"), ...sources("apps/hub/src"), ...sources("apps/site/src"), ...sources("apps/search/src"), ...sources("apps/site/schema")]) {
    // Only ids in quotes or paths: "regional" is also an ordinary word in cancer terms.
    for (const id of siteIds) assert.doesNotMatch(text(file), new RegExp(`["'\`/]${id}["'\`/]`), `${file} names ${id}`);
  }
});

test("search offers exactly the codes that sites know, as the same kind of thing", () => {
  const known = [...text("apps/site/schema/vocabulary.sql").matchAll(/\(\d+,\s+'((?:[^']|'')+)',\s+'([^']+)',\s+'(\w+)',\s+'([\d-]+)'\)/g)]
    .map(([, name, domain, system, code]) => `${domain} ${system} ${code} ${name!.replaceAll("''", "'")}`);
  const domains = { diagnosis: "Condition", treatment: "Drug", procedure: "Procedure", measurement: "Measurement", observation: "Observation" };
  const offered = [
    ...Object.entries(EVENTS).map(([type, list]) => [domains[type as keyof typeof domains], list] as const),
    ["Specimen", SPECIMEN_TYPES] as const, ["Spec Anatomic Site", BODY_SITES] as const,
  ].flatMap(([domain, list]) => list.map((e) => `${domain} ${e.system} ${e.code} ${e.name}`));
  assert.deepEqual(offered.toSorted(), known.toSorted());
});

test("a breakdown by specimen type has a group for every type but the general one", () => {
  assert.deepEqual(breakdownGroups("specimen-type", "2026-12-01").toSorted(), [...SPECIMEN_TYPES.map((e) => e.code).filter((c) => c !== "123038009"), "other"].toSorted());
});

test("search states the units that sites store", () => {
  const sql = text("apps/site/schema/vocabulary.sql");
  const units = sql.slice(sql.indexOf("INSERT INTO measurement_unit")).match(/^[^;]+/)![0];
  const stored = [...units.matchAll(/\((\d+), '([^']+)'\)/g)].map(([, id, unit]) => `${sql.match(new RegExp(`\\(${id},.*'([\\d-]+)'\\)`))![1]} ${unit}`);
  assert.deepEqual(EVENTS.measurement.flatMap((e) => (e.unit ? [`${e.code} ${e.unit}`] : [])).toSorted(), stored.toSorted());
});
