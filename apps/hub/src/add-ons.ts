import type { AddOn } from "@fbs/contracts";

/** What the platform itself offers with specimens from any hospital. Prices are made up. */
export const platformAddOns: AddOn[] = [
  {
    id: "partner-proteomics", name: "Plasma and serum proteomics", description: "About 3,000 proteins measured by a partner laboratory.",
    analysis: "proteomics", specimenTypes: [{ system: "SNOMED", code: "119361006" }, { system: "SNOMED", code: "119364003" }],
    priceUsd: 310, per: "specimen", turnaroundDays: 35,
  },
  {
    id: "partner-genotyping", name: "Genotyping array", description: "Common variants genotyped by a partner laboratory.",
    analysis: "genotyping-array", specimenTypes: [{ system: "SNOMED", code: "258566005" }],
    priceUsd: 65, per: "specimen", turnaroundDays: 28,
  },
];
