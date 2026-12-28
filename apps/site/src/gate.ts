import type { Breakdown, SiteAnswer } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";
import { geometricNoise, rarelyShowsTen, type Noise } from "./privacy.ts";

/**
 * The most groups of a breakdown one patient can be in. The noise on every group
 * grows with it, so that the whole breakdown is a single release at the site's epsilon.
 */
export const GROUPS_PER_PATIENT: Record<Breakdown, number> = { "specimen-type": 3, "collection-year": 3, "donor-age": 3, sex: 1 };

const round = (n: number) => Math.round(n / 10) * 10;

/**
 * The release gate: the only way counts leave the site. The noise is what gives
 * the guarantee. Everything after it looks only at the noisy numbers, never the
 * exact ones, so it can't weaken that guarantee. This is also why a true zero
 * reads as "too few": saying "exactly none" would be an exact answer.
 */
export function release(exact: number, perPatient: number | null, rules: SitePack["release"], noise: Noise, question: string, dataAsOf: string): SiteAnswer {
  const patients = exact + geometricNoise(noise, `${question} patients`, rules.epsilon, 1);
  if (patients < rules.minCount) return { status: "too-few", dataAsOf };
  // Specimens follow from the patients, so they are no second look at the data and need no noise of their own.
  return { status: "answered", patients: round(patients), specimens: perPatient && round(patients) * perPatient, dataAsOf };
}

/**
 * The same gate for all the specimens of the patients in an answer, at most `most` for each of them. It rests on that answer, which is noisy already,
 * so a small group stays as hidden as it was. The noise is as strong as the most one patient can add.
 */
export function releaseSpecimens(exact: number, most: number | null, patients: SiteAnswer, rules: SitePack["release"], noise: Noise, question: string): number | null {
  if (patients.status !== "answered" || most === null) return null;
  if (most === 1) return patients.patients; // the same count
  const noisy = exact + geometricNoise(noise, question, rules.epsilon, most);
  if (noisy < (3 * most) / rules.epsilon) return null; // as large as the noise can be 19 times in 20
  const step = most > 15 ? 100 : 10; // finer would only show noise
  return Math.max(patients.patients, Math.round(noisy / step) * step);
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
