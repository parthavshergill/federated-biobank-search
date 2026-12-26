import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { missingCapabilities, type Query, type SiteAnswer, type SiteManifest } from "@fbs/contracts";
import { TemporaryError, type Answerer } from "./agent.ts";
import { release } from "./gate.ts";
import type { SitePack } from "./pack.ts";
import { hasUnknownCode, KNOWN_CODE_SQL, runQuery, runQueryInSteps } from "./runner.ts";
import { untraced, type Step } from "./tracer.ts";

/** DuckDB problems that can pass: a busy machine, or a store file being replaced. */
const TEMPORARY = /^(Out of Memory|IO) Error:/;

/** Answers questions from one hospital's canonical store. */
export class Site implements Answerer {
  readonly #db: DuckDBConnection;
  readonly #pack: SitePack;
  readonly #dataAsOf: string;

  private constructor(db: DuckDBConnection, pack: SitePack, dataAsOf: string) {
    this.#db = db;
    this.#pack = pack;
    this.#dataAsOf = dataAsOf;
  }

  static async open(db: DuckDBConnection, pack: SitePack): Promise<Site> {
    const rows = await db.runAndReadAll("SELECT source_release_date::VARCHAR FROM cdm_source");
    return new Site(db, pack, String(rows.getRows()[0]![0]));
  }

  /** Opens the store read-only and shut off from the network and other files. */
  static async openFile(storePath: string, pack: SitePack): Promise<Site> {
    const instance = await DuckDBInstance.create(storePath, { access_mode: "READ_ONLY" });
    const db = await instance.connect();
    await db.run("SET enable_external_access = false");
    return Site.open(db, pack);
  }

  get manifest(): SiteManifest {
    const { name, capabilities } = this.#pack;
    return { contractVersion: 1, name, capabilities, dataAsOf: this.#dataAsOf };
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
    if (await trace("codes", "sql", KNOWN_CODE_SQL, () => hasUnknownCode(this.#db, query))) return { status: "cannot-answer", missing: ["code"] };
    const raw = step ? await runQueryInSteps(this.#db, query, step) : await runQuery(this.#db, query);
    const rules = this.#pack.release;
    return trace("release", "code", `release(raw, { minCount: ${rules.minCount} }, dataAsOf)`, () => release(raw, rules, this.#dataAsOf));
  }
}
