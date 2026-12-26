import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Capability } from "@fbs/contracts";
import { z } from "zod";

/** site.json: the per-hospital settings that sit beside mapping.sql in a site pack. */
const SitePack = z.strictObject({
  siteId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.string().min(1),
  capabilities: z.array(Capability),
  /**
   * True only if every patient in the store is made up. The site then sends the hub
   * a trace of how it worked on each question, which a real hospital must never do.
   */
  synthetic: z.boolean().default(false),
  release: z.strictObject({
    /** Counts from 1 up to one below this are reported as "too few". */
    minCount: z.int().min(1),
  }),
});
export type SitePack = z.infer<typeof SitePack>;

export async function loadPack(dir: string): Promise<SitePack> {
  return SitePack.parse(JSON.parse(await readFile(join(dir, "site.json"), "utf8")));
}
