import type { Stock } from "@fbs/contracts";
import type { ConnectedSite, DataStore, StoredQuery } from "../store.ts";

/** Keeps everything in this process. For tests, and for trying the hub without a database. */
export function memoryStore(): DataStore {
  const sites = new Map<string, ConnectedSite>();
  const stock = new Map<string, Stock>();
  const queries = new Map<string, StoredQuery>();
  const heldUntil = new Map<string, Date>();

  const openTasks = (siteId: string, now: Date) =>
    [...queries.values()]
      .filter((q) => q.expiresAt > now)
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())
      .flatMap((query) => query.tasks.filter((t) => t.siteId === siteId && !t.answer).map((task) => ({ query, task })));

  // Copies go in and out, as they would with a real database.
  return {
    async saveManifest(siteId, manifest, now) {
      sites.set(siteId, structuredClone({ siteId, manifest, lastSeenAt: now }));
    },
    async seeSite(siteId, now) {
      const site = sites.get(siteId);
      if (site) site.lastSeenAt = now;
    },
    async listSites() {
      return structuredClone([...sites.values()].sort((a, b) => (a.siteId < b.siteId ? -1 : 1)));
    },
    async saveStock(siteId, latest) {
      if (latest) stock.set(siteId, structuredClone(latest));
      else stock.delete(siteId);
    },
    async listStock() {
      return structuredClone([...stock].map(([siteId, stock]) => ({ siteId, stock })).sort((a, b) => (a.siteId < b.siteId ? -1 : 1)));
    },
    async saveQuery(query) {
      queries.set(query.id, structuredClone(query));
    },
    async getQuery(id) {
      const query = structuredClone(queries.get(id));
      query?.tasks.sort((a, b) => (a.siteId < b.siteId ? -1 : 1));
      return query;
    },
    async claimTask(siteId, now, until) {
      const open = openTasks(siteId, now).find(({ task }) => (heldUntil.get(task.id) ?? now) <= now);
      if (!open) return undefined;
      heldUntil.set(open.task.id, until);
      open.task.claimedAt = now;
      return structuredClone({ id: open.task.id, expiresAt: open.query.expiresAt, request: open.query.request });
    },
    async releaseTask(siteId, taskId, now, until) {
      const open = openTasks(siteId, now).find(({ task }) => task.id === taskId);
      if (!open) return false;
      open.task.retries++;
      heldUntil.set(taskId, until);
      return true;
    },
    async saveAnswer(siteId, taskId, answer, now) {
      const open = openTasks(siteId, now).find(({ task }) => task.id === taskId);
      if (!open) return false;
      open.task.answer = structuredClone(answer);
      open.task.answeredAt = now;
      return true;
    },
    async saveTrace(siteId, taskId, trace, now) {
      const task = [...queries.values()].flatMap((q) => q.tasks).find((t) => t.id === taskId && t.siteId === siteId);
      if (!task?.answer || task.trace) return false;
      task.trace = structuredClone(trace);
      task.tracedAt = now;
      return true;
    },
  };
}
