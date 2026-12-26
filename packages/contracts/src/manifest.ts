import { z } from "zod";
import type { Query } from "./query.ts";

/** Something a site must record before it can answer a question that needs it. */
export const Capability = z.enum(["diagnosis", "specimen-type", "specimen-date", "distant-metastasis-date"]);
export type Capability = z.infer<typeof Capability>;

/** What a site tells the hub about itself. Contains no patient data. */
export const SiteManifest = z.strictObject({
  contractVersion: z.literal(1),
  name: z.string().min(1).max(100),
  capabilities: z.array(Capability),
  dataAsOf: z.iso.date(),
});
export type SiteManifest = z.infer<typeof SiteManifest>;

export function missingCapabilities(query: Query, has: readonly Capability[]): Capability[] {
  const needs: Capability[] = ["diagnosis", "specimen-type"];
  if (query.indexEvent) needs.push("specimen-date", "distant-metastasis-date");
  return needs.filter((n) => !has.includes(n));
}
