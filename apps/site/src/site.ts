import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { ANY_SPECIMEN, BREAKDOWN_NEEDS, breakdownGroups, stockQuery, tubesFor, tubesPerPatient, type Breakdown, type Code, type ListedField, type NumberField, type Query, type RecordedEvent, type SiteAnswer, type SiteManifest, type SpecimenGroup, type Stock, type TimedEvent, type Timing } from "@fbs/contracts";
import { TemporaryError, type Answerer } from "./agent.ts";
import { CODE_CHECK_SQL, coverage } from "./coverage.ts";
import { release, releaseBreakdown, releaseSpecimens } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import { canonical, normalize, type Ledger, type Noise } from "./privacy.ts";
import { runQuery, runStock, termsFor, type StockColumn } from "./runner.ts";
import { untraced, type Step } from "./tracer.ts";

/** DuckDB problems that can pass: a busy machine, or a store file being replaced. */
const TEMPORARY = /^(Out of Memory|IO) Error:/;

/** The breakdowns in a stock summary. */
const STOCK_BREAKDOWNS = ["collection-year", "donor-age"] as const;
/** Raise it when the way a summary is worked out changes, so that hospitals publish theirs again. */
const STOCK_FORMAT = 2;

export interface Privacy {
  noise: Noise;
  ledger: Ledger;
}

/**
 * The specimen groups in the one way that stands for all equal ones, because the same question asked
 * differently must not get new noise. Groups that the same specimens fit are one that needs the tubes
 * of all of them, with the most draws and the largest total volume. A number of tubes that the draws need anyway
 * is left out, and so is a total volume that those tubes always reach.
 */
export function plainGroups(groups: SpecimenGroup[]): SpecimenGroup[] {
  const plain = (group: SpecimenGroup): SpecimenGroup => {
    const { tubes, minTotalVolumeMl: total, ...rest } = group, needed = tubesFor(group);
    return {
      ...rest,
      ...(needed > (group.minDraws ?? 1) && { tubes: needed as NonNullable<typeof tubes> }),
      ...(total !== undefined && total > (group.minVolumeMl ?? 0) * needed && { minTotalVolumeMl: total }),
    };
  };
  const merged = new Map<string, SpecimenGroup>();
  const larger = <T extends number>(a?: T, b?: T) => ((a ?? 0) > (b ?? 0) ? a : b);
  for (const group of groups) {
    const { tubes: _, minDraws, minTotalVolumeMl, ...fits } = group, key = canonical(fits), same = merged.get(key);
    merged.set(key, same ? {
      ...fits, tubes: (tubesFor(same) + tubesFor(group)) as NonNullable<SpecimenGroup["tubes"]>,
      minDraws: larger(same.minDraws, minDraws), minTotalVolumeMl: larger(same.minTotalVolumeMl, minTotalVolumeMl),
    } : group);
  }
  return [...merged.values()].map(plain);
}

/** After any of them is after the first, and before any is before the last. */
function plainTiming<T extends { timing?: Timing }>({ timing, ...rest }: T): T {
  if (!timing) return rest as T;
  const { occurrence, ...kept } = timing, open = occurrence === "any" && timing.withinDays === undefined;
  const which = open ? (timing.when === "before" ? "last" : undefined) : occurrence;
  return { ...rest, timing: { ...kept, ...(which && { occurrence: which }) } } as T;
}

/** Whoever has the first event surely has the second, because it asks for the same or for less: more codes, a wider range, a looser time or none. */
function implies(a: TimedEvent, b: TimedEvent, narrower: Extent["narrower"]): boolean {
  const covered = (codes: Code[], wide: Code[]) => codes.every((code) => wide.some((w) => keyOf(w) === keyOf(code) || narrower.get(keyOf(w))?.has(keyOf(code))));
  const { value: v, timing: t } = a, { value: w, timing: u } = b;
  return a.type === b.type && covered(a.codes, b.codes) && (!b.result || a.result === b.result)
    && (!w || (v?.unit === w.unit && (v.min ?? -Infinity) >= (w.min ?? -Infinity) && (v.max ?? Infinity) <= (w.max ?? Infinity)))
    && (!b.onTreatment || (a.onTreatment !== undefined && covered(a.onTreatment, b.onTreatment)))
    && (!u || (t !== undefined && within(t, u) && (anyWill(u) ? implies(t.event, u.event, narrower) : t.occurrence === u.occurrence && canonical(t.event) === canonical(u.event))));
}
/** Every time in the first window is in the second. */
const within = (t: Timing, u: Timing) => (u.when === "around" || (t.when === u.when && (t.atLeastDays ?? 0) >= (u.atLeastDays ?? 0))) && (t.withinDays ?? Infinity) <= (u.withinDays ?? Infinity);
/** It doesn't matter which one it is: after the first, with no end, is after any of them. */
const anyWill = ({ when, occurrence, withinDays }: Timing) => occurrence === "any" || (withinDays === undefined && occurrence === (when === "before" ? "last" : undefined));

