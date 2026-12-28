import { appendFile } from "node:fs/promises";
import type { BuildSummary } from "./build.ts";
import type { RefusalReason, SignedTask, SiteReply, Stock, Task, Trace } from "@fbs/contracts";

/** One per attempt, so a retried task has several. A refused task is kept as it arrived. A synthetic site also logs each trace. */
export type AuditEntry = { at: string } & (
  | { task: Task; reply: SiteReply }
  | { refused: RefusalReason; signed: SignedTask }
  | { taskId: string; trace: Pick<Trace, "steps">; /** The trace carried a copy of this question's entry. */ auditCopySent: true }
  | { loaded: BuildSummary }
  | { /** null when it took back what was published. */ stock: Stock | null }
);

/** The hospital's own record of what it was asked, what it released, what it refused, what it published and what data was loaded. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export const fileAuditLog = (path: string): AuditLog => ({
  append: (entry) => appendFile(path, `${JSON.stringify(entry)}\n`),
});

/** For a site whose own disk doesn't last. Throws unless the entry was stored, so nothing is released unrecorded. */
export const httpAuditLog = (url: string, fetch: (url: string, init: RequestInit) => Response | Promise<Response>): AuditLog => ({
  async append(entry) {
    const res = await fetch(url, { method: "POST", body: JSON.stringify(entry), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`audit log answered ${res.status}`);
  },
});
