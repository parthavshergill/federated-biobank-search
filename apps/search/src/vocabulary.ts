import { DOMAINS, eventsIn, EventType, LABELS, parentsOf, Query, SPECIMEN_FIELDS, VOCABULARY, type Code, type Concept } from "@fbs/contracts";

const inDomain = (domain: string) => VOCABULARY.filter((c) => c.domain === domain);

/**
 * The codes a question may use. The model picks from these lists and can't bring
 * its own, because a wrong code that happens to exist would quietly count the
 * wrong patients. With a full vocabulary this becomes a lookup tool instead.
 */
export const EVENTS = Object.fromEntries(EventType.options.map((type) => [type, inDomain(DOMAINS[type])])) as Record<EventType, Concept[]>;
export const SPECIMEN_TYPES = inDomain("Specimen");
export const BODY_SITES = inDomain("Spec Anatomic Site");
/** Whether the first specimen type is the second or a wider one. */
export const covers = (wide: Code, type: Code): boolean => {
  const entry = find(VOCABULARY, type);
  return (wide.system === type.system && wide.code === type.code) || (entry !== undefined && parentsOf(entry).some((parent) => covers(wide, parent)));
};
export const specimenName = (code: string) => SPECIMEN_TYPES.find((t) => t.code === code)?.name ?? code;

const find = (entries: Concept[], { system, code }: Code) => entries.find((e) => e.system === system && e.code === code);

/** What in a query is not on the lists, in words the model can act on. */
export function unknownCodes(query: Query): string[] {
  const unknown = (codes: Code[] | undefined, entries: Concept[], as: string) =>
    (codes ?? []).filter((c) => !find(entries, c)).map((c) => `${c.system} ${c.code} is not a listed ${as}`);
  const coded = Object.entries(SPECIMEN_FIELDS).flatMap(([name, field]) => (field.kind === "codes" ? [{ name, entries: inDomain(field.domain) }] : []));
  return [
    ...eventsIn(query).flatMap(({ type, codes, value, result, onTreatment }) => [
      ...unknown(codes, EVENTS[type], type),
      ...unknown(onTreatment, EVENTS.treatment, "treatment"),
      // Only mutations that were found are on record. A negative result belongs to the test of the gene.
      ...(result === "negative" ? codes.filter((c) => c.system === "ClinVar").map((c) => `${codeName(c)} is only on record where it was found, so use the gene's negative result`) : []),
      ...(result === "above-normal" || result === "below-normal" ? codes.map((c) => find(EVENTS[type], c)).filter((e) => e && !e.unit).map((e) => `${e!.name} has no numeric value, so it can't be ${result}`) : []),
      ...(value ? codes.map((c) => find(EVENTS[type], c)).filter((e) => e && e.unit !== value.unit)
        .map((e) => (e!.unit ? `${e!.name} is measured in ${e!.unit}` : `${e!.name} has no numeric value`)) : []),
    ]),
    ...query.specimenGroups.flatMap((g) => [...unknown(g.types, SPECIMEN_TYPES, "specimen type"), ...coded.flatMap(({ name, entries }) => unknown((g as Record<string, unknown>)[name] as Code[] | undefined, entries, `code for ${name}`))]),
  ];
}

/** A code's official name, if it is listed. */
export const codeName = (code: Code) => find(VOCABULARY, code)?.name;
const codeNumber = (code: Code) => `${code.system} ${code.code}`;
export const codeText = (code: Code) => [codeName(code), codeNumber(code)].filter(Boolean).join(" ");

/** One row of a query as people read it, such as Window with ≤ 90 days. */
export interface Field {
  /** Where its first value is, such as specimenGroups[0].timing.withinDays. For code, not for the page. */
  path: string;
  label: string;
  value: string;
  /** The numbers of its codes, whose names are the value. */
  codes?: string;
  /** The query without this row, or without the object that starts with it. Missing if that can't be asked. */
  without?: { path: string; query: Query };
  /** The query for the other kind of researcher, on intendedUse only, where exactly one of the two is needed. */
  swap?: { label: string; query: Query };
}

type Path = (string | number)[];
const isCode = (value: unknown): value is Code => typeof value === "object" && value !== null && "system" in value;
const written = (path: Path) => path.reduce<string>((text, key) => (typeof key === "number" ? `${text}[${key}]` : text ? `${text}.${key}` : key), "");

/** Every value in a query with where it is. A list of plain values or codes is one value. */
function* leaves(value: unknown, path: Path = []): Generator<{ path: Path; values: unknown[] }> {
  if (typeof value !== "object" || value === null || isCode(value)) yield { path, values: [value] };
  else if (Array.isArray(value) && value.every((v) => typeof v !== "object" || isCode(v))) yield { path, values: value };
  else for (const [key, v] of Object.entries(value)) yield* leaves(v, [...path, Array.isArray(value) ? Number(key) : key]);
}

/** The value without what is at the path, and without anything that leaves empty. */
function remove(value: unknown, [key, ...rest]: Path): unknown {
  if (key === undefined) return undefined;
  const left = Object.entries(value as object).flatMap(([k, v]) => {
    const kept = k === String(key) ? remove(v, rest) : v;
    return kept === undefined ? [] : [[k, kept] as const];
  });
  if (left.length === 0) return undefined;
  return Array.isArray(value) ? left.map(([, v]) => v) : Object.fromEntries(left);
}