/** Without those that `drops` says another one makes needless. Of two that do that to each other, one stays. */
const needed = <T>(all: T[], drops: (other: T, one: T) => boolean): T[] => {
  const unique = [...new Map(all.map((one) => [canonical(one), one]))];
  return unique.filter(([key, one]) => !unique.some(([otherKey, other]) => otherKey !== key && drops(other, one) && (!drops(one, other) || otherKey < key))).map(([, one]) => one);
};

/** A list where any one event will do, or none may be there: without those that imply another, and one event for codes or treatments that share everything else. */
function anyOf(events: TimedEvent[], narrower: Extent["narrower"]): TimedEvent[] {
  const single = events.flatMap(({ codes, onTreatment, ...e }) => codes.flatMap((code): TimedEvent[] =>
    (onTreatment ? onTreatment.map((drug) => ({ ...e, codes: [code], onTreatment: [drug] })) : [{ ...e, codes: [code] }])));
  const join = (list: TimedEvent[], field: "codes" | "onTreatment") => {
    const merged = new Map<string, TimedEvent>();
    for (const event of list) {
      const { [field]: codes, ...rest } = event, key = canonical(rest), same = merged.get(key);
      merged.set(key, same?.[field] && codes ? { ...same, [field]: [...same[field], ...codes] } : event);
    }
    return [...merged.values()];
  };
  return join(join(needed(single, (other, one) => implies(one, other, narrower)), "onTreatment"), "codes");
}

interface Scale { lowest: number; highest: number; whole: boolean }

/** What a hospital's store can hold at all, from the vocabulary and what the hospital publishes or declares, and never from its patients. */
export interface Extent {
  firstYear?: number | undefined;
  lastYear: number;
  /** Every code, with itself and all narrower ones. For specimen types and body sites, of those that the hospital collects if it says which. */
  narrower: ReadonlyMap<string, ReadonlySet<string>>;
  recordsValues: SitePack["recordsValues"];
  collectsOnly: SitePack["collectsOnly"];
  measuresOnly: SitePack["measuresOnly"];
  /** Every test with numbers, and the scale of those that have one. */
  scales: ReadonlyMap<string, Scale | null>;
  /** Left out for the intended use. */
  notOffered: Code[];
}
const keyOf = ({ system, code }: Code) => `${system} ${code}`;
const codeOf = (key: string): Code => { const [system, code] = key.split(" "); return { system, code } as Code; };

/** Limits on a score or a percentage, without those that every number on its scale meets. If none does, always the same impossible ones. */
function plainValue({ min, max, unit }: NonNullable<RecordedEvent["value"]>, codes: Code[], { narrower, scales }: Extent): RecordedEvent["value"] {
  const found = codes.flatMap((code) => [...(narrower.get(keyOf(code)) ?? [keyOf(code)])]).map((key) => scales.get(key));
  const known = found.filter((scale) => scale != null);
  if (known.length < found.length) return { min, max, unit };
  const lowest = Math.min(...known.map((s) => s.lowest)), highest = Math.max(...known.map((s) => s.highest)), whole = known.every((s) => s.whole);
  const from = whole ? Math.ceil(min ?? lowest) : min ?? lowest, to = whole ? Math.floor(max ?? highest) : max ?? highest;
  if (from > highest || to < lowest || from > to) return { min: highest, max: lowest, unit };
  return from > lowest || to < highest ? { ...(from > lowest && { min: from }), ...(to < highest && { max: to }), unit } : undefined;
}

