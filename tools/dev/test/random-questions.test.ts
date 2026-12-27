import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { Query, SpecimenGroup, Use, type Code, type RecordedEvent } from "@fbs/contracts";
import { buildStore } from "@fbs/site/build";
import { loadPack, type SitePack } from "@fbs/site/pack";
import { noLedger } from "@fbs/site/privacy";
import { Site } from "@fbs/site/site";
import { generate } from "../data.ts";
import { generateHoldout, holdoutDir } from "./holdout-hospital/generate.ts";
import { count, DOMAIN, expectedStatus, FIELDS, key, perPatient, readStore, type Entry, type Store, type Tube } from "./reference.ts";

// Asks each hospital random questions and compares its exact count, before noise, with reference.ts. Then two rules
// that need no second program: taking a condition away never loses a patient, and a hospital that records less than it
// did gives an upper limit that is never below the count it gave before.
//
// The questions are the same on every run. To try others: SEED=7 QUESTIONS=1000 node --test tools/dev/test/random-questions.test.ts
const SEED = Number(process.env.SEED ?? 1), QUESTIONS = Number(process.env.QUESTIONS ?? 30), PATIENTS = 2_000;

/** mulberry32: small, and the same on every machine. */
function dice(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  return { chance, pick, some: <T>(list: readonly T[], p: number) => list.filter(() => chance(p)) };
}
type Dice = ReturnType<typeof dice>;

const code = (text: string): Code => ({ system: text.split(":")[0] as Code["system"], code: text.split(":")[1]! });
const AGES = Array.from({ length: 19 }, (_, i) => i * 5).concat(18);
const allowed = (schema: { unwrap(): { values: Set<unknown> } }) => [...schema.unwrap().values] as number[];

type Group = Required<SpecimenGroup>;
/** A random value for each optional part of a group, most often one that this tube passes. */
const VALUES: { [K in Exclude<keyof Group, "types">]: (d: Dice, tube: Tube, store: Store) => Group[K] | undefined } = {
  bodySites: (d, t, store) => (t.bodySite ? [code(d.pick(store.wider.get(t.bodySite)!.codes))] : undefined),
  timing: (d) => ({ when: d.pick(["before", "after"]), ...(d.chance(0.5) && { withinDays: d.pick(allowed(SpecimenGroup.shape.timing.unwrap().shape.withinDays)) as 7 }) }),
  donorAge: (d) => ({ ...(d.chance(0.7) && { from: d.pick(AGES) }), ...(d.chance(0.4) && { under: d.pick(AGES) }) }),
  minVolumeMl: (d) => d.pick(allowed(SpecimenGroup.shape.minVolumeMl)) as Group["minVolumeMl"],
  maxFreezeThawCycles: (d) => d.pick(allowed(SpecimenGroup.shape.maxFreezeThawCycles)) as Group["maxFreezeThawCycles"],
  maxHoursToProcessing: (d) => d.pick(allowed(SpecimenGroup.shape.maxHoursToProcessing)) as Group["maxHoursToProcessing"],
  minTotalVolumeMl: (d) => d.pick(allowed(SpecimenGroup.shape.minTotalVolumeMl)) as Group["minTotalVolumeMl"],
  tubes: (d) => d.pick([2, 2, 3, 3, 4, 5, 6, 8, 10]) as Group["tubes"],
  minDraws: (d) => d.pick([2, 2, 3, 4, 5, 6]) as Group["minDraws"],
  analyses: (d, t) => (t.analyses.length > 0 ? [d.pick(t.analyses) as Group["analyses"][number]] : undefined),
};
type Test = (...args: unknown[]) => boolean;
const OPTIONAL = Object.keys(VALUES) as (keyof typeof VALUES)[];

/** Something on this person's record, asked for by its own code or a wider one. */
function eventFrom(d: Dice, entry: Entry, store: Store): RecordedEvent {
  const event: RecordedEvent = { type: entry.type, codes: [code(d.chance(0.7) ? entry.code : d.pick(store.wider.get(entry.code)!.codes))] };
  if (d.chance(0.2)) event.codes.push(code(d.pick([...store.wider].filter(([, c]) => c.domain === DOMAIN[entry.type]).map(([k]) => k))));
  const unit = store.units.get(entry.code);
  if (entry.value !== null && unit && event.codes.length === 1 && d.chance(0.6)) {
    const near = Number(Math.max(0.1, entry.value * d.pick([0.7, 0.9, 1, 1.1, 1.4])).toPrecision(2));
    event.value = { ...(d.chance(0.5) ? { min: near } : { max: near }), unit };
  }
  if (entry.result !== null && d.chance(0.6)) event.result = entry.result === "LOINC:LA6576-8" ? "positive" : "negative";
  return event;
}

