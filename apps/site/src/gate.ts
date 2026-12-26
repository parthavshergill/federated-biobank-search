import type { SiteAnswer } from "@fbs/contracts";
import type { SitePack } from "./pack.ts";
import type { RawCounts } from "./runner.ts";

/**
 * The release gate: the only way counts leave the site. Privacy rules that come
 * later (rounding, noise, question budgets, purpose checks) belong here.
 */
export function release(raw: RawCounts, rules: SitePack["release"], dataAsOf: string): SiteAnswer {
  const tooFew = (n: number) => n > 0 && n < rules.minCount;
  if (tooFew(raw.patients)) return { status: "too-few", dataAsOf };
  return {
    status: "answered",
    patients: raw.patients,
    specimens: raw.specimens,
    availableSpecimens: tooFew(raw.availableSpecimens) ? null : raw.availableSpecimens,
    dataAsOf,
  };
}