/** An event with only the widest of its codes, and a plain time and range. */
function plainEvent<T extends TimedEvent>(event: T, extent: Extent): T {
  const { value, timing, ...rest } = event, widestOf = (codes: Code[]) => widest(codes.map(keyOf), extent.narrower).map(codeOf);
  const limits = value && plainValue(value, event.codes, extent);
  return plainTiming({ ...rest, codes: widestOf(event.codes), ...(event.onTreatment && { onTreatment: widestOf(event.onTreatment) }), ...(limits && { value: limits }),
    ...(timing && { timing: { ...timing, event: plainEvent(timing.event, extent) } }) }) as T;
}
const plainPlace = ({ timing, ...group }: SpecimenGroup, extent: Extent): SpecimenGroup =>
  plainTiming({ ...group, ...(timing && { timing: { ...timing, event: plainEvent(timing.event, extent) } }) });

/** Only tumor tissue has a tumor origin or percent, so asking for those is asking for tumor tissue. */
function plainTumor(group: SpecimenGroup, extent: Extent): SpecimenGroup {
  if (!group.tumorOrigins && group.minTumorPercent === undefined) return plainTypes(group, extent);
  if (group.tissueStatuses && !group.tissueStatuses.includes("tumor")) return NOBODY;
  const tumor = plainTypes({ ...group, tissueStatuses: ["tumor"] }, extent);
  if (tumor === NOBODY) return NOBODY;
  const { tissueStatuses, ...plain } = tumor;
  return plain.tumorOrigins || plain.minTumorPercent !== undefined || !tissueStatuses ? plain : { ...plain, tissueStatuses };
}

/** Without a limit on the collection year that every specimen meets. */
function plainYears({ collectionYear, ...group }: SpecimenGroup, { firstYear, lastYear }: Extent): SpecimenGroup {
  const { from, under } = collectionYear ?? {};
  const years = { ...(from !== undefined && (firstYear === undefined || from > firstYear) && { from }), ...(under !== undefined && under <= lastYear && { under }) };
  return { ...group, ...(Object.keys(years).length > 0 && { collectionYear: years }) };
}

/** Nobody has a specimen like this, whatever else is asked of it. */
const NOBODY: SpecimenGroup = { types: [{ system: "SNOMED", code: "none" }] };
const widest = (codes: string[], narrower: Extent["narrower"]) => codes.filter((code) => !codes.some((other) => other !== code && narrower.get(other)?.has(code)));

/** The widest body sites that the hospital can have on record. Without a list from the hospital they stay as they are. */
function plainSites(group: SpecimenGroup, { narrower, collectsOnly }: Extent): SpecimenGroup {
  if (!group.bodySites || !collectsOnly.bodySites) return group;
  const fit = [...new Set(group.bodySites.flatMap((site) => [...(narrower.get(keyOf(site)) ?? [])]))];
  return fit.length > 0 ? { ...group, bodySites: widest(fit, narrower).map(codeOf) } : NOBODY;
}

/**
 * The widest specimen types that can fit, without values that none of them can have, and without a property for which each of them
 * always has one of the values asked for.
 */
function plainTypes(group: SpecimenGroup, { narrower, recordsValues, measuresOnly, collectsOnly, notOffered }: Extent): SpecimenGroup {
  if (group === NOBODY) return group;
  const under = (type: string) => narrower.get(type) ?? new Set(collectsOnly.specimenTypes ? [] : [type]);
  const asked = (Object.keys(recordsValues) as ListedField[]).filter((field) => group[field] && recordsValues[field]);
  const recorded = (field: ListedField, type: string) =>
    recordsValues[field]!.find(({ specimenTypes }) => !specimenTypes || specimenTypes.some((t) => under(keyOf(t)).has(type)));
  /** Of the values asked for, those that a specimen of this type can have. */
  const possible = (field: ListedField, type: string): string[] => {
    const entry = recorded(field, type), values = [...new Set<string>(group[field])];
    return entry ? values.filter((value) => (entry.values as string[]).includes(value)) : values;
  };
  const measured = (Object.entries(measuresOnly) as [NumberField, Code[]][]).filter(([field]) => group[field] !== undefined);
  const measurable = (type: string) => measured.every(([, types]) => types.some((t) => under(keyOf(t)).has(type)));
  const out = new Set(notOffered.map(keyOf));
  const fit = [...new Set(group.types.flatMap((t) => [...under(keyOf(t))]))].filter((type) => !out.has(type) && measurable(type) && asked.every((field) => possible(field, type).length > 0));
  if (fit.length === 0) return NOBODY;
  const types = widest(fit, narrower);
  const all = [...new Set(types.flatMap((type) => [...under(type)]))].filter((type) => !out.has(type));
  /** Every specimen of this type fits. */
  const given = (field: ListedField, type: string) => { const entry = recorded(field, type); return entry?.always && entry.values.length === possible(field, type).length; };
  const plain: SpecimenGroup = { ...group, types: types.map(codeOf), ...Object.fromEntries(asked.map((field) => [field, [...new Set(fit.flatMap((type) => possible(field, type)))]])) };
  // A property can go if what it would leave out is left out by another one that stays.
  for (const field of asked) {
    const others = asked.filter((other) => other !== field && plain[other]);
    if (all.every((type) => given(field, type) || !measurable(type) || others.some((other) => possible(other, type).length === 0))) delete plain[field];
  }
  return plain;
}

