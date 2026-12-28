import type { OfferedAddOn } from "@fbs/contracts";
import type { SiteOffer } from "./offer.ts";

/** How many patients to ask for, of whom, for one search. The assistant and the request card share this. */
export interface Want {
  /** null if the researcher gave no number. */
  patients: number | "all" | null;
  /** In order of preference. Any hospital, the cheapest first, if empty. */
  hospitals: string[];
  /** Whether to ask each hospital for as many, instead of filling up from the first. */
  evenly: boolean;
}
/** Where a request starts when nobody has said a number. */
export const USUAL = 100;

/** A hospital that counted patients for a search, and what it asks for their specimens. */
export interface Supply { siteId: string; patients: number; offer?: SiteOffer | undefined }

const price = ({ offer }: Supply) => (offer && offer.unpriced.length === 0 ? offer.perPatientUsd : Infinity);

/** Divides the patients asked for over the hospitals, never more than one has. */
export function allocate(supply: Supply[], { patients, hospitals, evenly }: Want): Record<string, number> {
  const pool = hospitals.length > 0 ? hospitals.flatMap((id) => supply.find((s) => s.siteId === id) ?? []) : supply.toSorted((a, b) => price(a) - price(b) || 0);
  let left = patients === "all" ? Infinity : patients ?? USUAL;
  const given = new Map(supply.map((s) => [s.siteId, 0]));
  // The smallest first, so that the others can make up for what it lacks.
  const turns = evenly ? pool.toSorted((a, b) => a.patients - b.patients) : pool;
  for (const [i, { siteId, patients: has }] of turns.entries()) {
    const some = Math.min(has, evenly ? Math.ceil(left / (turns.length - i)) : left);
    given.set(siteId, some);
    left -= some;
  }
  return Object.fromEntries(given);
}

/** One search in a request, with the patients asked of each hospital. */
export interface Line {
  sites: { siteId: string; name: string; patients: number; offer?: SiteOffer | undefined }[];
  /** The add-ons that fit its specimens, and how many times one applies to each patient. */
  addOns: (OfferedAddOn & { perPatient: number | null })[];
}
/** A row of the bill. */
export interface Charge {
  name: string;
  /** How the amount comes about. */
  math?: string;
  usd: number;
  /** What the amount leaves out, because nobody publishes a price for it. */
  unpriced: string[];
}
export interface Bill { lines: Charge[][]; addOns: Charge[]; usd: number; unpriced: string[] }

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "patient" : "patients"}`;
export const sameAddOn = (a: { siteId: string | null; id: string }, b: { siteId: string | null; id: string }) => a.siteId === b.siteId && a.id === b.id;

/** What a request costs, as far as prices are published. */
export function bill(lines: Line[], picked: { siteId: string | null; id: string }[]): Bill {
  const charges = lines.map(({ sites }) => sites.filter((s) => s.patients > 0).map(({ name, patients, offer }): Charge => {
    if (!offer) return { name, math: people(patients), usd: 0, unpriced: ["Specimens"] };
    return { name, math: `${people(patients)} × ${usd(offer.perPatientUsd)}`, usd: patients * offer.perPatientUsd, unpriced: offer.unpriced };
  }));
  const addOns = picked.flatMap((pick): Charge[] => {
    const fits = lines.flatMap(({ sites, addOns: offered }) => {
      const addOn = offered.find((a) => sameAddOn(a, pick)), patients = sites.filter((s) => pick.siteId === null || s.siteId === pick.siteId).reduce((sum, s) => sum + s.patients, 0);
      return addOn && patients > 0 ? [{ addOn, patients }] : [];
    });
    const { addOn } = fits[0] ?? {};
    if (!addOn) return [];
    if (addOn.per === "order") return [{ name: addOn.name, usd: addOn.priceUsd, unpriced: [] }];
    if (fits.some((f) => f.addOn.perPatient === null)) return [{ name: addOn.name, usd: 0, unpriced: [addOn.name] }];
    const times = fits.reduce((sum, f) => sum + f.patients * f.addOn.perPatient!, 0);
    return [{ name: addOn.name, math: `${times.toLocaleString("en-US")} × ${usd(addOn.priceUsd)}`, usd: times * addOn.priceUsd, unpriced: [] }];
  });
  const all = [...charges.flat(), ...addOns];
  return { lines: charges, addOns, usd: all.reduce((sum, c) => sum + c.usd, 0), unpriced: [...new Set(all.flatMap((c) => c.unpriced))] };
}

/** An amount in words, with what it leaves out. */
export function costText({ usd: known, unpriced }: Pick<Bill, "usd" | "unpriced">): string {
  const rest = unpriced.map((name) => name.toLowerCase()).join(" and ");
  return known === 0 && rest ? `no listed price for ${rest}` : `${usd(known)}${rest ? ` without ${rest}, which has no listed price` : ""}`;
}