/** A random question built around one person, so that it usually finds somebody. Blind choices would nearly always find nobody. */
function question(d: Dice, store: Store, pack: SitePack): Query {
  const donors = store.people.map((p) => ({ ...p, tubes: p.tubes.filter((t) => t.inStock) })).filter((p) => p.tubes.length > 0);
  const person = d.pick(donors);
  const events = (p: number) => d.some(person.entries, Math.min(1, p / person.entries.length)).slice(0, 3).map((e) => eventFrom(d, e, store));
  const index = person.entries.length > 0 && d.chance(0.5) ? d.pick(person.entries) : undefined;
  const has = events(1), stranger = d.pick(donors.filter((p) => p.entries.length > 0));
  const allows = d.chance(0.9) ? d.pick(person.tubes).uses as Use[] : Use.options;
  const uses = [d.pick(allows.filter((use) => use.endsWith("-research") && use !== "genetic-research")), ...d.some(allows.filter((use) => use === "genetic-research" || use === "ai-training"), 0.3)];
  const group = (): SpecimenGroup => {
    const tube = d.pick(person.tubes), made: Record<string, unknown> = { types: [code(d.chance(0.6) ? tube.type : d.pick(store.wider.get(tube.type)!.codes))] };
    for (const name of OPTIONAL) {
      if (!d.chance(name === "timing" ? 0.6 : 0.2) || (name === "timing" && !index)) continue;
      const { needs, tube: one, together } = FIELDS[name];
      if (needs && !pack.capabilities.includes(needs) && d.chance(0.95)) continue;
      const day = index ? Math.min(...person.entries.filter((e) => e.code === index.code).map((e) => e.day)) : 0;
      const passes = (wanted: unknown) => (one as Test | undefined)?.(tube, wanted, day, store) ?? (together as Test | undefined)?.(person.tubes, wanted) ?? true;
      let value = VALUES[name](d, tube, store);
      for (let tries = 0; tries < 8 && value !== undefined && !passes(value); tries++) value = VALUES[name](d, tube, store);
      if (value !== undefined) made[name] = value;
    }
    return made as SpecimenGroup;
  };
  const groups = [group(), ...d.some([1, 2], 0.3).map(group)];
  if (d.chance(0.1)) groups.push(groups[0]!);
  return Query.parse({
    version: 4, intendedUse: uses, specimenGroups: groups,
    ...(has.length > 0 && { has }),
    ...(d.chance(0.4) && { lacks: [eventFrom(d, d.pick(stranger.entries), store)] }),
    ...(index && { indexEvent: eventFrom(d, index, store) }),
    ...(person.sex && d.chance(0.2) && { sex: person.sex }),
  });
}

interface Looser { without: string; query: Query }
const drop = <T extends object>(from: T, name: keyof T) => { const { [name]: _, ...rest } = from; return rest as T; };
const without = <T>(list: T[], i: number) => (list.length > 1 ? list.toSpliced(i, 1) : undefined);

/**
 * The question with one condition less, in every possible way. A code in a list is an alternative and not a condition,
 * so those stay: with fewer, a question asks for less. So does a limit on a value inside "lacks", which is the other way round.
 */
function looser(query: Query): Looser[] {
  const all: Looser[] = [];
  const add = (name: string, change: Partial<Query>) => {
    const next = Query.safeParse(JSON.parse(JSON.stringify({ ...query, ...change })));
    if (next.success) all.push({ without: name, query: next.data }); // timing needs its indexEvent
  };
  if (query.sex) add("sex", { sex: undefined });
  if (query.indexEvent) add("indexEvent", { indexEvent: undefined });
  query.intendedUse.forEach((use, i) => add(use, { intendedUse: query.intendedUse.toSpliced(i, 1) }));
  for (const list of ["has", "lacks"] as const) query[list]?.forEach((_, i) => add(`${list} ${i}`, { [list]: without(query[list]!, i) }));
  const limits = (event: RecordedEvent) => (["value", "result"] as const).filter((limit) => event[limit]);
  query.has?.forEach((event, i) => limits(event).forEach((limit) => add(`has ${i} ${limit}`, { has: query.has!.with(i, drop(event, limit)) })));
  query.specimenGroups.forEach((group, i) => {
    if (query.specimenGroups.length > 1) add(`group ${i}`, { specimenGroups: query.specimenGroups.toSpliced(i, 1) });
    for (const name of OPTIONAL) if (group[name] !== undefined) add(`group ${i} ${name}`, { specimenGroups: query.specimenGroups.with(i, drop(group, name)) });
  });
  return all;
}

/** The same hospital, as if it had never recorded one or two things this question asks about. The counts in its store say what the truth is. */
function forget(d: Dice, pack: SitePack, query: Query, store: Store): SitePack {
  const events = [...(query.has ?? []), ...(query.lacks ?? []), ...(query.indexEvent ? [query.indexEvent] : [])];
  const fields = query.specimenGroups.flatMap((g) => Object.keys(g)).flatMap((name) => FIELDS[name as keyof SpecimenGroup].needs ?? []).filter((need) => need !== "specimen-type");
  const gone = d.some([...fields, ...(query.sex ? ["sex" as const] : []), ...(d.chance(0.2) ? events.map((e) => e.type) : [])], 0.4);
  const doesNotRecord = { ...pack.doesNotRecord };
  for (const { type, codes } of d.some(events, 0.6)) {
    // The code itself, or one a step or two wider.
    doesNotRecord[type] = [...(doesNotRecord[type] ?? []), code(d.pick(store.wider.get(key(d.pick(codes)))!.codes))];
  }
  return { ...pack, capabilities: pack.capabilities.filter((c) => !gone.some((g) => g === c)), doesNotRecord };
}

