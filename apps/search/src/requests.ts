import { randomInt } from "node:crypto";
import { Query, type Clock } from "@fbs/contracts";
import { z } from "zod";
import type { HubClient } from "./hub-client.ts";
import { catalogue, fitting, offer } from "./offer.ts";
import { bill, sameAddOn, type Line } from "./order.ts";

/** What the request card sends. It has no free text or contact details, because the site has no login yet. */
export const NewRequest = z.strictObject({
  /** To change a saved request. A new one gets its own. */
  reference: z.string().regex(/^R-[2-9A-Z]{8}$/).optional(),
  /** One for each search, such as the patients and a comparison group. */
  lines: z.array(z.strictObject({
    queryId: z.uuid(),
    /** As the page has it. The hub gives out results, not the questions behind them. */
    query: Query,
    sites: z.array(z.strictObject({ siteId: z.string().max(60), patients: z.int().positive().max(100_000) })).min(1).max(50),
  })).min(1).max(6),
  addOns: z.array(z.strictObject({ siteId: z.string().max(60).nullable(), id: z.string().max(60) })).max(50),
});
export type NewRequest = z.infer<typeof NewRequest>;

/** A saved request, with prices as they were. Nothing is ordered: a hospital would still have to approve it. */
export interface SpecimenRequest extends NewRequest {
  reference: string;
  createdAt: string;
  /** Of everything with a published price. */
  estimateUsd: number;
  /** What the estimate leaves out. */
  unpriced: string[];
}

export interface RequestStore {
  /** Replaces one with the same reference. */
  save(request: SpecimenRequest): Promise<void>;
  get(reference: string): Promise<SpecimenRequest | undefined>;
}

export function memoryRequests(): RequestStore {
  const saved = new Map<string, SpecimenRequest>();
  return {
    save: async (request) => void saved.set(request.reference, structuredClone(request)),
    get: async (reference) => structuredClone(saved.get(reference)),
  };
}

// No letters or digits that are easily mistaken for each other. Long enough not to be guessed.
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newReference = () => `R-${Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("")}`;

/** Saves a request, or says why it can't. Everything but the choice itself is read from the hub again. */
export async function saveRequest({ hub, clock, requests }: { hub: HubClient; clock: Clock; requests: RequestStore }, input: NewRequest): Promise<SpecimenRequest | string> {
  const [results, addOns, sites, before] = await Promise.all([Promise.all(input.lines.map((l) => hub.result(l.queryId))), hub.addOns(), hub.sites(), input.reference ? requests.get(input.reference) : undefined]);
  if (input.reference && !before) return "That request is no longer there. Please reload the page and save it again.";
  const { terms } = catalogue(addOns, sites), lines: Line[] = [];
  for (const [i, { query, sites: chosen }] of input.lines.entries()) {
    const result = results[i];
    if (!result) return "That search is no longer there. Please search again.";
    if (new Set(chosen.map((s) => s.siteId)).size !== chosen.length) return "A hospital is listed twice.";
    const asked: Line["sites"] = [];
    for (const { siteId, patients } of chosen) {
      const site = result.sites.find((s) => s.siteId === siteId);
      if (site?.status !== "answered" || patients > site.patients) return "A hospital has fewer matching patients than that.";
      asked.push({ siteId, name: site.name, patients, offer: offer(query, terms[siteId]) });
    }
    lines.push({ sites: asked, addOns: fitting(query, addOns) });
  }
  for (const pick of input.addOns) {
    if (!lines.some((l) => l.addOns.some((a) => sameAddOn(a, pick)) && (pick.siteId === null || l.sites.some((s) => s.siteId === pick.siteId)))) return "An add-on is not offered for these specimens.";
  }
  const { usd, unpriced } = bill(lines, input.addOns);
  const request = { ...input, reference: before?.reference ?? newReference(), createdAt: before?.createdAt ?? clock.now().toISOString(), estimateUsd: usd, unpriced };
  await requests.save(request);
  return request;
}
