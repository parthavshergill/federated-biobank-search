import { appendFile } from "node:fs/promises";
import type { RefusalReason, SignedTask, SiteReply, Task, Trace } from "@fbs/contracts";

/** One per attempt, so a retried task has several. A refused task is kept as it arrived. A synthetic site also logs each trace. */
export type AuditEntry = { at: string } & (
  | { task: Task; reply: SiteReply }
  | { refused: RefusalReason; signed: SignedTask }
  | { taskId: string; trace: Trace }
);

/** The hospital's own record of what it was asked, what it released and what it refused. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export const fileAuditLog = (path: string): AuditLog => ({
  append: (entry) => appendFile(path, `${JSON.stringify(entry)}\n`),
});