const hospitals = [
  ...(await readdir(join(import.meta.dirname, "../../../sites"))).map((id) => ({ id, packDir: join(import.meta.dirname, "../../../sites", id), make: (dir: string) => generate(id, dir, PATIENTS) })),
  { id: "holdout", packDir: holdoutDir, make: generateHoldout },
];

describe("random questions get the counts that a much simpler program gets", { concurrency: true }, () => {
  for (const { id, packDir, make } of hospitals) {
    test(id, async (t) => {
      const dir = await mkdtemp(join(tmpdir(), "fbs-"));
      t.after(() => rm(dir, { recursive: true }));
      const nativeDir = join(dir, "native"), storePath = join(dir, "store.duckdb");
      await mkdir(nativeDir);
      await make(nativeDir);
      await buildStore({ packDir, nativeDir, storePath, linkPath: join(dir, "link.duckdb") });
      // One thread, because sharing out such small queries takes longer than running them.
      const db = await (await DuckDBInstance.create(storePath, { access_mode: "READ_ONLY", threads: "1" })).connect();
      const pack = await loadPack(packDir), store = await readStore(db), privacy = { noise: () => 0.5, ledger: noLedger }, site = await Site.open(db, pack, privacy);

      /** The exact patient count, seen as it passes through the site's own steps on its way to the release gate. Undefined if it counted nobody at all. */
    const exactly = async (from: Site, query: Query) => {
      let exact: number | undefined;
      const watch: NonNullable<Parameters<Site["answer"]>[1]> = async (_name, _kind, _text, work) => {
        const result = await work();
        if (typeof result === "number") exact = result;
        return result;
      };
      const answer = await from.answer(query, watch).catch((cause: unknown) => { throw new Error(`failed on seed ${SEED}, ${JSON.stringify(query)}`, { cause }); });
      return { answer, exact };
    };
    const ask = async (query: Query) => {
      const { answer, exact } = await exactly(site, query), shown = `seed ${SEED}, ${JSON.stringify(query)}`;
      const status = expectedStatus(store, pack, query);
      if (status === "counted") {
        const patients = count(store, pack, query), each = perPatient(query), rounded = Math.round(patients / 10) * 10;
        assert.equal(exact, patients, shown);
        if (patients < pack.release.minCount) assert.equal(answer.status, "too-few", shown);
        else assert.deepEqual(answer.status === "answered" && [answer.patients, answer.specimens], [rounded, each && rounded * each], shown);
      }
      // An upper limit that is itself too few reads as too few.
      else assert.ok(answer.status === status || (status === "indeterminate" && exact !== undefined && answer.status === "too-few"), `${answer.status}, not ${status}, ${shown}`);
      return { status, exact };
    };

    const d = dice(SEED), found = new Map<string, number>();
      let asked = 0, counted = 0, somebody = 0, limits = 0;
      for (let i = 0; i < QUESTIONS; i++) {
        const query = question(d, store, pack);
        const { status, exact: strict } = await ask(query);
      asked++;
      if (status === "counted") counted++;
      if (status === "counted" && strict) {
        somebody++;
        for (const name of new Set([...Object.keys(query), ...query.specimenGroups.flatMap(Object.keys)])) found.set(name, (found.get(name) ?? 0) + 1);
      }
      for (const { without, query: next } of looser(query)) {
        const loose = await ask(next);
        asked++;
        const shown = `without ${without}, seed ${SEED}, ${JSON.stringify(query)}`;
        if (status === "counted") assert.equal(loose.status, "counted", shown);
        if (strict !== undefined) assert.ok(loose.exact !== undefined && loose.exact >= strict, `${loose.exact} < ${strict}, ${shown}`);
      }
      if (status !== "counted") continue;
      const less = forget(d, pack, query, store), { answer, exact: limit } = await exactly(await Site.open(db, less, privacy), query);
      const shown = `${JSON.stringify({ capabilities: less.capabilities, doesNotRecord: less.doesNotRecord })}, seed ${SEED}, ${JSON.stringify(query)}`;
      if (limit === undefined) assert.ok(answer.status === "indeterminate" && answer.upTo === null, shown);
      else assert.ok(limit >= strict!, `${limit} < ${strict}, ${shown}`);
      if (limit !== undefined) limits++;
    }
    t.diagnostic(`${asked} questions; of the first ${QUESTIONS}, ${counted} counted and ${somebody} found somebody, ${limits} got a limit after forgetting: ${JSON.stringify(Object.fromEntries(found))}`);
      // Agreeing on nobody proves little.
      assert.ok(somebody >= QUESTIONS / 3, `only ${somebody} questions found anybody`);
    });
  }
});