/** The whole question in the one way that stands for all equal ones, as far as its form shows that they are equal. */
export function plainQuery({ has = [], hasAnyOf = [], lacks, sameDay, ...query }: Query, extent: Extent): Query {
  const { narrower } = extent, plain = (event: TimedEvent) => plainEvent(event, extent), sure = (a: TimedEvent, b: TimedEvent) => implies(a, b, narrower);
  const fitting = query.specimenGroups.map((group) => plainTumor(plainSites(plainYears(plainPlace(group, extent), extent), extent), extent));
  if (fitting.includes(NOBODY)) return { version: query.version, intendedUse: query.intendedUse, specimenGroups: [NOBODY] };
  const specimenGroups = plainGroups(fitting);
  const either = hasAnyOf.map((events) => anyOf(events.map(plain), narrower));
  const must = [...has.map(plain), ...either.flatMap((events) => (events.length === 1 ? events : []))];
  // Whatever is placed around an event shows that the patient has it.
  const shown = [...must, ...specimenGroups].flatMap((x) => (x.timing ? [x.timing.event] : []));
  const kept = needed(must, sure).filter((event) => !shown.some((other) => sure(other, event)));
  const open = needed(either.filter((events) => events.length > 1 && ![...shown, ...must].some((one) => events.some((event) => sure(one, event)))),
    (other, one) => other.every((a) => one.some((b) => sure(a, b))));
  return {
    ...query, specimenGroups,
    ...(kept.length > 0 && { has: kept }), ...(open.length > 0 && { hasAnyOf: open }), ...(lacks && { lacks: anyOf(lacks.map(plain), narrower) }),
    // One specimen is always from one day.
    ...(sameDay && tubesPerPatient(specimenGroups) !== 1 && { sameDay }),
  };
}

/** Answers questions from one hospital's de-identified store. */
export class Site implements Answerer {
  readonly #db: DuckDBConnection;
  readonly #pack: SitePack;
  readonly #privacy: Privacy;
  readonly #dataAsOf: string;
  readonly #buildId: string;
  readonly #narrower: Extent["narrower"];
  /** The budget didn't cover the summary, and it never grows. */
  #stockTooDear = false;
  /** The question being counted. runQuery can't run two at once, and a stock summary asks some while others arrive. */
  #counting: Promise<unknown> = Promise.resolve();
  readonly #scales: Extent["scales"];

  private constructor(db: DuckDBConnection, pack: SitePack, privacy: Privacy, dataAsOf: string, buildId: string, { narrower, scales }: Pick<Extent, "narrower" | "scales">) {
    this.#db = db;
    this.#pack = pack;
    this.#privacy = privacy;
    this.#dataAsOf = dataAsOf;
    this.#buildId = buildId;
    this.#narrower = narrower;
    this.#scales = scales;
  }

