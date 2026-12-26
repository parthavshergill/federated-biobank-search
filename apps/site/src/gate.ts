import type { SiteAnswer } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";
import { geometricNoise, type Noise } from "./privacy.ts";
import type { RawCounts } from "./runner.ts";

/** Patients, specimens and available specimens are three releases, each at the site's epsilon. */
export const COUNTS_PER_ANSWER = 3;

const round = (n: number) => Math.round(n / 10) * 10;

/**
 * The release gate: the only way counts leave the site. The noise is what gives
 * the guarantee. Everything after it looks only at the noisy numbers, never the
 * exact ones, so it can't weaken that guarantee. This is also why a true zero
 * reads as "too few": saying "exactly none" would be an exact answer.
 */
export function release(raw: RawCounts, rules: SitePack["release"], noise: Noise, question: string, dataAsOf: string): SiteAnswer {
  const noisy = (field: keyof RawCounts, sensitivity: number) =>
    raw[field] + geometricNoise(noise, `${question} ${field}`, rules.epsilon, sensitivity);
  const patients = noisy("patients", 1);
  if (patients < rules.minCount) return { status: "too-few", dataAsOf };
  // Noise can push these past what is possible, such as fewer specimens than patients.
  const specimens = Math.max(noisy("specimens", rules.maxSpecimensPerPatient), patients);
  const available = Math.min(noisy("availableSpecimens", rules.maxSpecimensPerPatient), specimens);
  return {
    status: "answered",
    patients: round(patients),
    specimens: round(specimens),
    availableSpecimens: available < rules.minCount ? null : round(available),
    dataAsOf,
  };
}
