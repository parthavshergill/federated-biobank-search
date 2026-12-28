import type { Fitting, SiteOffer } from "./offer.ts";

/** How many patients to ask for, of whom, for one search. The assistant and the request card share this. */
export interface Want {
  /** null if the researcher gave no number. */
  patients: number | "all" | null;
  /** In order of preference. Any hospital, the cheapest first, if empty. */
  hospitals: string[];
  /** Whether to ask each hospital for as many, instead of filling up from the first. */
  evenly: boolean;
  /** Set by hand for each hospital, which leaves nothing to divide. */
  sites?: Record<string, number>;
}
/** Where a request starts when nobody has said a number. */
export const USUAL = 100;

/** A hospital that counted patients for a search, and what it asks for their specimens. */
export interface Supply { siteId: string; patients: number; offer?: SiteOffer | undefined }

const price = ({ offer }: Supply) => (offer && offer.unpriced.length === 0 ? offer.perPatientUsd : Infinity);

/** Divides the patients asked for over the hospitals, never more than one has. */
export function allocate(supply: Supply[], { patients, hospitals, evenly, sites }: Want): Record<string, number> {
  if (sites) return Object.fromEntries(supply.map((s) => [s.siteId, Math.min(s.patients, sites[s.siteId] ?? 0)]));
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
  /** The add-ons that fit its specimens. */
  addOns: Fitting[];
}
/** An add-on in a request. One charged per specimen is chosen for each kind of specimen by itself, by the name of that kind. */
export interface AddOnPick { siteId: string | null; id: string; specimen: string | null }
/** A row of the bill. */
export interface Charge {
  name: string;
  /** How the amount comes about. */
  math?: string;
  usd: number;
  /** What the amount leaves out, because nobody publishes a price for it. */
  unpriced: string[];
}
/** Of everything with a published price, and what that leaves out. */
export interface Cost { usd: number; unpriced: string[] }
export interface Bill extends Cost { lines: Charge[][]; /** For each line. */ patients: number[]; addOns: Charge[] }

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "patient" : "patients"}`;

type Named = { siteId: string | null; id: string };
export const sameAddOn = (a: Named, b: Named) => a.siteId === b.siteId && a.id === b.id;

/** An add-on for one kind of specimen, or for whatever it is charged by. */
export interface Choice { pick: AddOnPick; addOn: Fitting; /** The type codes and tissue statuses of the specimens it is for. */ is: string[]; /** Whether it comes for other kinds of specimens too. */ several: boolean }
/** Every add-on choice that some line has, once. */
export function choices(lines: Line[]): Choice[] {
  const all = lines.flatMap((l) => l.addOns.filter((a) => a.siteId === null || l.sites.some((s) => s.siteId === a.siteId)));
  return all.filter((a, i) => all.findIndex((b) => sameAddOn(a, b)) === i).flatMap((addOn): Choice[] => {
    const { siteId, id } = addOn, kinds = new Map(all.filter((a) => sameAddOn(a, addOn)).flatMap((a) => a.specimens.map((s) => [s.name, s.is] as const)));
    if (addOn.per !== "specimen") return [{ pick: { siteId, id, specimen: null }, addOn, is: [], several: false }];
    return [...kinds].map(([specimen, is]) => ({ pick: { siteId, id, specimen }, addOn, is, several: kinds.size > 1 }));
  });
}
/** How many patients a choice is for. */
const chosenFor = ({ sites, addOns }: Line, pick: AddOnPick) => {
  const addOn = addOns.find((a) => sameAddOn(a, pick)), specimen = addOn?.specimens.find((s) => s.name === pick.specimen);
  if (!addOn || (addOn.per === "specimen" && !specimen)) return [];
  const patients = sites.filter((s) => pick.siteId === null || s.siteId === pick.siteId).reduce((sum, s) => sum + s.patients, 0);
  return patients > 0 ? [{ patients, times: specimen ? specimen.perPatient : 1 }] : [];
};
export const applies = (lines: Line[], pick: AddOnPick) => lines.some((l) => chosenFor(l, pick).length > 0);

/** What a request costs, as far as prices are published. */
export function bill(lines: Line[], picked: AddOnPick[]): Bill {
  const charges = lines.map(({ sites }) => sites.filter((s) => s.patients > 0).map(({ name, patients, offer }): Charge => {
    if (!offer) return { name, math: people(patients), usd: 0, unpriced: ["Specimens"] };
    return { name, math: `${people(patients)} × ${usd(offer.perPatientUsd)}`, usd: patients * offer.perPatientUsd, unpriced: offer.unpriced };
  }));
  const offered = choices(lines);
  const addOns = picked.flatMap((pick): Charge[] => {
    const fits = lines.flatMap((l) => chosenFor(l, pick)), choice = offered.find((o) => sameAddOn(o.pick, pick) && o.pick.specimen === pick.specimen);
    if (!choice || fits.length === 0) return [];
    const { addOn, several } = choice, name = several ? `${addOn.name}, ${pick.specimen!.toLowerCase()}` : addOn.name;
    if (addOn.per === "order") return [{ name, usd: addOn.priceUsd, unpriced: [] }];
    if (fits.some((f) => f.times === null)) return [{ name, usd: 0, unpriced: [name] }];
    const times = fits.reduce((sum, f) => sum + f.patients * f.times!, 0);
    return [{ name, math: `${times.toLocaleString("en-US")} × ${usd(addOn.priceUsd)}`, usd: times * addOn.priceUsd, unpriced: [] }];
  });
  return { lines: charges, patients: lines.map((l) => l.sites.reduce((sum, s) => sum + s.patients, 0)), addOns, ...sum([...charges.flat(), ...addOns]) };
}
/** What some rows of a bill come to. */
export const sum = (charges: Charge[]): Cost => ({ usd: charges.reduce((all, c) => all + c.usd, 0), unpriced: [...new Set(charges.flatMap((c) => c.unpriced))] });

/** The largest number that some amount still pays for, up to `most`. Costs may only grow with it. */
export function affordable(budget: number, most: number, cost: (n: number) => number): number {
  let [low, high] = [0, most];
  while (low < high) {
    const n = Math.ceil((low + high) / 2);
    if (cost(n) <= budget) low = n; else high = n - 1;
  }
  return low;
}

/** What an amount leaves out, in words. */
export const missing = ({ unpriced }: Cost) => unpriced.map((name) => name.toLowerCase()).join(" and ");
/** An amount in words that fit into a sentence, with what it leaves out. */
export function costText(cost: Cost): string {
  const rest = missing(cost);
  return cost.usd === 0 && rest ? "a price on request" : `${usd(cost.usd)}${rest ? ` without ${rest}, which has no listed price` : ""}`;
}
