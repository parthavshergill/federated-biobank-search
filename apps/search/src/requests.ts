import { randomInt } from "node:crypto";
import { Query, type Clock } from "@fbs/contracts";
import { z } from "zod";
import type { HubClient } from "./hub-client.ts";
import { catalogue, fitting, offer } from "./offer.ts";

/** What the request card sends. It has no free text or contact details, because the site has no login yet. */
export const NewRequest = z.strictObject({
  queryId: z.uuid(),
  /** As the page has it. The hub gives out results, not the questions behind them. */
  query: Query,
  sites: z.array(z.strictObject({ siteId: z.string().max(60), patients: z.int().positive().max(100_000) })).min(1).max(50),
  addOns: z.array(z.strictObject({ siteId: z.string().max(60).nullable(), id: z.string().max(60) })).max(50),
});
export type NewRequest = z.infer<typeof NewRequest>;

/** A saved request, with prices as they were. Nothing is ordered: a hospital would still have to approve it. */
export interface SpecimenRequest extends NewRequest {
  reference: string;
  createdAt: string;
  /** null if a hospital publishes no price for what was asked, or the number of specimens isn't known. */
  estimateUsd: number | null;
}

export interface RequestStore {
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
  const [result, addOns, sites] = await Promise.all([hub.result(input.queryId), hub.addOns(), hub.sites()]);
  if (!result) return "That search is no longer there. Please search again.";
  const { query } = input;
  const { terms } = catalogue(addOns, sites);
  const chosen = new Map(input.sites.map((s) => [s.siteId, s.patients]));
  if (chosen.size !== input.sites.length) return "A hospital is listed twice.";
  let estimate: number | null = 0;
  for (const [siteId, patients] of chosen) {
    const site = result.sites.find((s) => s.siteId === siteId);
    if (site?.status !== "answered" || patients > site.patients) return "A hospital has fewer matching patients than that.";
    const price = offer(query, terms[siteId]);
    estimate = price && price.perPatientUsd !== null && estimate !== null ? estimate + price.perPatientUsd * patients : null;
  }
  const all = [...chosen.values()].reduce((sum, n) => sum + n, 0);
  const offered = fitting(query, addOns);
  for (const { siteId, id } of input.addOns) {
    const addOn = offered.find((a) => a.id === id && a.siteId === siteId);
    if (!addOn || (siteId && !chosen.has(siteId))) return "An add-on is not offered for these specimens.";
    const times = addOn.per === "order" ? 1 : addOn.perPatient && addOn.perPatient * (siteId ? chosen.get(siteId)! : all);
    estimate = estimate === null || times === null ? null : estimate + addOn.priceUsd * times;
  }
  const request = { ...input, reference: newReference(), createdAt: clock.now().toISOString(), estimateUsd: estimate };
  await requests.save(request);
  return request;
}
