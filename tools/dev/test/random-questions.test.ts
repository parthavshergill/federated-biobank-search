import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { LISTED_VALUES, Query, SpecimenGroup, Timing, Use, type Code, type RecordedEvent, type TimedEvent } from "@fbs/contracts";
import { buildStore } from "@fbs/site/build";
import { loadPack, type SitePack } from "@fbs/site/pack";
import { noLedger } from "@fbs/site/privacy";
import { Site } from "@fbs/site/site";
import { generate } from "../data.ts";
import { generateHoldout, holdoutDir } from "./holdout-hospital/generate.ts";
import { count, DOMAIN, expectedStatus, FIELDS, key, namedCodes, namedEvents, neededFor, perPatient, readStore, type Entry, type Person, type Store, type Tube } from "./reference.ts";

// Asks each hospital random questions and compares its exact count, before noise, with reference.ts. Then two rules
// that need no second program: taking a condition away never loses a patient, and a hospital that records less than it
// did gives an upper limit that is never below the count it gave before.
//
// The questions are the same on every run. To try others: SEED=7 QUESTIONS=1000 node --test tools/dev/test/random-questions.test.ts
const SEED = Number(process.env.SEED ?? 1), QUESTIONS = Number(process.env.QUESTIONS ?? 20), PATIENTS = 2_000;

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
const YEARS = [2004, 2008, 2012, 2016, 2020];
const allowed = (schema: { unwrap(): { values: Set<unknown> } }) => [...schema.unwrap().values] as number[];

type Group = Required<SpecimenGroup>;
/** What this tube has on record, if anything, with others from the list beside it now and then. */
const listed = <T extends string>(d: Dice, all: readonly T[], own: string | null): T[] => {
  const others = d.some(all, 0.15);
  return own !== null && d.chance(0.8) ? [...new Set([own as T, ...others])] : others.length > 0 ? others : [d.pick(all)];
};
/** One of the limits a question may set, most often only for a tube that has the number on record. */
const limit = (d: Dice, field: "minTumorPercent" | "minRnaIntegrity" | "minViabilityPercent" | "minCellsMillions", own: number | null) =>
  own !== null || d.chance(0.1) ? d.pick(allowed(SpecimenGroup.shape[field])) as never : undefined;
/** A random value for each optional part of a group, most often one that this tube passes. */
const VALUES: { [K in Exclude<keyof Group, "types">]: (d: Dice, tube: Tube, store: Store, person: Person) => Group[K] | undefined } = {
  bodySites: (d, t, store) => (t.bodySite ? [code(d.pick(store.wider.get(t.bodySite)!.codes))] : undefined),
  timing: (d, _, store, person) => timingFrom(d, person, store),
  donorAge: (d) => d.pick([{ from: d.pick(AGES) }, { under: d.pick(AGES) }, { from: d.pick(AGES), under: d.pick(AGES) }]),
  collectionYear: (d) => { const year = d.pick(YEARS); return d.pick([{ from: year }, { under: year }, { from: year, under: year + 5 }]); },
  minVolumeMl: (d) => d.pick(allowed(SpecimenGroup.shape.minVolumeMl)) as Group["minVolumeMl"],
  maxFreezeThawCycles: (d) => d.pick(allowed(SpecimenGroup.shape.maxFreezeThawCycles)) as Group["maxFreezeThawCycles"],
  maxHoursToProcessing: (d) => d.pick(allowed(SpecimenGroup.shape.maxHoursToProcessing)) as Group["maxHoursToProcessing"],
  tubeTypes: (d, t) => listed(d, LISTED_VALUES.tubeTypes, t.tubeType),
  preservations: (d, t) => listed(d, LISTED_VALUES.preservations, t.preservation),
  tissueStatuses: (d, t) => listed(d, LISTED_VALUES.tissueStatuses, t.tissueStatus),
  tumorOrigins: (d, t) => (t.tumorOrigin !== null || d.chance(0.1) ? listed(d, LISTED_VALUES.tumorOrigins, t.tumorOrigin) : undefined),
  minTumorPercent: (d, t) => limit(d, "minTumorPercent", t.tumorPercent),
  minRnaIntegrity: (d, t) => limit(d, "minRnaIntegrity", t.rnaIntegrity),
  minViabilityPercent: (d, t) => limit(d, "minViabilityPercent", t.viabilityPercent),
  minCellsMillions: (d, t) => limit(d, "minCellsMillions", t.cellsMillions),
  minTotalVolumeMl: (d) => d.pick(allowed(SpecimenGroup.shape.minTotalVolumeMl)) as Group["minTotalVolumeMl"],
  tubes: (d) => d.pick([2, 2, 3, 3, 4, 5, 6, 8, 10]) as Group["tubes"],
  minDraws: (d) => d.pick([2, 2, 3, 4, 5, 6]) as Group["minDraws"],
  analyses: (d, t) => (t.analyses.length > 0 ? [d.pick(t.analyses) as Group["analyses"][number]] : undefined),
};
type Test = (...args: unknown[]) => boolean;
const OPTIONAL = Object.keys(VALUES) as (keyof typeof VALUES)[];

