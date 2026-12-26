import { z } from "zod";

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
});
export type Trace = z.infer<typeof Trace>;
export type TraceStep = Trace["steps"][number];
