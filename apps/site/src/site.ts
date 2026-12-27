import { stat } from "node:fs/promises";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { BREAKDOWN_NEEDS, breakdownGroups, tubesFor, tubesPerPatient, type Code, type Query, type SiteAnswer, type SiteManifest, type SpecimenGroup, type TimedEvent, type Timing } from "@fbs/contracts";
import { TemporaryError, type Answerer } from "./agent.ts";
import { CODE_CHECK_SQL, coverage } from "./coverage.ts";
import { release, releaseBreakdown } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import { canonical, normalize, type Ledger, type Noise } from "./privacy.ts";
import { breakdownSql, runBreakdown, runQuery, runQueryInSteps, termsFor } from "./runner.ts";
import { untraced, type Step } from "./tracer.ts";

/** DuckDB problems that can pass: a busy machine, or a store file being replaced. */
const TEMPORARY = /^(Out of Memory|IO) Error:/;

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

/** Events that differ only in their codes are one with the codes of all of them, where any one will do. */
function joined(events: TimedEvent[]): TimedEvent[] {
  const merged = new Map<string, TimedEvent>();
  for (const { codes, ...rest } of events.map(plainTiming)) {
    const key = canonical(rest);
    merged.set(key, { ...rest, codes: [...(merged.get(key)?.codes ?? []), ...codes] });
  }
  return [...merged.values()];
}

/** The whole question in the one way that stands for all equal ones, as far as its form shows that they are equal. */
export function plainQuery({ has = [], hasAnyOf = [], lacks, sameDay, ...query }: Query): Query {
  const specimenGroups = plainGroups(query.specimenGroups.map(plainTiming));
  const either = hasAnyOf.map(joined);
  const must = [...has.map(plainTiming), ...either.flatMap((events) => (events.length === 1 ? events : []))];
  // Whatever is placed around an event shows that the patient has it.
  const shown = new Set([...must, ...specimenGroups].flatMap((x) => (x.timing ? [canonical(x.timing.event)] : [])));
  const certain = new Set([...shown, ...must.map(canonical)]);
  const kept = must.filter((event) => !shown.has(canonical(event)));
  const open = either.filter((events) => events.length > 1 && !events.some((event) => certain.has(canonical(event))));
  return {
    ...query, specimenGroups,
    ...(kept.length > 0 && { has: kept }), ...(open.length > 0 && { hasAnyOf: open }), ...(lacks && { lacks: joined(lacks) }),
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

  private constructor(db: DuckDBConnection, pack: SitePack, privacy: Privacy, dataAsOf: string, buildId: string) {
    this.#db = db;
    this.#pack = pack;
    this.#privacy = privacy;
    this.#dataAsOf = dataAsOf;
    this.#buildId = buildId;
  }

  static async open(db: DuckDBConnection, pack: SitePack, privacy: Privacy): Promise<Site> {
    const rows = await db.runAndReadAll("SELECT source_release_date::VARCHAR, build_id::VARCHAR FROM cdm_source");
    const [dataAsOf, buildId] = rows.getRows()[0] as [string, string];
    return new Site(db, pack, privacy, dataAsOf, buildId);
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
    return {
      get manifest() {
        return site.manifest;
      },
      async answer(query, step) {
        const latest = await version();
        if (latest !== current) {
          const next = await Site.openFile(storePath, pack, privacy);
          site.#db.closeSync();
          [site, current] = [next, latest];
        }
        return site.answer(query, step);
      },
    };
  }

  get manifest(): SiteManifest {
    const { name, capabilities, addOns, terms } = this.#pack;
    return { contractVersion: 2, name, capabilities, addOns, terms, dataAsOf: this.#dataAsOf };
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

  async #count(query: Query, notOffered: Code[], step?: Step): Promise<SiteAnswer> {
    const trace = step ?? untraced;
    const rules = this.#pack.release;
    const { epsilon, minCount } = rules;
    // The counts are the same, noise included, whichever breakdown comes with them. Otherwise
    // asking once per breakdown would give several noisy versions of one count.
    const { breakdown: by, ...rest } = query;
    const counted = { ...plainQuery(rest), intendedUse: query.intendedUse.filter((use) => !this.#pack.alwaysPermitted.includes(use)) };
    // Terms can leave out other types for another use, and that is another question.
    const store = notOffered.length > 0 ? `${this.#buildId} without ${canonical(notOffered)}` : this.#buildId;
    const question = `${store} ${normalize(counted)}`;
    const split = `${question} by ${by}`;
    const splits = by && this.#pack.capabilities.includes(BREAKDOWN_NEEDS[by]);
    const charges = [{ question, epsilon: epsilon }, ...(splits ? [{ question: split, epsilon }] : [])];
    if (!(await this.#privacy.ledger.spend(charges))) return { status: "declined" };
    const exact = step ? await runQueryInSteps(this.#db, counted, notOffered, step) : await runQuery(this.#db, counted, notOffered);
    const byValue = splits && await trace("breakdown", "sql", breakdownSql(by, this.#dataAsOf).trim(), () => runBreakdown(this.#db, counted, notOffered, by, this.#dataAsOf));
    return trace("release", "code", `release(patients, specimensPerPatient, { epsilon: ${epsilon}, minCount: ${minCount} }, noise, question, dataAsOf)`, () => {
      const answer = release(exact, tubesPerPatient(query.specimenGroups), rules, this.#privacy.noise, question, this.#dataAsOf);
      if (answer.status !== "answered" || !by) return answer;
      return { ...answer, breakdown: byValue ? releaseBreakdown(byValue, breakdownGroups(by, this.#dataAsOf), by, rules, this.#privacy.noise, split) : null };
    });
  }
}