/** Zod's own error prints as an empty message in the test report. */
function valid(query: unknown): Query {
  const parsed = Query.safeParse(query);
  if (!parsed.success) throw new Error(`this test made a question that isn't allowed: ${JSON.stringify(parsed.error.issues)} ${JSON.stringify(query)}`);
  return parsed.data;
}

/** Around something on this person's record. */
const timingFrom = (d: Dice, person: Person, store: Store): Timing | undefined => {
  if (person.entries.length === 0) return undefined;
  const when = d.pick(["before", "after", "around"]);
  const withinDays = when === "around" || d.chance(0.4) ? d.pick(allowed(Timing.shape.withinDays)) : undefined;
  const gaps = when !== "around" && d.chance(0.3) ? allowed(Timing.shape.atLeastDays).filter((days) => days < (withinDays ?? Infinity)) : [];
  return Timing.parse({
    when, event: eventFrom(d, d.pick(person.entries), store),
    ...(d.chance(0.4) && { occurrence: d.pick(["last", "any"]) }), ...(withinDays !== undefined && { withinDays }), ...(gaps.length > 0 && { atLeastDays: d.pick(gaps) }),
  });
};
/** The same as eventFrom, at times placed around something else on that person's record. */
const timedFrom = (d: Dice, entry: Entry, person: Person, store: Store): TimedEvent => ({ ...eventFrom(d, entry, store), ...(d.chance(0.3) && { timing: timingFrom(d, person, store) }) });

/** Something on this person's record, asked for by its own code or a wider one. */
function eventFrom(d: Dice, entry: Entry, store: Store): RecordedEvent {
  const event: RecordedEvent = { type: entry.type, codes: [code(d.chance(0.7) ? entry.code : d.pick(store.wider.get(entry.code)!.codes))] };
  if (d.chance(0.2)) event.codes.push(code(d.pick([...store.wider].filter(([, c]) => c.domain === DOMAIN[entry.type]).map(([k]) => k))));
  const unit = store.units.get(entry.code);
  if (entry.value !== null && unit && event.codes.length === 1 && d.chance(0.6)) {
    const near = Number(Math.min(10_000, Math.max(0.1, entry.value * d.pick([0.7, 0.9, 1, 1.1, 1.4]))).toPrecision(2));
    event.value = { ...(d.chance(0.5) ? { min: near } : { max: near }), unit };
  }
  if (entry.result !== null && d.chance(0.6)) event.result = entry.result === "LOINC:LA6576-8" ? "positive" : "negative";
  // Mostly the side of the normal range this number is on. The other side, or a number with no range, finds others or nobody.
  if (entry.value !== null && event.value === undefined && event.result === undefined && d.chance(0.6)) {
    if (entry.high !== null && entry.value > entry.high) event.result = "above-normal";
    else if (entry.low !== null && entry.value < entry.low) event.result = "below-normal";
    else if (d.chance(0.1)) event.result = d.pick(["above-normal", "below-normal"]);
  }
  if (entry.type === "observation" && (entry.drug !== null ? d.chance(0.6) : d.chance(0.05))) {
    const drugs = [...store.wider].filter(([, c]) => c.domain === DOMAIN.treatment).map(([k]) => k);
    event.onTreatment = [...new Set([entry.drug === null ? d.pick(drugs) : d.pick(store.wider.get(entry.drug)!.codes), ...(d.chance(0.2) ? [d.pick(drugs)] : [])])].map(code);
  }
  return event;
}