const lower = (text: string) => (/^.[A-Z]/.test(text) ? text : text.slice(0, 1).toLowerCase() + text.slice(1));
const labelled = (key: string | number) => LABELS[key] ?? { label: String(key) };
/** The last name in a path. The ends of a range go by what has the range. */
const nameIn = (path: Path) => path.filter((key) => typeof key === "string").findLast((key, i) => i === 0 || !["from", "under", "min", "max"].includes(key))!;

/** What a value at a path is called. A unit can stand in the query itself. */
function valueText(path: Path, values: unknown[], unit = labelled(nameIn(path)).unit): string {
  const key = path.findLast((k) => typeof k === "string")!, { is, values: names } = labelled(key);
  return values.map((v) => (isCode(v) ? codeName(v) ?? codeNumber(v) : v === true ? "Yes" : v === null ? "Any" : typeof v === "number" ? [is, v, unit].filter((t) => t !== undefined).join(" ") : names?.[String(v)] ?? String(v))).join(", ");
}

const keys = (path: string): Path => path.split(/[.[\]]+/).filter(Boolean).map((key) => (/^\d+$/.test(key) ? Number(key) : key));
/** What the property at a path is called, such as Volume for specimenGroups[0].minVolumeMl. */
export const labelAt = (path: string) => labelled(nameIn(keys(path))).label;
/** The same with a value there. */
export const valueAt = (path: string, value: unknown) => valueText(keys(path), [value]);

/**
 * A query as rows of label and value, so a reader can check what was really asked. The names come from the labels
 * beside the query format, so a new property or value needs no change here or on the page. An event is one row,
 * named by its kind, and so is a time with the event it refers to.
 */
export function fields(query: Query): Field[] {
  const { version: _, ...asked } = query;
  const all = [...leaves(asked)], numbered = query.specimenGroups.length > 1;
  const find = (path: Path) => all.findIndex((l) => written(l.path) === written(path)), text = (i: number) => (i < 0 ? undefined : valueText(all[i]!.path, all[i]!.values));
  const rows = all.flatMap(({ path, values }, i) => {
    const last = path.at(-1)!, inside = path.slice(0, -1);
    const type = last === "codes" ? find([...inside, "type"]) : -1, when = last === "codes" && inside.at(-1) === "event" ? find([...inside.slice(0, -1), "when"]) : -1;
    // Each of these is part of another row.
    if (last === "unit" || (last === "type" && find([...inside, "codes"]) >= 0) || (last === "when" && find([...inside, "event", "codes"]) >= 0)) return [];
    const kind = text(type), own = typeof inside.at(-1) === "string" ? inside.at(-1)! : path[0]!;
    const label = when >= 0 ? labelled("timing").label : !kind ? labelled(nameIn(path)).label : own === "has" ? kind : ["hasAnyOf", "lacks"].includes(String(own)) ? `${labelled(own).label} ${lower(kind)}` : labelled(own).label;
    const unit = all[find([...inside, "unit"])]?.values[0];
    const value = valueText(path, values, typeof unit === "string" && typeof values[0] === "number" ? unit : undefined);
    const from = [when, type, i].filter((n) => n >= 0).sort((x, y) => x - y);
    return [{
      path: all[from[0]!]!.path, from, codes: values.filter(isCode), value: [text(when), value].filter(Boolean).join(" "),
      label: numbered && path[0] === "specimenGroups" ? `${label} ${Number(path[1]) + 1}` : label,
    }];
  });
  return rows.map(({ path, label, value, codes, from }): Field => {
    // The first row of an object also stands for the object, when the row can't go on its own.
    const without = from.flatMap((i) => all[i]!.path.map((_, up) => all[i]!.path.slice(0, all[i]!.path.length - up)))
      .filter((part) => from.includes(all.findIndex((l) => part.every((key, k) => l.path[k] === key))))
      .flatMap((part) => {
        const left = Query.safeParse(remove(query, part));
        return left.success ? [{ path: written(part), query: left.data }] : [];
      })[0];
    return { path: written(path), label, value, ...(codes.length > 0 && { codes: codes.map(codeNumber).join(", ") }), ...(without && { without }), ...(path[0] === "intendedUse" && { swap: swapped(query) }) };
  });
}

function swapped(query: Query): NonNullable<Field["swap"]> {
  const [from, to] = query.intendedUse.includes("commercial-research") ? ["commercial-research", "academic-research"] as const : ["academic-research", "commercial-research"] as const;
  return { label: `Use ${lower(valueText(["intendedUse"], [to]))}`, query: { ...query, intendedUse: query.intendedUse.map((use) => (use === from ? to : use)) } };
}

/** The query on one line as it is, for the model, which writes queries in the same terms. */
export const describe = ({ version: _, ...asked }: Query) =>
  [...leaves(asked)].map(({ path, values }) => `${written(path)}: ${values.map((v) => (isCode(v) ? codeText(v) : String(v))).join(", ")}`).join("; ");

/** The numbers someone may repeat from a query: its values and the names of its codes, but not the codes themselves. */
export const wording = ({ version: _, ...asked }: Query) =>
  [...leaves(asked)].flatMap(({ values }) => values.map((v) => (isCode(v) ? codeName(v) ?? "" : String(v)))).join("\n");