  static async open(db: DuckDBConnection, pack: SitePack, privacy: Privacy): Promise<Site> {
    const rows = await db.runAndReadAll("SELECT source_release_date::VARCHAR, build_id::VARCHAR FROM cdm_source");
    const [dataAsOf, buildId] = rows.getRows()[0] as [string, string];
    const { specimenTypes, bodySites = [] } = pack.collectsOnly;
    const kinds = (await db.runAndReadAll(`
      SELECT w.vocabulary_id || ' ' || w.concept_code, list(n.vocabulary_id || ' ' || n.concept_code) FROM concept n
      JOIN concept_ancestor a ON a.descendant_concept_id = n.concept_id JOIN concept w ON w.concept_id = a.ancestor_concept_id AND w.domain_id = n.domain_id
      WHERE (n.domain_id = 'Specimen' AND ($1 = '' OR list_contains(string_split($1, ','), n.vocabulary_id || ' ' || n.concept_code)))
        OR (n.domain_id = 'Spec Anatomic Site' AND list_contains(string_split($2, ','), n.vocabulary_id || ' ' || n.concept_code))
        OR n.domain_id IN ('Condition', 'Drug', 'Procedure', 'Measurement', 'Observation')
      GROUP BY 1`, [(specimenTypes ?? []).map(keyOf).join(","), bodySites.map(keyOf).join(",")])).getRowsJS() as [string, string[]][];
    const tests = (await db.runAndReadAll(`
      SELECT vocabulary_id || ' ' || concept_code, lowest, highest, whole FROM measurement_unit JOIN concept ON concept_id = measurement_concept_id`)).getRowsJS() as [string, number | null, number | null, boolean][];
    return new Site(db, pack, privacy, dataAsOf, buildId, {
      narrower: new Map(kinds.map(([code, narrower]) => [code, new Set(narrower)])),
      scales: new Map(tests.map(([code, lowest, highest, whole]) => [code, lowest === null || highest === null ? null : { lowest, highest, whole }])),
    });
  }

  /** Opens the store read-only and shut off from the network and other files. */
  static async openFile(storePath: string, pack: SitePack, privacy: Privacy): Promise<Site> {
    const instance = await DuckDBInstance.create(storePath, { access_mode: "READ_ONLY" });
    const db = await instance.connect();
    await db.run("SET enable_external_access = false");
    return Site.open(db, pack, privacy);
  }