/** A random question built around one person, so that it usually finds somebody. Blind choices would nearly always find nobody. */
function question(d: Dice, store: Store, pack: SitePack): Query {
  const donors = store.people.map((p) => ({ ...p, tubes: p.tubes.filter((t) => t.inStock) })).filter((p) => p.tubes.length > 0);
  const person = d.pick(donors);
  const timed = (entry: Entry, of: Person) => timedFrom(d, entry, of, store);
  const has = d.some(person.entries, Math.min(1, 1 / person.entries.length)).slice(0, 3).map((e) => timed(e, person));
  const strangers = donors.filter((p) => p.entries.length > 0), stranger = () => { const p = d.pick(strangers); return timed(d.pick(p.entries), d.chance(0.5) ? p : person.entries.length > 0 ? person : p); };
  const allows = d.chance(0.9) ? d.pick(person.tubes).uses as Use[] : Use.options;
  const uses = [d.pick(allows.filter((use) => use.endsWith("-research") && use !== "genetic-research")), ...d.some(allows.filter((use) => use === "genetic-research" || use === "ai-training"), 0.3)];
  const group = (): SpecimenGroup => {
    const tube = d.pick(person.tubes), made: Record<string, unknown> = { types: [code(d.chance(0.6) ? tube.type : d.pick(store.wider.get(tube.type)!.codes))] };
    // Years are left to chance. Every build shifts dates anew, so looking at them would change the questions from run to run.
    for (const name of OPTIONAL) {
      if (!d.chance(name === "timing" ? 0.4 : 0.2)) continue;
      const { needs, tube: one, together } = FIELDS[name];
      if (needs && !pack.capabilities.includes(needs) && d.chance(0.95)) continue;
      const passes = (wanted: unknown) => (one as Test | undefined)?.(tube, wanted, person, store) ?? (together as Test | undefined)?.(person.tubes, wanted) ?? true;
      let value = VALUES[name](d, tube, store, person);
      for (let tries = 0; tries < 8 && value !== undefined && name !== "collectionYear" && !passes(value); tries++) value = VALUES[name](d, tube, store, person);
      if (value !== undefined) made[name] = value;
    }
    return made as SpecimenGroup;
  };
  const groups = [group(), ...d.some([1, 2], 0.3).map(group)];
  if (d.chance(0.1)) groups.push(groups[0]!);
  return valid({
    version: 5, intendedUse: uses, specimenGroups: groups,
    ...(has.length > 0 && { has }),
    ...(person.entries.length > 0 && d.chance(0.25) && { hasAnyOf: [[stranger(), timed(d.pick(person.entries), person)]] }),
    ...(d.chance(0.4) && { lacks: [stranger()] }),
    ...(d.chance(0.15) && groups.every((g) => g.minDraws === undefined) && { sameDay: true }),
    ...(person.sex && d.chance(0.2) && { sex: person.sex }),
  });
}

