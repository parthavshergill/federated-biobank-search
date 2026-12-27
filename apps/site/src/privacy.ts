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

/** Whether a group of 10 passes for one of at least `minCount` at most 1 time in 100, given how strong the noise is. */
export const rarelyShowsTen = (epsilon: number, minCount: number) => Math.exp(-epsilon * (minCount - 10)) / (1 + Math.exp(-epsilon)) <= 0.01;

/**
 * The question with everything that can't change its answer removed: order and
 * repeats, because every list in a question is a set. It covers every field there
 * is, so two different questions can never share their noise.
 */
export const normalize = (query: Query): string => canonical(query);

/** The same for any part of a question. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${[...new Set(value.map(canonical))].sort().join()}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join()}}`;
}

/**
 * Adds up the epsilon a hospital has spent. Every different question reveals a
 * little more, so without a limit the noise can be averaged away.
 */
export interface Ledger {
  /** Charges once for each different question. False, and no charge at all, if they don't all fit in the budget. */
  spend(charges: Charge[]): Promise<boolean>;
}
export interface Charge {
  question: string;
  epsilon: number;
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
  const charge = async (charges: Charge[]) => {
    const due = charges.map(({ question, epsilon }) => [createHmac("sha256", "ledger").update(question).digest("hex"), epsilon] as const)
      .filter(([key]) => !spent.has(key));
    const cost = due.reduce((sum, [, epsilon]) => sum + epsilon, 0);
    if (total + cost > budget) return false;
    if (due.length > 0) await appendFile(path, due.map((charge) => `${JSON.stringify(charge)}\n`).join(""));
    for (const [key, epsilon] of due) spent.set(key, epsilon);
    total += cost;
    return true;
  };
  // One at a time, or two that arrive together could both fit in what is left for one.
  let last: Promise<unknown> = Promise.resolve();
  return {
    spend(charges) {
      const result = last.then(() => charge(charges));
      last = result.catch(() => {});
      return result;
    },
  };
}
