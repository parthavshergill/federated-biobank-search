import type { RequestStore, SpecimenRequest } from "@fbs/search/requests";

/** Saved specimen requests on Cloudflare D1. The table comes from ../migrations. */
export function d1Requests(db: D1Database): RequestStore {
  return {
    async save(request) {
      await db.prepare("INSERT INTO specimen_requests (reference, created_at, body) VALUES (?, ?, ?) ON CONFLICT (reference) DO UPDATE SET body = excluded.body")
        .bind(request.reference, request.createdAt, JSON.stringify(request)).run();
    },
    async get(reference) {
      const row = await db.prepare("SELECT body FROM specimen_requests WHERE reference = ?").bind(reference).first<{ body: string }>();
      return row ? (JSON.parse(row.body) as SpecimenRequest) : undefined;
    },
  };
}
