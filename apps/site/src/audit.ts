import { appendFile } from "node:fs/promises";
import type { SiteReply, Task } from "@fbs/contracts";

export interface AuditEntry {
  at: string;
  task: Task;
  reply: SiteReply;
}

/** The hospital's own record of what it was asked and what it released. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export const fileAuditLog = (path: string): AuditLog => ({
  append: (entry) => appendFile(path, `${JSON.stringify(entry)}\n`),
});
