import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../../..");
const text = (path: string) => readFileSync(join(root, path), "utf8");
const sources = (dir: string) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|sql)$/.test(f) && !f.includes("node_modules"))
    .map((f) => `${dir}/${f}`);

test("hub and site share only the contracts package", () => {
  for (const dir of ["packages/contracts", "apps/hub", "apps/site"]) {
    const deps = Object.keys(JSON.parse(text(`${dir}/package.json`)).dependencies);
    const internal = deps.filter((d) => d.startsWith("@fbs/"));
    assert.deepEqual(internal, dir === "packages/contracts" ? [] : ["@fbs/contracts"], dir);
    for (const file of sources(dir)) assert.doesNotMatch(text(file), /from "(\.\.\/){2,}/, `${file} reaches into another package`);
  }
});

test("platform code never names a hospital", () => {
  const siteIds = readdirSync(join(root, "sites"));
  for (const file of [...sources("packages/contracts/src"), ...sources("apps/hub/src"), ...sources("apps/site/src"), ...sources("apps/site/schema")]) {
    // Only ids in quotes or paths: "regional" is also an ordinary word in cancer terms.
    for (const id of siteIds) assert.doesNotMatch(text(file), new RegExp(`["'\`/]${id}["'\`/]`), `${file} names ${id}`);
  }
});
