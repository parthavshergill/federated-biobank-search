import { appendFile } from "node:fs/promises";
import type { RefusalReason, SignedTask, SiteReply, Task } from "@fbs/contracts";

/** One per attempt, so a retried task has several. A refused task is kept as it arrived. */
export type AuditEntry = { at: string } & (
  | { task: Task; reply: SiteReply }
  | { refused: RefusalReason; signed: SignedTask }
);

/** The hospital's own record of what it was asked, what it released and what it refused. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export const fileAuditLog = (path: string): AuditLog => ({
  append: (entry) => appendFile(path, `${JSON.stringify(entry)}\n`),
});
