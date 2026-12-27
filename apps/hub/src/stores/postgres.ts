import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import type { DataStore, StoredTask } from "../store.ts";

/** For AWS, on-prem and the local compose stack. Creates its tables if they are missing. */
export async function postgresStore(pool: Pool): Promise<DataStore> {
  await pool.query(await readFile(join(import.meta.dirname, "postgres.sql"), "utf8"));
  return {
    async saveManifest(siteId, manifest, now) {
      await pool.query(
        `INSERT INTO sites (id, manifest, last_seen_at) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET manifest = EXCLUDED.manifest, last_seen_at = EXCLUDED.last_seen_at`,
        [siteId, manifest, now],
      );
    },
    async seeSite(siteId, now) {
      await pool.query("UPDATE sites SET last_seen_at = $2 WHERE id = $1", [siteId, now]);
    },
    async listSites() {
      return (await pool.query(`SELECT id AS "siteId", manifest, last_seen_at AS "lastSeenAt" FROM sites ORDER BY id`)).rows;
    },
    async saveStock(siteId, stock) {
      if (!stock) await pool.query("DELETE FROM site_stock WHERE site_id = $1", [siteId]);
      else await pool.query("INSERT INTO site_stock (site_id, stock) VALUES ($1, $2) ON CONFLICT (site_id) DO UPDATE SET stock = EXCLUDED.stock", [siteId, stock]);
    },
    async listStock() {
      return (await pool.query(`SELECT site_id AS "siteId", stock FROM site_stock ORDER BY site_id`)).rows;
    },
    async saveQuery({ id, request, createdAt, expiresAt, tasks }) {
      // One statement, so it is saved whole or not at all.
      await pool.query(
        `WITH q AS (INSERT INTO queries (id, request, created_at, expires_at) VALUES ($1, $2, $3, $4))
         INSERT INTO tasks (id, query_id, site_id, expires_at, available_at, retries, claimed_at, answer, answered_at, trace, traced_at)
         SELECT (t->>'id')::uuid, $1, t->>'siteId', $4, $3, (t->>'retries')::int, (t->>'claimedAt')::timestamptz,
                nullif(t->'answer', 'null'), (t->>'answeredAt')::timestamptz, nullif(t->'trace', 'null'), (t->>'tracedAt')::timestamptz
         FROM jsonb_array_elements($5::jsonb) t`,
        [id, request, createdAt, expiresAt, JSON.stringify(tasks)],
      );
    },
    async getQuery(id) {
      const { rows } = await pool.query(
        `SELECT id, request, created_at AS "createdAt", expires_at AS "expiresAt" FROM queries WHERE id = $1`, [id]);
      if (!rows[0]) return undefined;
      const tasks = await pool.query<StoredTask>(
        `SELECT id, site_id AS "siteId", answer, retries, claimed_at AS "claimedAt", answered_at AS "answeredAt", trace, traced_at AS "tracedAt"
         FROM tasks WHERE query_id = $1 ORDER BY site_id`, [id]);
      return { ...rows[0], tasks: tasks.rows };
    },
    async claimTask(siteId, now, heldUntil) {
      const { rows } = await pool.query(
        `UPDATE tasks t SET claimed_at = $2, available_at = $3
         FROM queries q
         WHERE q.id = t.query_id AND t.id = (
           SELECT id FROM tasks
           WHERE site_id = $1 AND answer IS NULL AND expires_at > $2 AND available_at <= $2
           ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING t.id, t.expires_at AS "expiresAt", q.request`,
        [siteId, now, heldUntil],
      );
      return rows[0];
    },
    async releaseTask(siteId, taskId, now, heldUntil) {
      const { rowCount } = await pool.query(
        `UPDATE tasks SET retries = retries + 1, available_at = $4
         WHERE id = $1 AND site_id = $2 AND answer IS NULL AND expires_at > $3`,
        [taskId, siteId, now, heldUntil],
      );
      return rowCount === 1;
    },
    async saveAnswer(siteId, taskId, answer, now) {
      const { rowCount } = await pool.query(
        `UPDATE tasks SET answer = $3, answered_at = $4
         WHERE id = $1 AND site_id = $2 AND answer IS NULL AND expires_at > $4`,
        [taskId, siteId, answer, now],
      );
      return rowCount === 1;
    },
    async saveTrace(siteId, taskId, trace, now) {
      const { rowCount } = await pool.query(
        `UPDATE tasks SET trace = $3, traced_at = $4
         WHERE id = $1 AND site_id = $2 AND answer IS NOT NULL AND trace IS NULL`,
        [taskId, siteId, trace, now],
      );
      return rowCount === 1;
    },
  };
}
