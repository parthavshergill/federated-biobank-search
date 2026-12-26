import { stat } from "node:fs/promises";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { missingCapabilities, type Query, type SiteAnswer, type SiteManifest } from "@fbs/contracts";
import { TemporaryError, type Answerer } from "./agent.ts";
import { COUNTS_PER_ANSWER, release } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import { normalize, type Ledger, type Noise } from "./privacy.ts";
import { CODE_CHECK_SQL, hasUnansweredCode, runQuery, runQueryInSteps } from "./runner.ts";
import { untraced, type Step } from "./tracer.ts";

/** DuckDB problems that can pass: a busy machine, or a store file being replaced. */
const TEMPORARY = /^(Out of Memory|IO) Error:/;

export interface Privacy {
  noise: Noise;
  ledger: Ledger;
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
    const { name, capabilities, addOns } = this.#pack;
    return { contractVersion: 2, name, capabilities, addOns, dataAsOf: this.#dataAsOf };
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
    const missing = missingCapabilities(query, this.#pack.capabilities);
    if (missing.length > 0) return { status: "cannot-answer", missing };
    const trace = step ?? untraced;
    if (await trace("codes", "sql", CODE_CHECK_SQL, () => hasUnansweredCode(this.#db, query, this.#pack.recordsOnly))) return { status: "cannot-answer", missing: ["code"] };
    const rules = this.#pack.release;
    const { epsilon, minCount, maxSpecimensPerPatient } = rules;
    const question = `${this.#buildId} ${normalize(query)}`;
    if (!(await this.#privacy.ledger.spend(question, COUNTS_PER_ANSWER * epsilon))) return { status: "declined" };
    const raw = step
      ? await runQueryInSteps(this.#db, query, maxSpecimensPerPatient, step)
      : await runQuery(this.#db, query, maxSpecimensPerPatient);
    return trace("release", "code", `release(raw, { epsilon: ${epsilon}, minCount: ${minCount}, maxSpecimensPerPatient: ${maxSpecimensPerPatient} }, noise, question, dataAsOf)`,
      () => release(raw, rules, this.#privacy.noise, question, this.#dataAsOf));
  }
}