/** Which kinds of timing a question uses, to see that all of them get tried. */
const namedTimings = ({ has = [], hasAnyOf = [], lacks = [], specimenGroups }: Query) =>
  ([["has", has], ["hasAnyOf", hasAnyOf.flat()], ["lacks", lacks], ["group", specimenGroups]] as const).flatMap(([where, list]) => list.flatMap(({ timing: t }) => (t ? [`${where} ${t.when} ${t.occurrence ?? "first"}`] : [])));

/** The parts of an event and of its timing that a question uses, for the same reason. */
const namedParts = (query: Query) => {
  const timings = [...query.has ?? [], ...(query.hasAnyOf ?? []).flat(), ...query.lacks ?? [], ...query.specimenGroups].flatMap((x) => x.timing ?? []);
  return [...namedEvents(query).flatMap((e) => [...(e.value ? ["value"] : []), ...(e.result ? [e.result] : []), ...(e.onTreatment ? ["onTreatment"] : []), ...e.codes.map((c) => c.system)]), ...(timings.some((t) => t.atLeastDays) ? ["atLeastDays"] : [])];
};

interface Changed {
  what: string; query: Query;
  /** The change asks for more, not less. */
  stricter?: boolean;
  /** A wider or unrecorded event can make a hospital drop one wording and keep the other, so only exact counts compare. */
  exactOnly?: boolean;
}
const drop = <T extends object>(from: T, name: keyof T) => { const { [name]: _, ...rest } = from; return rest as T; };
const without = <T>(list: readonly T[], i: number) => (list.length > 1 ? list.toSpliced(i, 1) : undefined);

/** A timing with a little less to it. The first or the last one is always one of any. */
const looserTimings = (timing: Timing): [string, Timing][] => [
  ...(timing.withinDays !== undefined && timing.when !== "around" ? [["withinDays", drop(timing, "withinDays")] as [string, Timing]] : []),
  ...(timing.atLeastDays !== undefined ? [["atLeastDays", drop(timing, "atLeastDays")] as [string, Timing]] : []),
  ...(timing.occurrence !== "any" ? [["any occurrence", { ...timing, occurrence: "any" }] as [string, Timing]] : []),
];

/**
 * The question with one condition less, in every possible way. A code in a list is an alternative and not a condition,
 * so those stay: with fewer, a question asks for less. Inside "lacks" it is the other way round: a wider event rules out more people.
 */
function changes(query: Query): Changed[] {
  const all: Changed[] = [];
  const add = (what: string, change: Partial<Query>, more: Partial<Changed> = {}) => all.push({ what, query: valid(JSON.parse(JSON.stringify({ ...query, ...change }))), ...more });
  if (query.sex) add("sex", { sex: undefined });
  if (query.sameDay) add("sameDay", { sameDay: undefined });
  query.intendedUse.forEach((use, i) => { if (!/^(academic|commercial)/.test(use)) add(use, { intendedUse: query.intendedUse.toSpliced(i, 1) }); });
  query.hasAnyOf?.forEach((_, i) => add(`hasAnyOf ${i}`, { hasAnyOf: without(query.hasAnyOf!, i) }));
  for (const list of ["has", "lacks"] as const) query[list]?.forEach((event, i, events) => {
    const more = { stricter: list === "lacks" }, put = (next: TimedEvent) => ({ [list]: events.with(i, next) });
    add(`${list} ${i}`, { [list]: without(events, i) });
    for (const part of ["value", "result", "onTreatment", "timing"] as const) if (event[part]) add(`${list} ${i} ${part}`, put(drop(event, part)), more);
    if (event.timing) for (const [what, timing] of looserTimings(event.timing)) add(`${list} ${i} ${what}`, put({ ...event, timing }), { ...more, exactOnly: true });
  });
  query.specimenGroups.forEach((group, i, groups) => {
    if (groups.length > 1) add(`group ${i}`, { specimenGroups: groups.toSpliced(i, 1) });
    for (const name of OPTIONAL) if (group[name] !== undefined) add(`group ${i} ${name}`, { specimenGroups: groups.with(i, drop(group, name)) });
    if (group.timing) for (const [what, timing] of looserTimings(group.timing)) add(`group ${i} ${what}`, { specimenGroups: groups.with(i, { ...group, timing }) }, { exactOnly: true });
  });
  return all;
}

