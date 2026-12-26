import type { SiteManifest } from "@fbs/contracts";
import type { DataStore, StoredQuery } from "../store.ts";

/** Keeps everything in this process. For tests, and for trying the hub without a database. */
export function memoryStore(): DataStore {
  const manifests = new Map<string, SiteManifest>();
  const queries = new Map<string, StoredQuery>();
  const heldUntil = new Map<string, Date>();

  const openTasks = (siteId: string, now: Date) =>
    [...queries.values()]
      .filter((q) => q.expiresAt > now)
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())
      .flatMap((query) => query.tasks.filter((t) => t.siteId === siteId && !t.answer).map((task) => ({ query, task })));

  // Copies go in and out, as they would with a real database.
  return {
    async saveManifest(siteId, manifest) {
      manifests.set(siteId, structuredClone(manifest));
    },
    async listSites() {
      return [...manifests].sort(([a], [b]) => (a < b ? -1 : 1)).map(([siteId, manifest]) => structuredClone({ siteId, manifest }));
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
      return true;
    },
  };
}
