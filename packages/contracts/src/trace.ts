import { z } from "zod";
import { SiteReply } from "./answer.ts";
import { Task } from "./task.ts";

/**
 * How a site worked on one question, step by step, for the dev console.
 *
 * How long a step takes gives away how many patients it matched, even when the
 * release gate hides that count. So only a site whose data is all synthetic sends
 * one. The site decides that for itself; the hub has no way to ask.
 */
export const Trace = z.strictObject({
  steps: z.array(z.strictObject({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    kind: z.enum(["sql", "code"]),
    /** What ran. Built from the question alone, so it holds nothing from the site's data. */
    text: z.string().max(40_000),
    /** Milliseconds since the site received the task. */
    start: z.number().nonnegative(),
    ms: z.number().nonnegative(),
  })).min(1).max(20),
  /**
   * What the site says it wrote to its own audit log for this question. Only its copy:
   * the hub can't read the log. Missing from traces saved before sites sent it.
   */
  audit: z.strictObject({ at: z.iso.datetime(), task: Task, reply: SiteReply }).optional(),
});
export type Trace = z.infer<typeof Trace>;
export type TraceStep = Trace["steps"][number];
