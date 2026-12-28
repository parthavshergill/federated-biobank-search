import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Code, DOMAINS, parentsOf, VOCABULARY } from "@fbs/contracts";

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

test("the vocabulary holds together", () => {
  const key = (c: { system: string; code: string }) => `${c.system} ${c.code}`;
  assert.equal(new Set(VOCABULARY.map(key)).size, VOCABULARY.length, "a code is listed twice");
  const parents = (c: (typeof VOCABULARY)[number]) => parentsOf(c).map((parent) => VOCABULARY.find((v) => key(v) === key(parent)));
  for (const c of VOCABULARY) {
    assert.ok(Code.safeParse({ system: c.system, code: c.code }).success, `${key(c)} can't be asked for`);
    assert.ok([...Object.values(DOMAINS), "Specimen", "Spec Anatomic Site"].includes(c.domain), `${c.name} is of no known kind`);
    assert.ok(parents(c).every((p) => p?.domain === c.domain), `${c.name} has an unlisted parent among ${c.parents}`);
  }
  // A diagnosis gets the concept of its longest prefix, so a prefix inside another has to be for something narrower.
  const prefixes = VOCABULARY.flatMap((c) => (c.icd10cm ?? []).map((prefix) => ({ prefix, c })));
  const within = (c: (typeof VOCABULARY)[number], wider: string): boolean => c.code === wider || parents(c).some((p) => within(p!, wider));
  for (const a of prefixes) for (const b of prefixes) {
    assert.ok(a === b || a.prefix !== b.prefix, `${a.prefix} is listed twice`);
    assert.ok(!a.prefix.startsWith(b.prefix) || within(a.c, b.c.code), `${a.prefix} overlaps ${b.prefix}, but ${a.c.name} is not under ${b.c.name}`);
  }
});
