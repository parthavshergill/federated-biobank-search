import { appendFile } from "node:fs/promises";
import type { SiteAnswer, Task } from "@fbs/contracts";

export interface AuditEntry {
  at: string;
  task: Task;
  answer: SiteAnswer;
}

/** The hospital's own record of what it was asked and what it released. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export const fileAuditLog = (path: string): AuditLog => ({
  append: (entry) => appendFile(path, `${JSON.stringify(entry)}\n`),
});
