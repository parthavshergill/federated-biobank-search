import { tubesPerPatient, type Query } from "@fbs/contracts";
import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { change, changeName, type Choice, type View } from "../src/view.ts";
import type { Asked, Entry } from "./conversation.ts";
import { labelAt, valueAt } from "../src/vocabulary.ts";
import { about, amount, available, countsPeople, needsPeople, number, total, usd, waiting, wantsSets, type Site } from "./words.ts";

type Finding = Extract<NonNullable<Entry["literature"]>, { state: "done" }>["findings"][number];

/** What the pieces read. A piece only names a search or a finding, and the figures come from here. */
interface Page {
  entry: Entry;
  /** Every search of the conversation, by its number. */
  searches: Map<number, Asked>;
  findings: Map<number, Finding>;
  chosen?: number;
  /** The searches set side by side above the pieces, once a query was changed by hand. */
  compared: number[];
  /** While something is running, or when the conversation is full. */
  busy: boolean;
  onChoose(search: number): void;
  onChange(query: Query, text: string): void;
  onAsk(text: string): void;
}
export const PageContext = createContext<Page | undefined>(undefined);
const usePage = () => useContext(PageContext)!;

/** Built by the server, which escapes everything the model wrote. */
export const Written = ({ html, className }: { html: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;

const nameOf = (asked: Asked, entry: Entry) => asked.change ?? (asked.search.label || entry.title);
const unitOf = (asked: Asked, people = false) => (people ? "Patients" : wantsSets(asked) ? "Sets available" : countsPeople(asked) ? "Patients" : "Specimens available");
const Waiting = () => <p className="run">Asking the hospitals</p>;

/** What a hospital has at most, when it can't check every condition. */
function limitOf(asked: Asked, site: Site, people = countsPeople(asked)) {
  const upTo = site.status === "indeterminate" ? site.upTo : null;
  return upTo && (people ? upTo.patients : upTo.specimens);
}
function atMost(asked: Asked, site: Site, people?: boolean) {
  const n = limitOf(asked, site, people);
  return n ? <>up to {about(n)}<br /></> : null;
}

/** What a hospital said, as one figure or a reason. */
function Said({ asked, site, people }: { asked: Asked; site: Site; people?: boolean }) {
  if (waiting(site)) return <span className="run">Searching</span>;
  const n = available(asked, site, people);
  if (n === undefined) return <>{atMost(asked, site, people)}<span className={site.status === "failed" || site.status === "no-reply" ? "failed" : "muted small"}>{asked.sites!.rows.find((r) => r.siteId === site.siteId)?.reason}</span></>;
  return <>{about(n)}</>;
}

/** Searches side by side, with a hospital on each row. The picked one is in the fields and the request card. */
export function Compare({ numbers }: { numbers: number[] }) {
  const { entry, searches, chosen, onChoose } = usePage();
  const asked = numbers.flatMap((n) => searches.get(n) ?? []);
  if (asked.length < 2) return <Waiting />;
  const mixed = needsPeople(asked.map((a) => a.search.perPatient)) && !asked.every(wantsSets), people = mixed || asked.some(countsPeople);
  const { answer } = entry, sites = asked.find((a) => a.sites)?.sites?.result.sites ?? [];
  const tradeoffs = new Map(answer?.options.map((o) => [o.search, o.html]));
  const fill = (a: Asked) => (a.search.number === chosen ? "chosen" : undefined);
  // One scale for the whole table, so a longer bar is always a larger number.
  const most = Math.max(1, ...asked.flatMap((a) => (a.sites?.result.sites ?? []).map((s) => available(a, s, people) ?? 0)));
  return (
    <div className="scroll">
      <table className="compare" style={{ "--searches": asked.length } as CSSProperties}>
        <thead><tr><td />{asked.map((a) => (
          <th key={a.search.number} className={fill(a)} scope="col">
            <label><input type="radio" name={`search-${entry.key}-${numbers.join("-")}`} checked={a.search.number === chosen} onChange={() => onChoose(a.search.number)} /><span>{nameOf(a, entry)}</span></label>
          </th>
        ))}</tr></thead>
        <tbody>
          <tr className="unit"><td />{asked.map((a) => <td key={a.search.number} className={fill(a)}>{unitOf(a, mixed)}</td>)}</tr>
          {sites.map((site) => (
            <tr key={site.siteId}>
              <th scope="row">{site.name}</th>
              {asked.map((a) => {
                const found = a.sites?.result.sites.find((s) => s.siteId === site.siteId), n = found && available(a, found, people), offer = n === undefined ? undefined : a.sites!.rows.find((r) => r.siteId === site.siteId)?.offer;
                return <td key={a.search.number} id={`s${a.search.number}-${site.siteId}`} className={fill(a)}>{found ? <Said asked={a} site={found} people={people} /> : <span className="run">Searching</span>}{n ? <i style={{ width: `${Math.max(1, n / most * 100)}%` }} /> : null}{offer && <div className="muted small">{usd(offer.perPatientUsd)}{offer.unpriced.length > 0 && ` without ${offer.unpriced.join(", ").toLowerCase()}`}, {offer.turnaroundDays} days</div>}</td>;
              })}
            </tr>
          ))}
          <tr className="total"><th scope="row">Total</th>{asked.map((a) => {
            const t = total(a, (s) => available(a, s, people));
            return <td key={a.search.number} id={`s${a.search.number}-total`} className={fill(a)}>{!a.sites?.result.complete ? "" : t.sites === 0 ? "No count" : amount(t, people)}</td>;
          })}</tr>
          {numbers.some((n) => tradeoffs.has(n)) && <tr className="tradeoff"><td />{asked.map((a) => (
            <td key={a.search.number} className={fill(a)}>{answer!.suggested === a.search.number && <strong>Suggested</strong>}<Written html={tradeoffs.get(a.search.number) ?? ""} /></td>
          ))}</tr>}
        </tbody>
      </table>
    </div>
  );
}

/** Queries are the same whatever the order of their fields. */
const same = (a: unknown, b: unknown) => {
  const sorted = (_: string, v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
};
interface Limit { search: number; path: string; values: (string | number | boolean | null)[] }
const limitsOf = ({ view }: Entry) => (view?.pieces ?? []).flatMap((e) => (e.type === "TryLimit" ? [e.props] : []));
const rowsOf = ({ path, values }: Limit, from?: Asked) => (from ? values.map((value) => ({ value, query: change(from.search.query, path, value) })) : []);

/** After someone tries another limit on a search, the pieces about it show that one. */
function useShown(search: number): { asked: Asked | undefined; tried: boolean } {
  const { entry, searches, chosen } = usePage(), from = searches.get(search), picked = searches.get(chosen ?? 0);
  const tried = picked !== undefined && picked !== from && limitsOf(entry).some((l) => l.search === search && rowsOf(l, from).some(({ query }) => same(query, picked.search.query)));
  return { asked: tried ? picked : from, tried };
}

/** One search, a hospital on each row. */
export function Hospitals({ search, titled }: { search: number; titled?: boolean }) {
  const { entry, chosen, compared, onChoose } = usePage(), { asked, tried } = useShown(search);
  // The comparison above already gives these counts, prices and turnarounds.
  if (asked && compared.includes(asked.search.number)) return null;
  if (!asked?.sites) return <Waiting />;
  const number = asked.search.number, sets = wantsSets(asked), { result, rows } = asked.sites;
  const people = !countsPeople(asked) && asked.search.perPatient! > 1;
  const supply = total(asked, (s) => available(asked, s)), patients = total(asked, (s) => (s.status === "answered" ? s.patients : undefined));
  const width = people ? 4 : 3;
  return (
    <div>
      {(titled || tried) && <h3>{entry.asked.includes(asked) ? <label><input type="radio" name={`table-${entry.key}-${search}`} checked={number === chosen} onChange={() => onChoose(number)} />{nameOf(asked, entry)}</label> : nameOf(asked, entry)}</h3>}
      <div className="scroll"><table className="hospitals">
        <thead><tr>
          <th scope="col">Hospital</th><th scope="col" className="num">{unitOf(asked)}</th>
          {people && <th scope="col" className="num">Patients</th>}
          <th scope="col" className="num">{asked.search.perPatient === 1 ? "Price" : sets ? "Price per set" : "Price per patient"}</th>
          <th scope="col" className="num">Turnaround</th>
        </tr></thead>
        <tbody>{result.sites.map((site) => {
          const offer = rows.find((r) => r.siteId === site.siteId)?.offer;
          return (
            <tr key={site.siteId} id={`s${number}-${site.siteId}`}>
              <th scope="row">{site.name}</th>
              {site.status !== "answered" ? <td colSpan={width} className="why"><Said asked={asked} site={site} /></td> : <>
                <td className="num lead"><Said asked={asked} site={site} /></td>
                {people && <td className="num">{about(site.patients)}</td>}
                <td className="num">{offer ? <>{usd(offer.perPatientUsd)}{offer.unpriced.length > 0 && <div className="muted small">without {offer.unpriced.join(", ").toLowerCase()}</div>}</> : <span className="muted">Ask the hospital</span>}</td>
                <td className="num">{offer ? `${offer.turnaroundDays} days` : ""}</td>
              </>}
            </tr>
          );
        })}</tbody>
        {result.complete && supply.sites > 1 && <tfoot><tr id={`s${number}-total`}>
          <th scope="row">Total</th><td className="num">{amount(supply, countsPeople(asked))}</td>
          {people && <td className="num">{amount(patients, true)}</td>}
          <td /><td />
        </tr></tfoot>}
      </table></div>
    </div>
  );
}

const SHADES = ["var(--ink)", "#77777f", "#b9b9c0"];
const Swatch = ({ at }: { at: number }) => <i className="swatch" style={{ background: SHADES[at % SHADES.length] }} />;

/** A column for each search, from the loosest to the strictest, so each one is what remains after one more limit. */
export function Funnel({ numbers }: { numbers: number[] }) {
  const { entry, searches, chosen, onChoose } = usePage();
  const asked = numbers.flatMap((n) => searches.get(n) ?? []), sites = asked.find((a) => a.sites)?.sites?.result.sites ?? [];
  if (asked.length === 0) return <Waiting />;
  const people = needsPeople(asked.map((a) => a.search.perPatient)) || asked.some(countsPeople);
  const sum = (a: Asked) => total(a, (s) => available(a, s, people)), most = Math.max(1, ...asked.map((a) => sum(a).sum));
  const priced = asked.find((a) => a.search.number === chosen) ?? asked[0]!;
  // The picked search's price or, where it found too few there, that of a looser one.
  const offerOf = (siteId: string) => [priced, ...asked].map((a) => a.sites?.rows.find((r) => r.siteId === siteId)?.offer).find(Boolean);
  return (
    <div className="scroll"><table className="funnel" style={{ "--searches": asked.length } as CSSProperties}>
      <thead><tr>
        <td />
        {asked.map((a) => {
          const t = sum(a);
          return (
            <th key={a.search.number} id={`s${a.search.number}-total`} scope="col">
              <button type="button" aria-pressed={a.search.number === chosen} onClick={() => onChoose(a.search.number)}>
                <span>{nameOf(a, entry)}</span>
                <b>{!a.sites?.result.complete ? <span className="run">Searching</span> : t.sites === 0 ? "No count" : amount(t, people)}</b>
                <span className="bar">{sites.map((site, i) => {
                  const found = a.sites?.result.sites.find((s) => s.siteId === site.siteId), n = found && available(a, found, people);
                  return n ? <i key={site.siteId} style={{ width: `${n / most * 100}%`, background: SHADES[i % SHADES.length] }} /> : null;
                })}</span>
              </button>
            </th>
          );
        })}
        <th scope="col" className="num">{wantsSets(priced) ? "Per set" : "Per patient"}</th><th scope="col" className="num">Turnaround</th>
      </tr></thead>
      <tbody>{sites.map((site, i) => {
        const offer = offerOf(site.siteId);
        const why = asked.map((a) => a.sites?.result.sites.find((s) => s.siteId === site.siteId)?.status === "answered" ? undefined : a.sites?.rows.find((r) => r.siteId === site.siteId)?.reason);
        // A reason that holds for every search is said once.
        if (asked.every((a) => a.sites?.result.complete) && why[0] && new Set(why).size === 1) return <tr key={site.siteId}><th scope="row"><Swatch at={i} />{site.name}</th><td colSpan={asked.length} className="num"><Said asked={asked[0]!} site={asked[0]!.sites!.result.sites.find((s) => s.siteId === site.siteId)!} people={people} /></td><td /><td /></tr>;
        return (
          <tr key={site.siteId}>
            <th scope="row"><Swatch at={i} />{site.name}</th>
            {asked.map((a) => {
              const found = a.sites?.result.sites.find((s) => s.siteId === site.siteId);
              return <td key={a.search.number} id={`s${a.search.number}-${site.siteId}`} className="num">{found ? <Said asked={a} site={found} people={people} /> : <span className="run">Searching</span>}</td>;
            })}
            <td className="num">{offer && usd(offer.perPatientUsd)}{offer && offer.unpriced.length > 0 && <div className="muted small">without {offer.unpriced.join(", ").toLowerCase()}</div>}</td>
            <td className="num">{offer && `${offer.turnaroundDays} days`}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function Breakdown({ search }: { search: number }) {
  const { searches } = usePage(), sites = searches.get(search)?.sites;
  if (!sites?.breakdown) return sites?.result.complete ? <p className="muted">No hospital could split this search.</p> : <Waiting />;
  const { title, sites: names, groups, hidden } = sites.breakdown;
  const most = Math.max(1, ...groups.flatMap((g) => g.patients.map((p) => p ?? 0)));
  return (
    <div className="scroll"><table className="groups">
      <thead><tr><th scope="col">Patients by {title.toLowerCase()}</th>{names.map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
      <tbody>
        {groups.map((g) => <tr key={g.name}><th scope="row">{g.name}</th>{g.patients.map((p, i) => <td key={names[i]}>{p === null ? <span className="muted">Too few</span> : <><i style={{ width: Math.max(1, p / most * 90) }} />{about(p)}</>}</td>)}</tr>)}
        {hidden > 0 && <tr><td className="muted" colSpan={names.length + 1}>{groups.length ? `${hidden} other ${hidden === 1 ? "group has" : "groups have"}` : "Every group has"} too few patients to show</td></tr>}
      </tbody>
    </table></div>
  );
}

/** Whether a changed query belongs to a row of a TryLimit, which already shows its count. */
export const triedIn = (entry: Entry, searches: Map<number, Asked>, { search: { query } }: Asked) =>
  limitsOf(entry).some((limit) => rowsOf(limit, searches.get(limit.search)).some((row) => same(row.query, query)));

function TryLimit({ search, path, values }: Limit) {
  const { entry, searches, chosen, busy, onChoose, onChange } = usePage(), asked = searches.get(search);
  if (!asked) return <Waiting />;
  const field = labelAt(path), rows = rowsOf({ search, path, values }, asked).map((row) => ({ ...row, found: [...searches.values()].findLast((a) => same(a.search.query, row.query)) }));
  const mixed = needsPeople(rows.flatMap((r) => (r.query ? [tubesPerPatient(r.query.specimenGroups)] : []))) && !wantsSets(asked), people = mixed || countsPeople(asked);
  const sum = (a: Asked) => total(a, (s) => available(a, s, people)), most = Math.max(1, ...rows.map((r) => (r.found ? sum(r.found).sum : 0)));
  return (
    <table className="try">
      <thead><tr><th scope="col">{field}{entry.asked.filter((a) => !a.change).length > 1 && <div className="muted small">{asked.search.label}</div>}</th><th scope="col">{unitOf(asked, mixed)}</th></tr></thead>
      <tbody>{rows.map(({ value, query, found }) => {
        const text = valueAt(path, value), t = found && sum(found);
        const pick = found && entry.asked.includes(found);
        return <tr key={text} className={pick && found.search.number === chosen ? "chosen" : undefined}><th scope="row">{pick ? <label><input type="radio" name={`try-${entry.key}-${path}`} checked={found.search.number === chosen} onChange={() => onChoose(found.search.number)} />{text}</label> : text}</th><td>{
          !found ? <button type="button" className="link" disabled={busy || !query} onClick={() => onChange(query!, changeName(path, value))}>Count</button>
            : !found.sites?.result.complete ? <span className="run">Searching</span>
              : <>{t!.sites > 0 && <i style={{ width: Math.max(1, t!.sum / most * 160) }} />}{t!.sites === 0 ? "No count" : amount(t!, people)}<span className="muted small">{t!.sites} of {found.sites.result.sites.length} hospitals</span></>
        }</td></tr>;
      })}</tbody>
    </table>
  );
}

const PaperLink = ({ finding }: { finding: Finding }) => <a href={finding.url} target="_blank" rel="noopener" title={finding.paper.title}>{finding.name}</a>;
/** Several findings can come from one paper. */
const unique = (findings: Finding[]) => findings.filter((f, i) => findings.findIndex((g) => g.url === f.url) === i);

export function Design({ choices }: { choices: Choice[] }) {
  const { findings } = usePage();
  return (
    <table className="design">
      <tbody>{choices.map(({ topic, choice, why, papers, checkedBy }, i, all) => (
        <tr key={choice}>
          <th scope="row">{all[i - 1]?.topic !== topic && topic}</th>
          <td>{choice}{!checkedBy && <div className="muted small">Ask the hospital. We can't search on this.</div>}</td>
          <td>{why}{unique(papers.flatMap((n) => findings.get(n) ?? [])).map((f, j) => <span key={f.number}>{j ? ", " : " "}<PaperLink finding={f} /></span>)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

/** Each paper once, with the sentences that the answer rests on. */
export function Papers({ numbers }: { numbers: number[] }) {
  const { findings } = usePage(), found = numbers.flatMap((n) => findings.get(n) ?? []);
  return <ul className="papers">{unique(found).map(({ paper, url }) => (
    <li key={paper.pmid}>
      <a href={url} target="_blank" rel="noopener">{paper.title}</a> <span className="muted">{paper.journal} {paper.year}</span>
      {found.filter((f) => f.paper.pmid === paper.pmid).map((f) => <blockquote key={f.number}>“{f.quote}”</blockquote>)}
    </li>
  ))}</ul>;
}

type Piece = View["pieces"][number];

function Press({ press }: Extract<Piece, { type: "Button" }>["props"]) {
  const { searches, busy, onAsk, onChange } = usePage();
  const act = () => {
    if (press.name === "ask") return onAsk(press.question);
    const from = searches.get(press.search), query = from && change(from.search.query, press.path, press.value);
    if (query) onChange(query, changeName(press.path, press.value));
  };
  return <button type="button" className="plain" disabled={busy} onClick={act}>{press.name === "ask" ? press.label : changeName(press.path, press.value)}</button>;
}

/** Draws one piece, and those it holds. The server has checked that they form a tree. */
function Draw({ piece, pieces }: { piece: Piece; pieces: Piece[] }): ReactNode {
  const { entry } = usePage();
  const held = piece.children.map((id) => <Draw key={id} piece={pieces.find((p) => p.id === id)!} pieces={pieces} />);
  switch (piece.type) {
    case "Stack": return <div className="stack">{held}</div>;
    case "Columns": return <div className="columns">{held}</div>;
    case "Text": return <Written className="text" html={piece.props.text} />;
    case "Hospitals": return <Hospitals {...piece.props} titled={entry.asked.length > 1} />;
    case "Compare": return <Compare numbers={piece.props.searches} />;
    case "Funnel": return <Funnel numbers={piece.props.searches} />;
    case "Breakdown": return <Breakdown {...piece.props} />;
    case "TryLimit": return <TryLimit {...piece.props} />;
    // These have tabs of their own.
    case "Design": case "Papers": return null;
    case "Button": return <Press {...piece.props} />;
  }
}

/** The page as the model arranged it. Without one, a plain page of the same pieces. */
export function Pieces() {
  const { view, asked: all } = usePage().entry, asked = all.filter((a) => !a.change).map((a) => a.search.number), one = asked[0];
  return (
    view ? <Draw piece={view.pieces[0]!} pieces={view.pieces} />
      : asked.length > 1 ? <Compare numbers={asked} /> : one && <Hospitals search={one} />
  );
}
