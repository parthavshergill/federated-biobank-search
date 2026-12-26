import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  missingCapabilities, summarize,
  type QueryRequest, type QueryResult, type SiteAnswer, type SiteManifest, type SiteResult, type Task,
} from "@fbs/contracts";
import type { Pool } from "pg";

/** A task handed to a site that then goes quiet is offered again after this long. */
const CLAIM_SECONDS = 10;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** All hub state lives in Postgres, so any number of hub containers can run side by side. */
export class HubStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async migrate(): Promise<void> {
    await this.#pool.query(await readFile(join(import.meta.dirname, "schema.sql"), "utf8"));
  }

  async registerSite(id: string, token: string): Promise<void> {
    await this.#pool.query(
      `INSERT INTO sites (id, token_hash) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET token_hash = EXCLUDED.token_hash`,
      [id, hash(token)],
    );
  }

  async siteForToken(token: string): Promise<string | undefined> {
    const { rows } = await this.#pool.query("SELECT id FROM sites WHERE token_hash = $1", [hash(token)]);
    return rows[0]?.id;
  }

  async saveManifest(siteId: string, manifest: SiteManifest): Promise<void> {
    await this.#pool.query("UPDATE sites SET manifest = $2 WHERE id = $1", [siteId, manifest]);
  }

  async listSites(): Promise<{ siteId: string; manifest: SiteManifest }[]> {
    const { rows } = await this.#pool.query(
      `SELECT id AS "siteId", manifest FROM sites WHERE manifest IS NOT NULL ORDER BY id`,
    );
    return rows;
  }

  /** Records the question and puts one task in the mailbox of every site that has connected. */
  async ask(request: QueryRequest, deadlineSeconds: number): Promise<string> {
    const queryId = randomUUID();
    const sites = await this.listSites();
    const client = await this.#pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO queries (id, request) VALUES ($1, $2)", [queryId, request]);
      for (const { siteId, manifest } of sites) {
        // The manifest already settles some answers; don't bother the site for those.
        const missing = missingCapabilities(request.query, manifest.capabilities);
        const answer: SiteAnswer | null = missing.length > 0 ? { status: "cannot-answer", missing } : null;
        await client.query(
          `INSERT INTO tasks (id, query_id, site_id, expires_at, answer, answered_at)
           VALUES ($1, $2, $3, now() + make_interval(secs => $4), $5::jsonb, CASE WHEN $5::jsonb IS NOT NULL THEN now() END)`,
          [randomUUID(), queryId, siteId, deadlineSeconds, answer],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return queryId;
  }

  /** Takes the oldest open task for a site. Safe when several hubs poll at once. */
  async claimTask(siteId: string): Promise<Task | undefined> {
    const { rows } = await this.#pool.query(
      `UPDATE tasks t SET claimed_at = now()
       FROM queries q
       WHERE q.id = t.query_id AND t.id = (
         SELECT id FROM tasks
         WHERE site_id = $1 AND answer IS NULL AND expires_at > now()
           AND (claimed_at IS NULL OR claimed_at < now() - make_interval(secs => $2))
         ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING t.id, t.expires_at, q.request`,
      [siteId, CLAIM_SECONDS],
    );
    const row = rows[0];
    return row && { id: row.id, siteId, expiresAt: row.expires_at.toISOString(), request: row.request };
  }

  /** Returns false if the task isn't this site's, is already answered, or is past its deadline. */
  async saveAnswer(siteId: string, taskId: string, answer: SiteAnswer): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      `UPDATE tasks SET answer = $3, answered_at = now()
       WHERE id = $1 AND site_id = $2 AND answer IS NULL AND expires_at > now()`,
      [taskId, siteId, answer],
    );
    return rowCount === 1;
  }

  async result(queryId: string): Promise<QueryResult | undefined> {
    const { rows } = await this.#pool.query(
      `SELECT q.id, t.site_id, s.manifest->>'name' AS name, t.answer, t.expires_at <= now() AS expired
       FROM queries q LEFT JOIN tasks t ON t.query_id = q.id LEFT JOIN sites s ON s.id = t.site_id
       WHERE q.id = $1 ORDER BY t.site_id`,
      [queryId],
    );
    if (rows.length === 0) return undefined;
    const sites: SiteResult[] = rows
      .filter((r) => r.site_id !== null)
      .map((r) => ({
        siteId: r.site_id,
        name: r.name,
        ...((r.answer as SiteAnswer | null) ?? { status: r.expired ? "no-reply" as const : "waiting" as const }),
      }));
    return summarize(queryId, sites);
  }
}