/** The same hospital, as if it had never recorded one or two things this question asks about. The counts in its store say what the truth is. */
function forget(d: Dice, pack: SitePack, query: Query, store: Store): SitePack {
  const events = namedEvents(query);
  const fields = query.specimenGroups.flatMap((g) => Object.keys(g)).flatMap((name) => FIELDS[name as keyof SpecimenGroup].needs ?? []).filter((need) => need !== "specimen-type");
  const gone = d.some([...fields, ...(query.sex ? ["sex" as const] : []), ...events.flatMap(neededFor).filter((need) => need === "reference-range" || need === "observation-treatment"), ...(d.chance(0.2) ? events.map((e) => e.type) : [])], 0.4);
  const doesNotRecord = { ...pack.doesNotRecord };
  for (const { type, codes } of d.some(namedCodes(query), 0.6)) {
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
        // Most questions should get a count and find somebody, whatever the years, which differ from run to run.
      const finds = (q: Query) => count(store, pack, { ...q, specimenGroups: q.specimenGroups.map((g) => drop(g, "collectionYear")) }) > 0;
      let query = question(d, store, pack);
      for (let tries = 0; tries < 6 && (!finds(query) || (expectedStatus(store, pack, query) !== "counted" && d.chance(0.5))); tries++) query = question(d, store, pack);
        const { status, exact: strict } = await ask(query);
      asked++;
      if (status === "counted") counted++;
      if (status === "counted" && strict) {
        somebody++;
        for (const name of new Set([...Object.keys(query), ...query.specimenGroups.flatMap(Object.keys), ...namedTimings(query), ...namedParts(query)])) found.set(name, (found.get(name) ?? 0) + 1);
      }
      for (const { what, query: next, stricter, exactOnly } of changes(query)) {
        const other = await ask(next);
        asked++;
        const shown = `${what} taken away, seed ${SEED}, ${JSON.stringify(query)}`;
        if (status === "counted" && !stricter) assert.equal(other.status, "counted", shown);
        if (strict === undefined || ((stricter || exactOnly) && (status !== "counted" || other.status !== "counted"))) continue;
        assert.ok(other.exact !== undefined && (stricter ? other.exact <= strict : other.exact >= strict), `${other.exact} after ${strict}, ${shown}`);
      }
      if (status !== "counted") continue;
      const less = forget(d, pack, query, store), { answer, exact: limit } = await exactly(await Site.open(db, less, privacy), query);
      const shown = `${JSON.stringify({ capabilities: less.capabilities, doesNotRecord: less.doesNotRecord })}, seed ${SEED}, ${JSON.stringify(query)}`;
      if (limit === undefined) assert.ok(answer.status === "indeterminate" && answer.upTo === null, shown);
      else assert.ok(limit >= strict!, `${limit} < ${strict}, ${shown}`);
      if (limit !== undefined) limits++;

      // Forgetting only what something is placed around. A wider event can come earlier or later than the one asked for.
      for (const { timing } of [...query.has ?? [], ...query.specimenGroups]) for (const lost of timing?.event.codes ?? []) {
        const doesNotRecord = { ...pack.doesNotRecord, [timing!.event.type]: [...(pack.doesNotRecord[timing!.event.type] ?? []), lost] };
        const { answer, exact: limit } = await exactly(await Site.open(db, { ...pack, doesNotRecord }, privacy), query), shown = `without ${key(lost)}, seed ${SEED}, ${JSON.stringify(query)}`;
        if (limit === undefined) assert.ok(answer.status === "indeterminate" && answer.upTo === null, shown);
        else assert.ok(limit >= strict!, `${limit} < ${strict}, ${shown}`);
      }
    }

    // A hospital that knows only a wider event can't tell its first or last from the one asked for. Some patients fit only the latter.
    const types = [...new Set(store.people.flatMap((p) => p.tubes.map((tube) => tube.type)))], recorded = new Set(store.people.flatMap((p) => p.entries.map((e) => e.code)));
    // Everyone with a code or a narrower one. Nobody else can fit a question placed around it, so counting among them is enough.
    const having = new Map<string, Set<Person>>();
    for (const person of store.people) for (const entry of person.entries) for (const wide of store.wider.get(entry.code)!.codes) having.set(wide, (having.get(wide) ?? new Set()).add(person));
    const both = (event: string, wide: string) => [...having.get(event)!].some((p) => p.entries.some((e) => e.code !== event && store.wider.get(e.code)!.codes.includes(wide)));
    const fitting = (around: string, query: Query) => count({ ...store, people: [...having.get(around)!] }, pack, query);
    const rough = [...recorded].flatMap((event) => store.wider.get(event)!.codes.filter((wide) => wide !== event && both(event, wide)).flatMap((wide) => types.flatMap((tube) => (["before", "after"] as const).map((when) => ({ event, wide, tube, when })))));
    let narrower = 0;
    for (const { event, wide, tube, when } of rough) {
      const type = (Object.keys(DOMAIN) as RecordedEvent["type"][]).find((name) => DOMAIN[name] === store.wider.get(event)!.domain)!;
      const placed = (around: string) => valid({
        version: 5, intendedUse: ["academic-research"], specimenGroups: [{ types: [code(tube)], timing: { when, event: { type, codes: [code(around)] }, ...(when === "after" && { occurrence: "last" }) } }],
      });
      const query = placed(event), patients = fitting(event, query);
      if (patients === 0 || fitting(wide, placed(wide)) >= patients) continue;
      const { exact } = await exactly(await Site.open(db, { ...pack, doesNotRecord: { ...pack.doesNotRecord, [type]: [...(pack.doesNotRecord[type] ?? []), code(event)] } }, privacy), query);
      assert.ok(exact === undefined || exact >= patients, `${exact} < ${patients} without ${event}, ${JSON.stringify(query)}`);
      if (++narrower === 5) break;
    }
    t.diagnostic(`${narrower} questions where a wider event fits fewer patients`);

    // What a hospital declares about its values, types and body sites only decides which questions share noise, so any true declaration leaves every count alone.
    const inUse = store.people.flatMap((p) => p.tubes), kinds = [...new Set(inUse.map((tube) => tube.type))];
    const kindsAndWider = [...new Set(kinds.flatMap((type) => store.wider.get(type)!.codes))], recordedAs = { tubeTypes: "tubeType", preservations: "preservation", tissueStatuses: "tissueStatus", tumorOrigins: "tumorOrigin" } as const;
    const LISTED = Object.keys(recordedAs) as (keyof typeof recordedAs)[];
    // One of each kind of specimen is enough to say what is true of them all.
    const distinct = [...new Map(inUse.map((tube) => [JSON.stringify([tube.type, ...LISTED.map((field) => tube[recordedAs[field]])]), tube])).values()];
    /** True of the store, in random entries. The first one that fits a specimen counts, so each speaks only for what is left. */
    const declaration = () => Object.fromEntries(d.some(LISTED, 0.8).map((field) => {
      let left = distinct;
      return [field, [...d.some(kindsAndWider, 0.3).map((type) => [code(type)]), undefined].map((specimenTypes) => {
        const under = (tube: Tube) => !specimenTypes || store.wider.get(tube.type)!.codes.includes(key(specimenTypes[0]!));
        const own = left.filter(under).map((tube) => tube[recordedAs[field]]);
        left = left.filter((tube) => !under(tube));
        const more = d.chance(0.3) ? [d.pick(LISTED_VALUES[field])] : [];
        return { ...(specimenTypes && { specimenTypes }), values: [...new Set([...own.filter((value) => value !== null), ...more])], always: own.length > 0 && !own.includes(null) && d.chance(0.8) };
      })];
    })) as SitePack["recordsValues"];
    const sites = [...new Set(inUse.flatMap((tube) => tube.bodySite ?? []))], anyOf = (domain: string) => d.pick([...store.wider].filter(([, c]) => c.domain === domain).map(([k]) => k));
    /** What it can file specimens under: all that it has, and now and then something it doesn't. */
    const collects = (): SitePack["collectsOnly"] => ({
      ...(d.chance(0.6) && { specimenTypes: [...kinds, anyOf("Specimen")].map(code) }), ...(d.chance(0.6) && { bodySites: [...sites, anyOf("Spec Anatomic Site")].map(code) }),
    });
    let declared = 0;
    for (let i = 0; i < 4 * QUESTIONS; i++) {
      const recordsValues = d.chance(0.2) ? pack.recordsValues : declaration(), collectsOnly = d.chance(0.2) ? pack.collectsOnly : collects(), tube = d.pick(inUse);
      const group = () => ({
        types: d.chance(0.5) ? [code(d.pick(store.wider.get(tube.type)!.codes))] : [code(tube.type), code(d.chance(0.5) ? d.pick(kindsAndWider) : anyOf("Specimen"))],
        ...(tube.bodySite && d.chance(0.4) && { bodySites: [code(d.pick(store.wider.get(tube.bodySite)!.codes)), ...(d.chance(0.4) ? [code(anyOf("Spec Anatomic Site"))] : [])] }),
        ...Object.fromEntries(d.some(LISTED, 0.6).map((field) => [field, listed(d, LISTED_VALUES[field] as readonly string[], tube[recordedAs[field]])])),
      });
      const query = valid({ version: 5, intendedUse: [d.pick(["academic-research", "commercial-research"])], specimenGroups: d.chance(0.3) ? [group(), group()] : [group()] });
      // Everything counts as recorded, so that a hospital without one of them still checks it.
      const all = { ...pack, capabilities: [...new Set([...pack.capabilities, "tube-type", "preservation", "tissue-status", "tumor-origin", "body-site"] as const)], recordsValues, collectsOnly };
      if (expectedStatus(store, all, query) !== "counted") continue;
      const { exact } = await exactly(await Site.open(db, all, privacy), query), patients = count(store, all, query);
      assert.equal(exact ?? 0, patients, `declared ${JSON.stringify({ recordsValues, collectsOnly })}, seed ${SEED}, ${JSON.stringify(query)}`);
      if (patients > 0) declared++;
    }
    t.diagnostic(`${declared} questions found somebody whatever the hospital declared`);

    // The first and last years a hospital has specimens from, where a limit starts or stops ruling anything out.
    const tubes = store.people.flatMap((p) => p.tubes).filter((tube) => tube.inStock), last = new Date().getUTCFullYear();
    for (const year of [...(pack.collectingSince ? [pack.collectingSince - 1, pack.collectingSince, pack.collectingSince + 1] : []), last - 1, last, last + 1]) for (const range of [{ from: year }, { under: year }]) {
      const tube = d.pick(tubes);
      await ask(valid({ version: 5, intendedUse: [d.pick(tube.uses.filter((use) => /^(academic|commercial)/.test(use)))], specimenGroups: [{ types: [code(tube.type)], collectionYear: range }] }));
      asked++;
    }
    t.diagnostic(`${asked} questions; of the first ${QUESTIONS}, ${counted} counted and ${somebody} found somebody, ${limits} got a limit after forgetting: ${JSON.stringify(Object.fromEntries(found))}`);
      // Agreeing on nobody proves little.
      assert.ok(somebody >= QUESTIONS / 3, `only ${somebody} questions found anybody`);
    });
  }
});