  /** Like openFile, but moves to the new store when a build replaces the file. */
  static async followFile(storePath: string, pack: SitePack, privacy: Privacy): Promise<Answerer> {
    const version = async () => {
      const { ino, mtimeMs } = await stat(storePath);
      return `${ino} ${mtimeMs}`;
    };
    let current = await version();
    let site = await Site.openFile(storePath, pack, privacy);
    /** Work on the open store. */
    let running: Promise<unknown>[] = [];
    const move = async () => {
      const latest = await version();
      if (latest === current) return;
      const next = await Site.openFile(storePath, pack, privacy), old = site, unfinished = running;
      [site, current, running] = [next, latest, []];
      // A stock summary can still be at work on the old one.
      void Promise.allSettled(unfinished).then(() => old.#db.closeSync());
    };
    let moving: Promise<void> | undefined;
    const onLatest = async <T>(work: (site: Site) => Promise<T>): Promise<T> => {
      await (moving ??= move().finally(() => (moving = undefined)));
      const result = work(site), mine = running;
      mine.push(result);
      try { return await result; } finally { mine.splice(mine.indexOf(result), 1); }
    };
    return {
      get manifest() {
        return site.manifest;
      },
      async answer(query, step) {
        return onLatest((latest) => latest.answer(query, step));
      },
      async stock(published) {
        return onLatest((latest) => latest.stock(published));
      },
    };
  }

  /** Dates are shifted back by up to a year. */
  #extent(notOffered: Code[]): Extent {
    const { collectingSince: since, recordsValues, collectsOnly, measuresOnly } = this.#pack;
    return { firstYear: since && since - 1, lastYear: Number(this.#dataAsOf.slice(0, 4)), narrower: this.#narrower, scales: this.#scales, recordsValues, collectsOnly, measuresOnly, notOffered };
  }

  get manifest(): SiteManifest {
    const { name, capabilities, addOns, terms, service } = this.#pack;
    return { contractVersion: 2, name, capabilities, addOns, terms, ...(service && { service }), dataAsOf: this.#dataAsOf };
  }

  async answer(query: Query, step?: Step): Promise<SiteAnswer> {
    try {
      return await this.#answer(query, step);
    } catch (error) {
      if (error instanceof Error && TEMPORARY.test(error.message)) throw new TemporaryError(error.message, { cause: error });
      throw error;
    }
  }

  async #answer(query: Query, step?: Step): Promise<SiteAnswer> {
    const { notOffered, refused } = await termsFor(this.#db, query, this.#pack.terms);
    if (refused) return { status: "declined", why: "intended-use" };
    const { checkable, undetermined } = await (step ?? untraced)("codes", "sql", CODE_CHECK_SQL, () => coverage(this.#db, query, this.#pack));
    if (undetermined.length === 0) return this.#count(query, notOffered, step);
    if (!checkable) return { status: "indeterminate", undetermined, upTo: null };
    // Exactly what asking the wider question gives, noise and charge included, so this reveals nothing more.
    const answer = await this.#count(checkable, notOffered, step);
    if (answer.status !== "answered") return answer; // too few with fewer conditions is too few
    const { status, ...upTo } = answer;
    return { status: "indeterminate", undetermined, upTo };
  }

  /** The question as it is counted, noise labels and charges included. */
  #plan(query: Query, leftOut: Code[]) {
    const { epsilon } = this.#pack.release;
    // The counts are the same, noise included, whichever breakdown comes with them. Otherwise
    // asking once per breakdown would give several noisy versions of one count.
    const { breakdown: by, ...rest } = query;
    const counted = { ...plainQuery(rest, this.#extent(leftOut)), intendedUse: query.intendedUse.filter((use) => !this.#pack.alwaysPermitted.includes(use)) };
    // Terms can leave out narrower types for another use, and that is another question.
    const notOffered = leftOut.filter((type) => counted.specimenGroups.some(({ types }) => types.some((t) => this.#narrower.get(keyOf(t))?.has(keyOf(type)))));
    const store = notOffered.length > 0 ? `${this.#buildId} without ${canonical(notOffered)}` : this.#buildId;
    const question = `${store} ${normalize(counted)}`;
    const split = `${question} by ${by}`;
    const splitBy = by && this.#pack.capabilities.includes(BREAKDOWN_NEEDS[by]) ? by : undefined;
    return { counted, notOffered, question, split, splitBy, charges: [{ question, epsilon }, ...(splitBy ? [{ question: split, epsilon }] : [])] };
  }

  async #count(query: Query, leftOut: Code[], step?: Step): Promise<SiteAnswer> {
    const trace = step ?? untraced;
    const rules = this.#pack.release;
    const { epsilon, minCount } = rules;
    const { counted, notOffered, question, split, splitBy, charges } = this.#plan(query, leftOut);
    if (!(await this.#privacy.ledger.spend(charges))) return { status: "declined" };
    const { patients: exact, byValue } = await (this.#counting = this.#counting.catch(() => undefined)
      .then(() => runQuery(this.#db, counted, notOffered, trace, splitBy && { by: splitBy, dataAsOf: this.#dataAsOf })) as ReturnType<typeof runQuery>);
    return trace("release", "code", `release(patients, specimensPerPatient, { epsilon: ${epsilon}, minCount: ${minCount} }, noise, question, dataAsOf)`, () => {
      const answer = release(exact, tubesPerPatient(query.specimenGroups), rules, this.#privacy.noise, question, this.#dataAsOf);
      const by = query.breakdown;
      if (answer.status !== "answered" || !by) return answer;
      return { ...answer, breakdown: byValue ? releaseBreakdown(byValue, breakdownGroups(by, this.#dataAsOf), by, rules, this.#privacy.noise, split) : null };
    });
  }

  /** Changes with every build and with the settings, so that a summary is worked out once for each. */
  get #stockVersion() {
    return createHash("sha256").update(JSON.stringify([STOCK_FORMAT, this.#buildId, this.#pack])).digest("hex").slice(0, 16);
  }

  /**
   * What the hospital publishes for browsing: null for nothing, undefined if what is out is up to date. Every number of patients is the answer to an ordinary
   * question: same noise label, same gate, same charge. The specimens they have are one more count each. Only the counting is done for all of them at once.
   */
  async stock(published?: string): Promise<Stock | null | undefined> {
    const { stock: asked, terms, release: rules } = this.#pack;
    const version = this.#stockVersion;
    if (!asked || terms.length === 0 || this.#stockTooDear) return null;
    if (version === published) return undefined;
    const specimenTypes = [ANY_SPECIMEN, ...terms.flatMap((t) => t.specimenTypes)];
    const mostPerPatient = specimenTypes.map((type) => (type === ANY_SPECIMEN ? asked.mostPerPatient.any : asked.mostPerPatient.types.find((t) => t.specimenTypes.some((x) => keyOf(x) === keyOf(type)))?.specimens ?? null));
    const columns: (StockColumn | undefined)[] = [];
    for (const use of asked.uses) for (const [t, type] of specimenTypes.entries()) {
      const { notOffered, refused } = await termsFor(this.#db, stockQuery(null, type, use), terms);
      columns.push(refused ? undefined : { type, use, notOffered, most: mostPerPatient[t]! });
    }
    const offered = columns.filter((c) => c !== undefined);
    if (offered.length === 0) return null;

    const cohorts = [];
    for (const event of [null, ...asked.cohorts]) {
      const { undetermined } = await coverage(this.#db, stockQuery(event, ANY_SPECIMEN, asked.uses[0]!), this.#pack);
      cohorts.push({ event, recorded: undetermined.length === 0 });
    }
    const recorded = cohorts.filter((c) => c.recorded).map((c) => c.event);
    const plans = recorded.map((event) => offered.map(({ type, use, notOffered, most }) => {
      const plan = this.#plan(stockQuery(event, type, use), notOffered), specimens = `${plan.question} specimens, at most ${most} each`;
      return { question: plan.question, specimens, charges: [...plan.charges, ...(most !== null && most > 1 ? [{ question: specimens, epsilon: rules.epsilon }] : [])] };
    }));
    const splits = STOCK_BREAKDOWNS.filter((by) => this.#pack.capabilities.includes(BREAKDOWN_NEEDS[by]))
      .map((by) => ({ by, columns: asked.uses.map((use) => offered.find((c) => c.use === use && c.type === ANY_SPECIMEN)) }));
    const splitQuestion = (by: Breakdown, { type, use }: StockColumn): Query => ({ ...stockQuery(null, type, use), breakdown: by });

    // All of it or nothing, or a summary could eat up the budget and still not be published.
    const charges = [...plans.flat(), ...splits.flatMap(({ by, columns }) => columns.flatMap((c) => (c ? [this.#plan(splitQuestion(by, c), c.notOffered)] : [])))].flatMap((p) => p.charges);
    const once = [...new Map(charges.map((c) => [c.question, c])).values()], cost = once.reduce((sum, c) => sum + c.epsilon, 0);
    if (cost > (asked.budget ?? Infinity) || !(await this.#privacy.ledger.spend(once))) {
      this.#stockTooDear = true;
      return null;
    }

    const exact = await runStock(this.#db, recorded, offered);
    const shown = exact.map((held, cohort) => held.map(({ patients, specimens }, n) => {
      const plan = plans[cohort]![n]!, answer = release(patients, 1, rules, this.#privacy.noise, plan.question, this.#dataAsOf);
      return { patients: answer.status === "answered" ? answer.patients : null, specimens: releaseSpecimens(specimens, offered[n]!.most, answer, rules, this.#privacy.noise, plan.specimens) };
    }));
    const table = (event: RecordedEvent | null, of: "patients" | "specimens") => asked.uses.map((_, u) => specimenTypes.map((_, t) => {
      const column = columns[u * specimenTypes.length + t];
      return column ? shown[recorded.indexOf(event)]![offered.indexOf(column)]![of] : null;
    }));
    const breakdowns: Stock["breakdowns"] = [];
    for (const { by, columns } of splits) {
      const patients = [];
      for (const column of columns) {
        const answer = column && await this.#count(splitQuestion(by, column), column.notOffered);
        const groups = answer?.status === "answered" && answer.breakdown;
        patients.push(groups ? groups.map((g) => g.patients) : breakdownGroups(by, this.#dataAsOf).map(() => null));
      }
      breakdowns.push({ by, patients });
    }
    return {
      version, dataAsOf: this.#dataAsOf, uses: asked.uses, specimenTypes, mostPerPatient, breakdowns,
      cohorts: cohorts.map(({ event, recorded: known }) => ({
        event, patients: known ? table(event, "patients") : null, specimens: known ? table(event, "specimens") : null,
      })),
    };
  }
}
