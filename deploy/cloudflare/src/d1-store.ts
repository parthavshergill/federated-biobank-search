import type { DataStore } from "@fbs/hub/store";

type Row = Record<string, string>;
const json = JSON.stringify;
const date = (text: string | null | undefined) => (text ? new Date(text) : null);
const iso = (at: Date | null) => at && at.toISOString();

/** The hub's store on Cloudflare D1. Tables come from ../migrations. */
export function d1Store(db: D1Database): DataStore {
  return {
    async saveManifest(siteId, manifest, now) {
      await db.prepare(
        `INSERT INTO sites (id, manifest, last_seen_at) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET manifest = excluded.manifest, last_seen_at = excluded.last_seen_at`,
      ).bind(siteId, json(manifest), now.toISOString()).run();
    },
    async seeSite(siteId, now) {
      await db.prepare("UPDATE sites SET last_seen_at = ?2 WHERE id = ?1").bind(siteId, now.toISOString()).run();
    },
    async listSites() {
      const { results } = await db.prepare("SELECT id, manifest, last_seen_at FROM sites ORDER BY id").all<Row>();
      return results.map((r) => ({ siteId: r.id!, manifest: JSON.parse(r.manifest!), lastSeenAt: new Date(r.last_seen_at!) }));
    },
    async saveStock(siteId, stock) {
      if (!stock) await db.prepare("DELETE FROM site_stock WHERE site_id = ?").bind(siteId).run();
      else await db.prepare("INSERT INTO site_stock (site_id, stock) VALUES (?, ?) ON CONFLICT (site_id) DO UPDATE SET stock = excluded.stock").bind(siteId, json(stock)).run();
    },
    async listStock() {
      const { results } = await db.prepare("SELECT site_id, stock FROM site_stock ORDER BY site_id").all<Row>();
      return results.map((r) => ({ siteId: r.site_id!, stock: JSON.parse(r.stock!) }));
    },
    async saveQuery({ id, request, createdAt, expiresAt, tasks }) {
      const [created, expires] = [createdAt.toISOString(), expiresAt.toISOString()];
      const addTask = db.prepare(
        `INSERT INTO tasks (id, query_id, site_id, expires_at, available_at, retries, claimed_at, answer, answered_at, trace, traced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      // A batch is one transaction.
      await db.batch([
        db.prepare("INSERT INTO queries (id, request, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(id, json(request), created, expires),
        ...tasks.map((t) => addTask.bind(t.id, id, t.siteId, expires, created, t.retries,
          iso(t.claimedAt), t.answer && json(t.answer), iso(t.answeredAt), t.trace && json(t.trace), iso(t.tracedAt))),
      ]);
    },
    async getQuery(id) {
      const [queries, tasks] = await db.batch<Row>([
        db.prepare("SELECT request, created_at, expires_at FROM queries WHERE id = ?").bind(id),
        db.prepare("SELECT id, site_id, answer, retries, claimed_at, answered_at, trace, traced_at FROM tasks WHERE query_id = ? ORDER BY site_id").bind(id),
      ]);
      const query = queries!.results[0];
      return query && {
        id,
        request: JSON.parse(query.request!),
        createdAt: new Date(query.created_at!),
        expiresAt: new Date(query.expires_at!),
        tasks: tasks!.results.map((t) => ({
          id: t.id!, siteId: t.site_id!, answer: t.answer ? JSON.parse(t.answer) : null, retries: Number(t.retries),
          claimedAt: date(t.claimed_at), answeredAt: date(t.answered_at), trace: t.trace ? JSON.parse(t.trace) : null, tracedAt: date(t.traced_at),
        })),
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
    async saveTrace(siteId, taskId, trace, now) {
      const { meta } = await db.prepare(
        "UPDATE tasks SET trace = ?3, traced_at = ?4 WHERE id = ?1 AND site_id = ?2 AND answer IS NOT NULL AND trace IS NULL",
      ).bind(taskId, siteId, json(trace), now.toISOString()).run();
      return meta.changes === 1;
    },
  };
}
