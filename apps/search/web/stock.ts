import type { Code, Query, RecordedEvent, Use } from "@fbs/contracts";
import { useEffect, useState } from "react";
import type { Biobank, Catalog } from "../src/catalog.ts";
import { capital, number } from "./words.ts";

/** What someone is browsing for. Each is a key from the functions below, and empty for anything. */
export interface Choice { use: string; specimen: string; record: string }

export const useKey = (uses: Use[]) => uses.join("~");
export const recordKey = (event: RecordedEvent | null) => (event ? [event.type, ...event.codes.map((c) => c.code)].join("~") : "");
export const useName = (key: string) => capital(key.split("~").map((use) => use.replaceAll("-", " ").replace(/\bai\b/, "AI")).join(", "));

/** Everything that some biobank publishes stock for, each once, in the order they list it. */
export function choices({ biobanks, names, anySpecimen }: Catalog) {
  const stocks = biobanks.flatMap((b) => b.stock ?? []);
  const events = new Map(stocks.flatMap((s) => s.cohorts).map(({ event }) => [recordKey(event), event]));
  const name = (codes: Code[]) => codes.map((c) => names[c.code] ?? c.code).join(" or ");
  return {
    uses: [...new Set(stocks.flatMap((s) => s.uses.map(useKey)))],
    specimens: new Map(stocks.flatMap((s) => s.specimenTypes).filter((t) => t.code !== anySpecimen.code).map((t) => [t.code, { code: t, name: name([t]) }])),
    records: new Map([...events].flatMap(([key, event]) => (event ? [[key, { event, name: name(event.codes) }] as const] : []))),
  };
}
export type Choices = ReturnType<typeof choices>;

/** What is in stock. Without a number of specimens there are at least as many as patients. */
export interface Held { patients: number; specimens: number | null }
export const least = ({ specimens, patients }: Held) => specimens ?? patients;
export const amount = (held: Held) => `${number(least(held))}${held.specimens === null ? "+" : ""}`;

/** Undefined if there is too little to show, or the biobank doesn't offer, record or publish it. */
export function inStock({ stock }: Biobank, { use, specimen, record }: Choice, any: Code): Held | undefined {
  const cohort = stock?.cohorts.find((c) => recordKey(c.event) === record), u = stock?.uses.findIndex((x) => useKey(x) === use) ?? -1;
  if (!stock || !cohort?.patients || u < 0) return undefined;
  const t = stock.specimenTypes.findIndex((x) => x.code === (specimen || any.code)), patients = cohort.patients[u]![t];
  return patients ? { patients, specimens: cohort.specimens?.[u]?.[t] ?? null } : undefined;
}

export interface Lot extends Held { code: string; priceUsd: number; per: string; days: number }
/** What a biobank can send, the most first. */
export function lots(biobank: Biobank, choice: Choice, any: Code): Lot[] {
  return biobank.terms.flatMap(({ specimenTypes, priceUsd, per, turnaroundDays: days }) => specimenTypes.flatMap(({ code }) => {
    const held = !choice.specimen || choice.specimen === code ? inStock(biobank, { ...choice, specimen: code }, any) : undefined;
    return held ? [{ code, ...held, priceUsd, per, days }] : [];
  })).sort((a, b) => least(b) - least(a));
}

/** Days from request to arrival, if the biobank says how long each step takes. */
export function arrival({ service: s }: Biobank, prepare: number) {
  if (!s) return undefined;
  const usual = s.reviewDays + s.agreementDays + prepare + s.transitDays;
  return { usual, from: Math.max(0, usual - s.arrivalSpreadDays.earlier), to: usual + s.arrivalSpreadDays.later };
}

/** Opens the search page with this as a query, where a request starts. */
export function requestLink(choice: Choice, { specimens, records }: Choices, any: Code, siteId: string): string {
  const event = records.get(choice.record)?.event, type = specimens.get(choice.specimen);
  const query: Query = { version: 5, intendedUse: choice.use.split("~") as Use[], ...(event && { has: [event] }), specimenGroups: [{ types: [type?.code ?? any] }] };
  return `/?${new URLSearchParams({ query: JSON.stringify(query), title: titleOf(choice, { specimens, records }), from: siteId })}`;
}
export const titleOf = ({ specimen, record }: Choice, { specimens, records }: Pick<Choices, "specimens" | "records">) =>
  [records.get(record)?.name, specimens.get(specimen)?.name].filter(Boolean).join(", ") || "All specimens";

/** The catalog, or what went wrong. Undefined while it loads. */
export function useCatalog(): Catalog | string | undefined {
  const [found, setFound] = useState<Catalog | string>();
  useEffect(() => {
    const gone = new AbortController();
    fetch("/api/catalog", { signal: gone.signal })
      .then(async (res) => setFound(res.ok ? (await res.json()) as Catalog : "The catalog did not load. Reload the page."))
      .catch(() => { if (!gone.signal.aborted) setFound("The catalog did not load. Reload the page."); });
    return () => gone.abort();
  }, []);
  return found;
}

/** Text values kept in the address, so that a link or the back button brings them back. */
export function useAddress<K extends string>(keys: readonly K[]): [Record<K, string>, (change: Partial<Record<K, string>>) => void] {
  const [values, setValues] = useState(() => {
    const given = new URLSearchParams(location.search);
    return Object.fromEntries(keys.map((key) => [key, given.get(key) ?? ""])) as Record<K, string>;
  });
  return [values, (change) => {
    const next = { ...values, ...change };
    setValues(next);
    history.replaceState(null, "", `${location.pathname}${addressOf(next)}`);
  }];
}
export function addressOf(values: Record<string, string>): string {
  const text = new URLSearchParams(Object.entries(values).filter(([, v]) => v)).toString();
  return text && `?${text}`;
}
