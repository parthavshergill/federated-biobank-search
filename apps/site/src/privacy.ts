import { createHmac } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import type { Query } from "@fbs/contracts";

/** A number between 0 and 1 for each label. The same label must always give the same number. */
export type Noise = (label: string) => number;

/**
 * Noise nobody outside the hospital can predict. It is worked out from the label
 * rather than drawn fresh, so asking the same question again teaches nothing new.
 */
export function keyedNoise(secret: string): Noise {
  return (label) => {
    const bits = createHmac("sha256", secret).update(label).digest().readBigUInt64BE() >> 11n;
    return (Number(bits) + 0.5) / 2 ** 53;
  };
}

/**
 * Whole-number noise from the two-sided geometric distribution (the "geometric
 * mechanism"). Added to a count that one patient can change by at most
 * `sensitivity`, it makes that count epsilon-differentially private.
 */
export function geometricNoise(noise: Noise, label: string, epsilon: number, sensitivity: number): number {
  const draw = (half: string) => Math.floor(-Math.log(noise(`${label} ${half}`)) * (sensitivity / epsilon));
  return draw("up") - draw("down");
}

/**
 * The question with everything that can't change its answer removed: order and
 * repeats, because every list in a question is a set. It covers every field there
 * is, so two different questions can never share their noise.
 */
export function normalize(query: Query): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${[...new Set(value.map(canonical))].sort().join()}]`;
    if (typeof value !== "object" || value === null) return JSON.stringify(value);
    const fields = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join()}}`;
  };
  return canonical(query);
}

/**
 * Adds up the epsilon a hospital has spent. Every different question reveals a
 * little more, so without a limit the noise can be averaged away.
 */
export interface Ledger {
  /** Charges for a question once. False, and no charge, if it doesn't fit in the budget. */
  spend(question: string, epsilon: number): Promise<boolean>;
}

/** Limits nothing. Only for sites whose data is synthetic. */
export const noLedger: Ledger = { spend: async () => true };

/** Keeps the account in a file that must outlive the process. Holds hashes, not questions. */
export async function fileLedger(path: string, budget: number): Promise<Ledger> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const spent = new Map(text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as [string, number]));
  let total = [...spent.values()].reduce((sum, e) => sum + e, 0);
  return {
    async spend(question, epsilon) {
      const key = createHmac("sha256", "ledger").update(question).digest("hex");
      if (spent.has(key)) return true;
      if (total + epsilon > budget) return false;
      await appendFile(path, `${JSON.stringify([key, epsilon])}\n`);
      spent.set(key, epsilon);
      total += epsilon;
      return true;
    },
  };
}
