import { stat } from "node:fs/promises";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { BREAKDOWN_NEEDS, breakdownGroups, type Query, type SiteAnswer, type SiteManifest, type SpecimenGroup } from "@fbs/contracts";
import { TemporaryError, type Answerer } from "./agent.ts";
import { CODE_CHECK_SQL, coverage } from "./coverage.ts";
import { release, releaseBreakdown, releases } from "./gate.ts";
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

/** A total that any one matching specimen already reaches changes nothing, so it must not get its own noise. */
function withoutIdleTotal(group: SpecimenGroup): SpecimenGroup {
  const { minTotalVolumeMl, ...rest } = group;
  return minTotalVolumeMl !== undefined && minTotalVolumeMl <= (group.minVolumeMl ?? 0) ? rest : group;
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
    const { checkable, undetermined } = await (step ?? untraced)("codes", "sql", CODE_CHECK_SQL, () => coverage(this.#db, query, this.#pack));
    if (undetermined.length === 0) return this.#count(query, step);
    if (!checkable) return { status: "indeterminate", undetermined, upTo: null };
    // Exactly what asking the wider question gives, noise and charge included, so this reveals nothing more.
    const answer = await this.#count(checkable, step);
    if (answer.status !== "answered") return answer; // too few with fewer conditions is too few
    const { status, ...upTo } = answer;
    return { status: "indeterminate", undetermined, upTo };
  }

  async #count(query: Query, step?: Step): Promise<SiteAnswer> {
    const trace = step ?? untraced;
    const { notOffered, refused } = await termsFor(this.#db, query, this.#pack.terms);
    if (refused) return { status: "declined", why: "intended-use" };
    const rules = this.#pack.release;
    const { epsilon, minCount, maxSpecimensPerPatient } = rules;
    // The counts are the same, noise included, whichever breakdown comes with them. Otherwise
    // asking once per breakdown would give several noisy versions of one count.
    const { breakdown: by, ...rest } = query;
    // A repeated group means nothing, so it must not change a count either.
    const plain = query.specimenGroups.map(withoutIdleTotal), asked = plain.map(canonical), groups = [...new Set(asked)];
    const counted = {
      ...rest,
      intendedUse: query.intendedUse.filter((use) => !this.#pack.alwaysPermitted.includes(use)),
      specimenGroups: groups.map((g) => plain[asked.indexOf(g)]!),
    };
    const shape = { groups, allInStock: counted.specimenGroups.every((g) => g.availableNow) };
    // Terms can leave out other types for another use, and that is another question.
    const store = notOffered.length > 0 ? `${this.#buildId} without ${canonical(notOffered)}` : this.#buildId;
    const question = `${store} ${normalize(counted)}`;
    const split = `${question} by ${by}`;
    const splits = by && this.#pack.capabilities.includes(BREAKDOWN_NEEDS[by]);
    const charges = [{ question, epsilon: releases(shape) * epsilon }, ...(splits ? [{ question: split, epsilon }] : [])];
    if (!(await this.#privacy.ledger.spend(charges))) return { status: "declined" };
    const raw = step
      ? await runQueryInSteps(this.#db, counted, { maxPerPatient: maxSpecimensPerPatient, notOffered }, step)
      : await runQuery(this.#db, counted, { maxPerPatient: maxSpecimensPerPatient, notOffered });
    const byValue = splits && await trace("breakdown", "sql", breakdownSql(by, this.#dataAsOf).trim(), () => runBreakdown(this.#db, counted, notOffered, by, this.#dataAsOf));
    return trace("release", "code", `release(raw, { epsilon: ${epsilon}, minCount: ${minCount}, maxSpecimensPerPatient: ${maxSpecimensPerPatient} }, noise, question, dataAsOf)`, () => {
      const answer = release(raw, rules, this.#privacy.noise, question, shape, this.#dataAsOf);
      if (answer.status !== "answered") return answer;
      answer.availableByGroup = asked.map((g) => answer.availableByGroup![groups.indexOf(g)]!);
      if (!by) return answer;
      return { ...answer, breakdown: byValue ? releaseBreakdown(byValue, breakdownGroups(by, this.#dataAsOf), by, rules, this.#privacy.noise, split) : null };
    });
  }
}
