import type { Breakdown, SiteAnswer } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";
import { geometricNoise, rarelyShowsTen, type Noise } from "./privacy.ts";
import type { RawCounts } from "./runner.ts";

/** What the releases of an answer depend on. */
export interface Shape {
  /** A name for each specimen group, so that its noise stays the same wherever it stands in the question. */
  groups: string[];
  /** Every group asks for specimens in stock, so matching specimens and available ones are one count. */
  allInStock: boolean;
}

/**
 * Patients, specimens and available specimens are three releases, each at the site's epsilon.
 * With several specimen groups, the available specimens in each are one more: a single release for all groups,
 * because a patient's share of the cap is split between the groups. With one group it would repeat the third.
 */
export const releases = ({ groups, allInStock }: Shape) => (allInStock ? 2 : 3) + (groups.length > 1 ? 1 : 0);

/**
 * The most groups of a breakdown one patient can be in. The noise on every group
 * grows with it, so that the whole breakdown is a single release at the site's epsilon.
 */
export const GROUPS_PER_PATIENT: Record<Breakdown, number> = { "specimen-type": 3, "collection-year": 3, "donor-age": 3, sex: 1 };

/** One patient's share of the cap in each specimen group, so that all groups together stay within it. */
export const perGroup = (maxPerPatient: number, groups: number) => Math.max(1, Math.floor(maxPerPatient / groups));

const round = (n: number) => Math.round(n / 10) * 10;

/**
 * The release gate: the only way counts leave the site. The noise is what gives
 * the guarantee. Everything after it looks only at the noisy numbers, never the
 * exact ones, so it can't weaken that guarantee. This is also why a true zero
 * reads as "too few": saying "exactly none" would be an exact answer.
 */
export function release(raw: RawCounts, rules: SitePack["release"], noise: Noise, question: string, { groups, allInStock }: Shape, dataAsOf: string): SiteAnswer {
  const noisy = (field: Exclude<keyof RawCounts, "byGroup">, sensitivity: number) =>
    raw[field] + geometricNoise(noise, `${question} ${field}`, rules.epsilon, sensitivity);
  const patients = noisy("patients", 1);
  if (patients < rules.minCount) return { status: "too-few", dataAsOf };
  // Noise can push these past what is possible, such as fewer specimens than patients.
  const specimens = Math.max(noisy(allInStock ? "availableSpecimens" : "specimens", rules.maxSpecimensPerPatient), patients);
  const available = allInStock ? specimens : Math.min(noisy("availableSpecimens", rules.maxSpecimensPerPatient), specimens);
  const shown = (n: number) => (n < rules.minCount ? null : round(n));
  // Someone counted has at least one specimen in stock in every group, if every group asks for that.
  const least = allInStock ? patients : 0;
  const sensitivity = perGroup(rules.maxSpecimensPerPatient, groups.length) * groups.length;
  return {
    status: "answered",
    patients: round(patients),
    specimens: round(specimens),
    availableSpecimens: shown(available),
    availableByGroup: groups.length === 1 ? [shown(available)]
      : groups.map((group, i) => shown(Math.min(Math.max(raw.byGroup[i]! + geometricNoise(noise, `${question} available ${group}`, rules.epsilon, sensitivity), least), available))),
    dataAsOf,
  };
}

/**
 * The same gate for a breakdown. Every group in the fixed list comes back, with
 * noise even on empty ones, so a missing group can't give anything away.
 */
export function releaseBreakdown(raw: Map<string, number>, groups: string[], by: Breakdown, rules: SitePack["release"], noise: Noise, question: string) {
  const perPatient = GROUPS_PER_PATIENT[by];
  // Stronger noise makes small groups look bigger more often, so they have to clear a higher bar.
  let least = rules.minCount;
  while (!rarelyShowsTen(rules.epsilon / perPatient, least)) least++;
  least = Math.ceil(least / 10) * 10;
  return groups.map((value) => {
    const patients = (raw.get(value) ?? 0) + geometricNoise(noise, `${question} ${value}`, rules.epsilon, perPatient);
    return { value, patients: patients < least ? null : round(patients) };
  });
}
