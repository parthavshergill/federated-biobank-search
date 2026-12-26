import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import type { DataStore } from "../store.ts";

/** For AWS, on-prem and the local compose stack. Creates its tables if they are missing. */
export async function postgresStore(pool: Pool): Promise<DataStore> {
  await pool.query(await readFile(join(import.meta.dirname, "postgres.sql"), "utf8"));
  return {
    async saveManifest(siteId, manifest) {
      await pool.query(
        "INSERT INTO sites (id, manifest) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET manifest = EXCLUDED.manifest",
        [siteId, manifest],
      );
    },
    async listSites() {
      return (await pool.query(`SELECT id AS "siteId", manifest FROM sites ORDER BY id`)).rows;
    },
    async saveQuery({ id, request, createdAt, expiresAt, tasks }) {
      // One statement, so it is saved whole or not at all.
      await pool.query(
        `WITH q AS (INSERT INTO queries (id, request, created_at, expires_at) VALUES ($1, $2, $3, $4))
         INSERT INTO tasks (id, query_id, site_id, expires_at, available_at, retries, answer, answered_at)
         SELECT (t->>'id')::uuid, $1, t->>'siteId', $4, $3, (t->>'retries')::int, nullif(t->'answer', 'null'),
                CASE WHEN t->'answer' <> 'null' THEN $3::timestamptz END
         FROM jsonb_array_elements($5::jsonb) t`,
        [id, request, createdAt, expiresAt, JSON.stringify(tasks)],
      );
    },
    async getQuery(id) {
      const { rows } = await pool.query(
        `SELECT id, request, created_at AS "createdAt", expires_at AS "expiresAt",
           (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'siteId', site_id, 'answer', answer, 'retries', retries) ORDER BY site_id), '[]')
            FROM tasks t WHERE query_id = q.id) AS tasks
         FROM queries q WHERE id = $1`,
        [id],
      );
      return rows[0];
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
  };
}
