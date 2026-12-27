import { DOMAINS, EventType, Query, VOCABULARY, type Code, type Concept, type Use } from "@fbs/contracts";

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
export const covers = (wide: Code, type: Code): boolean =>
  wide.code === type.code || (find(SPECIMEN_TYPES, type)?.parents ?? []).some((code) => covers(wide, { ...type, code }));
export const specimenName = (code: string) => SPECIMEN_TYPES.find((t) => t.code === code)?.name ?? code;

const find = (entries: Concept[], { system, code }: Code) => entries.find((e) => e.system === system && e.code === code);

/** What in a query is not on the lists, in words the model can act on. */
export function unknownCodes(query: Query): string[] {
  const unknown = (codes: Code[] | undefined, entries: Concept[], as: string) =>
    (codes ?? []).filter((c) => !find(entries, c)).map((c) => `${c.system} ${c.code} is not a listed ${as}`);
  const events = [...(query.has ?? []), ...(query.lacks ?? []), ...(query.indexEvent ? [query.indexEvent] : [])];
  return [
    ...events.flatMap(({ type, codes, value }) => [
      ...unknown(codes, EVENTS[type], type),
      ...(value ? codes.map((c) => find(EVENTS[type], c)).filter((e) => e && e.unit !== value.unit)
        .map((e) => (e!.unit ? `${e!.name} is measured in ${e!.unit}` : `${e!.name} has no numeric value`)) : []),
    ]),
    ...query.specimenGroups.flatMap((g) => [...unknown(g.types, SPECIMEN_TYPES, "specimen type"), ...unknown(g.bodySites, BODY_SITES, "body site")]),
  ];
}

/** A code's official name, if it is listed. */
const codeName = (code: Code) => find(VOCABULARY, code)?.name;
export const codeText = (code: Code) => [codeName(code), code.system, code.code].filter(Boolean).join(" ");

/** One field of a query as it is, such as specimenGroups[0].timing.withinDays with 90. */
export interface Field {
  path: string;
  value: string;
  /** The query without this field, or without the object that starts with it. Missing if that can't be asked. */
  without?: { path: string; query: Query };
  /** The query for the other kind of researcher, on intendedUse only, where exactly one of the two is needed. */
  swap?: { value: Use; query: Query };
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

/**
 * A query as rows of field and value, so a reader can check what was really asked. It knows none of the
 * fields by name except version and intendedUse, so a new field or value needs no change here or on the page.
 */
export function fields(query: Query): Field[] {
  const { version: _, ...asked } = query;
  const all = [...leaves(asked)];
  return all.map(({ path, values }, i): Field => {
    // The first row of an object also stands for the object, when the row can't go on its own.
    const without = path.map((_, up) => path.slice(0, path.length - up))
      .filter((part) => all.findIndex((l) => part.every((key, k) => l.path[k] === key)) === i)
      .flatMap((part) => {
        const left = Query.safeParse(remove(query, part));
        return left.success ? [{ path: written(part), query: left.data }] : [];
      })[0];
    return { path: written(path), value: values.map((v) => (isCode(v) ? codeText(v) : String(v))).join(", "), ...(without && { without }), ...(path[0] === "intendedUse" && { swap: swapped(query) }) };
  });
}

function swapped(query: Query): NonNullable<Field["swap"]> {
  const [from, to] = query.intendedUse.includes("commercial-research") ? ["commercial-research", "academic-research"] as const : ["academic-research", "commercial-research"] as const;
  return { value: to, query: { ...query, intendedUse: query.intendedUse.map((use) => (use === from ? to : use)) } };
}

/** The same on one line. */
export const describe = (query: Query) => fields(query).map(({ path, value }) => `${path}: ${value}`).join("; ");

/** The numbers someone may repeat from a query: its values and the names of its codes, but not the codes themselves. */
export const wording = ({ version: _, ...asked }: Query) =>
  [...leaves(asked)].flatMap(({ values }) => values.map((v) => (isCode(v) ? codeName(v) ?? "" : String(v)))).join("\n");

/** A short name for each specimen group from its values, such as "Plasma specimen before". */
export function groupNames({ specimenGroups: groups }: Query): string[] {
  const short = groups.map(({ types, timing }) => [types.map((t) => codeName(t) ?? t.code).join(", "), ...(timing ? [timing.when] : [])].join(" "));
  return short.map((name, i) => (short.indexOf(name) === short.lastIndexOf(name) ? name : `${name} ${short.slice(0, i + 1).filter((n) => n === name).length}`));
}
