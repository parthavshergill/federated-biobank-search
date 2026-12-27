import type { Query } from "@fbs/contracts";
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import type { Asked, Entry } from "./conversation.ts";
import { QueryEditor } from "./query.tsx";
import { RequestCard } from "./request.tsx";
import { Path } from "./path.tsx";
import { about, amount, available, capital, inStockOnly, number, total, usd, waiting, wantsSets, type Site, type Total } from "./words.ts";

const nameOf = ({ change, search }: Asked, entry: Entry) => change ?? (search.label || entry.title);

/** Built by the server, which escapes everything the model wrote. */
const Written = ({ html, className }: { html: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;

function Step({ entry }: { entry: Entry }) {
  const { literature, asked, answer, error, direct, changing } = entry;
  if (error) return <p className="failed" role="alert">{error}</p>;
  if (changing?.error) return <p className="failed" role="alert">{changing.error}</p>;
  if (changing) return <p className="run">Asking the hospitals</p>;
  if (answer) return null;
  if (asked.length > 0) {
    if (asked.every((a) => a.sites?.result.complete)) return direct ? null : <p className="run">Writing the answer</p>;
    return <p className="run">Asking the hospitals. A sleeping hospital takes a few seconds to wake.</p>;
  }
  if (literature?.state === "searching") return <p className="run">Reading PubMed</p>;
  return <p className="run">{direct ? "Asking the hospitals" : literature ? "Planning the study" : "Reading your question"}</p>;
}

/** A figure, or the status a hospital gives instead of a small one. */
const few = (n: number | null | undefined) => (n === undefined ? "" : n === null ? "too-few" : about(n));

/** What a hospital said, as one figure or a reason. */
function Said({ asked, site }: { asked: Asked; site: Site }) {
  if (waiting(site)) return <span className="run">Searching</span>;
  const n = available(asked, site);
  if (n === undefined) return <span className={site.status === "failed" || site.status === "no-reply" ? "failed" : "muted small"}>{asked.sites!.rows.find((r) => r.siteId === site.siteId)?.reason}</span>;
  return <>{few(n)}</>;
}

/** Every search side by side, with a hospital on each row. Picking one shows its details below. */
function Compare({ entry, chosen, onChoose }: { entry: Entry; chosen: Asked; onChoose(asked: Asked): void }) {
  const { asked, answer } = entry;
  const sites = asked.find((a) => a.sites)?.sites?.result.sites ?? [];
  const tradeoffs = new Map(answer?.options.map((o) => [o.search, o.html]));
  const fill = (a: Asked) => (a === chosen ? "chosen" : undefined);
  // Bars compare specimens with specimens and sets with sets.
  const most = (sets: boolean) => Math.max(1, ...asked.filter((a) => wantsSets(a) === sets).flatMap((a) => (a.sites?.result.sites ?? []).map((s) => available(a, s) ?? 0)));
  return (
    <div className="scroll">
      <table className="compare" style={{ "--searches": asked.length } as CSSProperties}>
        <thead><tr><td />{asked.map((a) => (
          <th key={a.search.number} className={fill(a)} scope="col">
            <label><input type="radio" name={`search-${entry.key}`} checked={a === chosen} onChange={() => onChoose(a)} /><span>{nameOf(a, entry)}</span></label>
          </th>
        ))}</tr></thead>
        <tbody>
          <tr className="unit"><td />{asked.map((a) => <td key={a.search.number} className={fill(a)}>{wantsSets(a) ? (inStockOnly(a) ? "Complete sets available" : "Patients") : "Specimens available"}</td>)}</tr>
          {sites.map((site) => (
            <tr key={site.siteId}>
              <th scope="row">{site.name}</th>
              {asked.map((a) => {
                const found = a.sites?.result.sites.find((s) => s.siteId === site.siteId), n = found && available(a, found);
                return <td key={a.search.number} className={fill(a)}>{found ? <Said asked={a} site={found} /> : <span className="run">Searching</span>}{n ? <i style={{ width: `${Math.max(1, n / most(wantsSets(a)) * 100)}%` }} /> : null}</td>;
              })}
            </tr>
          ))}
          <tr className="total"><th scope="row">Total</th>{asked.map((a) => {
            const t = total(a, (s) => available(a, s));
            return <td key={a.search.number} className={fill(a)}>{!a.sites?.result.complete ? "" : t.sites === 0 ? "No count" : amount(t, wantsSets(a))}</td>;
          })}</tr>
          {tradeoffs.size > 0 && <tr className="tradeoff"><td />{asked.map((a) => (
            <td key={a.search.number} className={fill(a)}>{answer!.suggested === a.search.number && <strong>We suggest this one</strong>}<Written html={tradeoffs.get(a.search.number) ?? ""} /></td>
          ))}</tr>}
        </tbody>
      </table>
    </div>
  );
}

/** One search, a hospital on each row: what it can send first, then what that costs. */
function Hospitals({ asked, target }: { asked: Asked; target: string }) {
  const { search, sites } = asked;
  if (!sites) return null;
  const sets = wantsSets(asked), stock = inStockOnly(asked), { result, rows } = sites;
  const groups = sets ? search.groups : [];
  const columns = (sets ? 4 : 5) + groups.length;
  const supply = total(asked, (s) => available(asked, s)), people = total(asked, (s) => (s.status === "answered" ? s.patients : undefined));
  return (
    <>
      <div className="scroll">
        <table className="hospitals">
          <thead><tr>
            <th scope="col">Hospital</th>
            <th scope="col" className="num">{sets ? (stock ? "Complete sets available" : "Patients") : "Specimens available"}</th>
            {groups.map((g) => <th key={g} scope="col" className="num">{g}</th>)}
            {!sets && <th scope="col" className="num">Patients</th>}
            <th scope="col" className="num">{sets ? "Price per set" : "Price each"}</th>
            <th scope="col" className="num">Ships in</th>
          </tr></thead>
          <tbody>{result.sites.map((site) => {
            const offer = rows.find((r) => r.siteId === site.siteId)?.offer;
            return (
              <tr key={site.siteId} id={`${target}-${site.siteId}`}>
                <th scope="row">{site.name}</th>
                {site.status !== "answered" ? <td colSpan={columns - 1}><Said asked={asked} site={site} /></td> : <>
                  <td className="num lead"><Said asked={asked} site={site} /></td>
                  {groups.map((g, i) => <td key={g} className="num">{few(site.availableByGroup?.[i])}</td>)}
                  {!sets && <td className="num">{about(site.patients)}</td>}
                  {offer
                    ? <><td className="num">{sets ? usd(offer.perPatientUsd) : usd(offer.prices[0]!.priceUsd) + (offer.prices[0]!.per === "patient" ? " per patient" : "")}</td><td className="num">{offer.turnaroundDays} days</td></>
                    : <td colSpan={2} className="muted">Ask the hospital</td>}
                </>}
              </tr>
            );
          })}</tbody>
          {result.complete && supply.sites > 1 && <tfoot><tr id={`${target}-total`}>
            <th scope="row">Total</th><td className="num">{amount(supply, sets)}</td>
            {groups.map((g, i) => <td key={g} className="num">{amount(total(asked, (s) => (s.status === "answered" ? s.availableByGroup?.[i] : undefined)), false)}</td>)}
            {!sets && <td className="num">{amount(people, true)}</td>}<td colSpan={2} />
          </tr></tfoot>}
        </table>
      </div>
      {result.total.sitesCounted > 0 && <p className="small muted note">
        ≈ Hospitals add a little random noise to each count, then round it to the nearest 10. A change of 10 patients may be noise alone, and specimen counts carry more noise.
        {sets && stock && " A complete set is one of each specimen from the same patient."}
      </p>}
      {search.need && result.complete && supply.sites > 0 && <Need asked={asked} have={search.need.of === "patients" ? people : supply} upTo={sets || search.need.of === "patients"} />}
    </>
  );
}

function Need({ asked, have, upTo }: { asked: Asked; have: Total; upTo: boolean }) {
  const { count, of } = asked.search.need!;
  return <p>{have.sum >= count ? `These hospitals can cover the ${number(count)} ${of} you need.` : `You need ${number(count)} ${of}, and these hospitals have ${amount(have, upTo)}.`}</p>;
}

/** The query as its fields and values. Every optional one can be taken out without the assistant. */
function Fields({ asked, busy, onChange }: { asked: Asked; busy: boolean; onChange(query: Query, text: string): void }) {
  const act = (text: string, label: string, onClick: () => void) => <button type="button" className="link" aria-label={label} disabled={busy} onClick={onClick}>{text}</button>;
  return (
    <table className="receipt"><tbody>
      {asked.search.fields.map(({ path, value, without, swap }) => (
        <tr key={path}><th scope="row"><Path text={path} /></th><td>{value}</td><td>
          {swap && act(`Use ${swap.value}`, `Use ${swap.value}`, () => onChange(swap.query, `${path}: ${swap.value}`))}
          {without && act("Remove", `Remove ${without.path}`, () => onChange(without.query, `Without ${without.path}`))}
        </td></tr>
      ))}
      {asked.search.assumed.map((text, i) => <tr key={text}><th scope="row">{i === 0 && "We assumed"}</th><td colSpan={2}>{capital(text)}</td></tr>)}
    </tbody></table>
  );
}

function Breakdown({ table }: { table: NonNullable<NonNullable<Asked["sites"]>["breakdown"]> }) {
  const { title, sites, groups, hidden } = table;
  const most = Math.max(1, ...groups.flatMap((g) => g.patients.map((p) => p ?? 0)));
  return (
    <div className="scroll"><table className="groups">
      <thead><tr><th scope="col">{title}</th>{sites.map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
      <tbody>
        {groups.map((g) => <tr key={g.name}><th scope="row">{g.name}</th>{g.patients.map((p, i) => <td key={sites[i]}>{p === null ? <span className="muted">too-few</span> : <><i style={{ width: Math.max(1, p / most * 90) }} />{about(p)}</>}</td>)}</tr>)}
        {hidden > 0 && <tr><td className="muted" colSpan={sites.length + 1}>{groups.length ? `${hidden} other ${hidden === 1 ? "group has" : "groups have"}` : "Every group has"} too few patients to show</td></tr>}
      </tbody>
    </table></div>
  );
}

const Paper = ({ finding }: { finding: { name: string; url: string; paper: { title: string } } }) => <a href={finding.url} target="_blank" rel="noopener" title={finding.paper.title}>{finding.name}</a>;

/** Several findings can come from one paper. */
const unique = <F extends { url: string }>(findings: F[]) => findings.filter((f, i) => findings.findIndex((g) => g.url === f.url) === i);

function Design({ entry, cited }: { entry: Entry; cited: ReturnType<typeof papersOf> }) {
  if (!entry.design) return null;
  return (
    <table className="design">
      <thead><tr><th scope="col" colSpan={2}>Study design</th><th scope="col">Why</th></tr></thead>
      <tbody>{entry.design.choices.map(({ topic, choice, why, papers, asked }, i, all) => (
        <tr key={choice}>
          <th scope="row">{all[i - 1]?.topic !== topic && topic}</th>
          <td>{choice}{!asked && <div className="muted small">Ask the hospital. We can't search on this.</div>}</td>
          <td>{why}{unique(papers.flatMap((n) => cited.get(n) ?? [])).map((f, j) => <span key={f.number}>{j ? ", " : " "}<Paper finding={f} /></span>)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

function Literature({ entry }: { entry: Entry }) {
  const { literature } = entry;
  if (!literature) return null;
  const terms = <p className="small muted note">We searched PubMed for: {literature.terms.join("; ")}</p>;
  if (!("findings" in literature)) return literature.state === "searching" ? terms : <p className="muted">PubMed didn't answer, so this answer cites no papers.</p>;
  const { findings, unsettled } = literature;
  return (
    <div>
      {findings.length > 0 && <table className="papers">
        <thead><tr><th scope="col">What papers found</th><th scope="col">Quote from the abstract</th></tr></thead>
        <tbody>{findings.map((f) => <tr key={f.number}><td>{f.claim} <Paper finding={f} /><span className="muted small">, {f.paper.journal}</span></td><td className="quote">“{f.quote}”</td></tr>)}</tbody>
      </table>}
      {unsettled && <p className="note">{unsettled}</p>}
      {terms}
    </div>
  );
}

const papersOf = (entries: Entry[]) => new Map(entries.flatMap(({ literature: l }) => (l?.state === "done" ? l.findings : [])).map((f) => [f.number, f]));

function Raw({ asked, busy, onRun }: { asked: Asked; busy: boolean; onRun(query: Query): void }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{open ? "Hide" : "Show"} query and responses</summary>
      <QueryEditor key={asked.search.number} query={asked.search.query} busy={busy} onRun={onRun} sites={asked.sites?.result.sites ?? []} />
    </details>
  );
}

export function Result({ entry, entries, first, busy, full, onAsk, onChange }: {
  entry: Entry; entries: Entry[]; first: boolean; busy: boolean; full: boolean; onAsk(text: string): void; onChange(query: Query, text: string): void;
}) {
  const { asked, answer } = entry;
  const [picked, setPicked] = useState<number>();
  // Until someone picks, show the newest change, then what the assistant suggests, then the first search.
  const changed = asked.findLast((a) => a.change);
  const chosen = asked.find((a) => a.search.number === picked) ?? changed ?? asked.find((a) => a.search.number === answer?.suggested) ?? asked[0];
  const done = asked.length > 0 && asked.every((a) => a.sites?.result.complete);
  const Title = first ? "h1" : "h2";

  /** A figure in the answer leads to the table row it came from. */
  const jump = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a.cite");
    const [, n] = /^#s(\d+)-/.exec(link?.getAttribute("href") ?? "") ?? [];
    if (n && asked.some((a) => a.search.number === Number(n))) setPicked(Number(n));
  };
  return (
    <article>
      <div className="body" onClick={jump}>
        <Title>{entry.title}</Title>
        <Step entry={entry} />
        {answer?.html && <Written className="answer" html={answer.html} />}
        {asked.length > 1 && chosen && <Compare entry={entry} chosen={chosen} onChoose={(a) => setPicked(a.search.number)} />}
        {chosen && <section>
          {asked.length > 1 && <h3>{nameOf(chosen, entry)}</h3>}
          <Hospitals asked={chosen} target={`s${chosen.search.number}`} />
          <Fields asked={chosen} busy={busy || full} onChange={(query, text) => { setPicked(undefined); onChange(query, text); }} />
          {chosen.sites?.breakdown && <Breakdown table={chosen.sites.breakdown} />}
        </section>}
        <Design entry={entry} cited={papersOf(entries)} />
        <Literature entry={entry} />
        {done && chosen && <Raw asked={chosen} busy={busy || full} onRun={(query) => { setPicked(undefined); onChange(query, "Your own query"); }} />}
        {answer && answer.next.length > 0 && <div className="next">{answer.next.map((text) => <button key={text} type="button" className="link" disabled={busy || full} onClick={() => onAsk(text)}>{text}</button>)}</div>}
      </div>
      {done && chosen && (chosen.sites?.result.total.sitesCounted ?? 0) > 0 && <RequestCard key={chosen.search.number} asked={chosen} />}
    </article>
  );
}
