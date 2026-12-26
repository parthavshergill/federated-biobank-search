import type { DataStore } from "@fbs/hub/store";

type Row = Record<string, string>;
const json = JSON.stringify;

/** The hub's store on Cloudflare D1. Tables come from ../migrations. */
export function d1Store(db: D1Database): DataStore {
  return {
    async saveManifest(siteId, manifest) {
      await db.prepare("INSERT INTO sites (id, manifest) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET manifest = excluded.manifest")
        .bind(siteId, json(manifest)).run();
    },
    async listSites() {
      const { results } = await db.prepare("SELECT id, manifest FROM sites ORDER BY id").all<Row>();
      return results.map((r) => ({ siteId: r.id!, manifest: JSON.parse(r.manifest!) }));
    },
    async saveQuery({ id, request, createdAt, expiresAt, tasks }) {
      const [created, expires] = [createdAt.toISOString(), expiresAt.toISOString()];
      const addTask = db.prepare("INSERT INTO tasks (id, query_id, site_id, expires_at, available_at, retries, answer, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      // A batch is one transaction.
      await db.batch([
        db.prepare("INSERT INTO queries (id, request, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(id, json(request), created, expires),
        ...tasks.map((t) => addTask.bind(t.id, id, t.siteId, expires, created, t.retries, t.answer && json(t.answer), t.answer && created)),
      ]);
    },
    async getQuery(id) {
      const [queries, tasks] = await db.batch<Row>([
        db.prepare("SELECT request, created_at, expires_at FROM queries WHERE id = ?").bind(id),
        db.prepare("SELECT id, site_id, answer, retries FROM tasks WHERE query_id = ? ORDER BY site_id").bind(id),
      ]);
      const query = queries!.results[0];
      return query && {
        id,
        request: JSON.parse(query.request!),
        createdAt: new Date(query.created_at!),
        expiresAt: new Date(query.expires_at!),
        tasks: tasks!.results.map((t) => ({ id: t.id!, siteId: t.site_id!, answer: t.answer ? JSON.parse(t.answer) : null, retries: Number(t.retries) })),
      };
    },
    async claimTask(siteId, now, heldUntil) {
      // D1 runs one statement at a time, so two hubs can't claim the same task.
      const row = await db.prepare(
        `UPDATE tasks SET claimed_at = ?2, available_at = ?3
         WHERE id = (
           SELECT id FROM tasks
           WHERE site_id = ?1 AND answer IS NULL AND expires_at > ?2 AND available_at <= ?2
           ORDER BY expires_at LIMIT 1)
         RETURNING id, expires_at, (SELECT request FROM queries WHERE id = query_id) AS request`,
      ).bind(siteId, now.toISOString(), heldUntil.toISOString()).first<Row>();
      return row ? { id: row.id!, expiresAt: new Date(row.expires_at!), request: JSON.parse(row.request!) } : undefined;
    },
    async releaseTask(siteId, taskId, now, heldUntil) {
      const { meta } = await db.prepare(
        "UPDATE tasks SET retries = retries + 1, available_at = ?4 WHERE id = ?1 AND site_id = ?2 AND answer IS NULL AND expires_at > ?3",
      ).bind(taskId, siteId, now.toISOString(), heldUntil.toISOString()).run();
      return meta.changes === 1;
    },
    async saveAnswer(siteId, taskId, answer, now) {
      const { meta } = await db.prepare(
        "UPDATE tasks SET answer = ?3, answered_at = ?4 WHERE id = ?1 AND site_id = ?2 AND answer IS NULL AND expires_at > ?4",
      ).bind(taskId, siteId, json(answer), now.toISOString()).run();
      return meta.changes === 1;
    },
  };
}
