import type { Query } from "@fbs/contracts";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { Asked, Entry } from "./conversation.ts";
import { baseOf, chosenIn, type Act } from "./lines.ts";
import { Icon } from "./icons.tsx";
import { Panel, type Tab } from "./panel.tsx";
import { Compare, Design, PageContext, Papers, Pieces, triedIn, Written } from "./pieces.tsx";
import { Steps } from "./steps.tsx";
import { within } from "../src/view.ts";
import { capital, countsPeople } from "./words.ts";

/** The query as its fields and values. Every optional one can be taken out without the assistant. */
function Fields({ asked, assumed, busy, onChange }: { asked: Asked; assumed: string[]; busy: boolean; onChange(query: Query, text: string): void }) {
  return (
    <table className="receipt"><tbody>
      {asked.search.fields.map(({ path, label, value, codes, without, swap }) => (
        <tr key={path}><th scope="row">{label}</th><td>{value}{codes && <span className="muted small"> {codes}</span>}</td><td>
          {swap && <button type="button" className="link" disabled={busy} onClick={() => onChange(swap.query, swap.label)}>{swap.label}</button>}
          {without && <button type="button" className="remove" title="Remove" aria-label={`Remove ${label}: ${value}`} disabled={busy} onClick={() => onChange(without.query, `Without ${label.toLowerCase()}`)}><Icon name="close" /></button>}
        </td></tr>
      ))}
      {assumed.map((text, i) => <tr key={text}><th scope="row">{i === 0 && "Assumed"}</th><td colSpan={2} className="assumed">{capital(text)}</td></tr>)}
    </tbody></table>
  );
}

/** Whether a hospital gave a count under a question. */
export const counts = (entry: Entry) => entry.asked.some((a) => a.sites?.result.total.sitesCounted);

export function Result({ entry, entries, acts, first, noted, busy, full, onAsk, onPick, onChange }: {
  entry: Entry; entries: Entry[]; acts: Act[]; first: boolean; /** Whether an earlier question already explained the counts. */ noted: boolean; busy: boolean; full: boolean;
  onAsk(text: string): void; onPick(search: number): void; onChange(query: Query, text: string): void;
}) {
  const { asked, answer, literature, direct, error, changing } = entry, failed = error ?? changing?.error;
  // The assistant's searches stay in its steps until the answer is there, so that nothing moves once it is on the page.
  const ready = direct || answer !== undefined || error !== undefined;
  const changes = asked.filter((a) => a.change), planned = asked.filter((a) => !a.change);
  const base = baseOf(entry), chosen = chosenIn(entry, acts);
  const named = asked.length > 1 || chosen !== base;
  const Title = first ? "h1" : "h2";
  const searches = new Map(entries.flatMap((e) => e.asked).map((a) => [a.search.number, a]));
  // A limit tried on the page shows its count there, so it needs no second table.
  const elsewhere = changes.filter((a) => !triedIn(entry, searches, a));
  const compared = elsewhere.length > 0 && base ? [base, ...elsewhere.slice(-4)].map((a) => a.search.number) : [];
  const page = {
    entry, busy: busy || full, chosen: chosen?.search.number, compared, onChoose: onPick, onChange, onAsk,
    searches,
    findings: new Map(entries.flatMap(({ literature: l }) => (l?.state === "done" ? l.findings : [])).map((f) => [f.number, f])),
  };

  const [at, setAt] = useState(0);
  // What a changed query found is in the first tab, which may be closed or out of sight.
  const table = useRef<HTMLDivElement>(null), had = useRef(elsewhere.length);
  useEffect(() => { if (elsewhere.length > had.current) { setAt(0); table.current?.scrollIntoView({ block: "nearest" }); } had.current = elsewhere.length; }, [elsewhere.length]);

  const pieces = entry.view?.pieces ?? [], choices = pieces.flatMap((p) => (p.type === "Design" ? p.props.choices : [])), papers = pieces.flatMap((p) => (p.type === "Papers" ? p.props.findings : []));
  const unsettled = literature && "unsettled" in literature && literature.unsettled;
  const found = elsewhere.length > 0 || (entry.view ? pieces.some((p) => !["Stack", "Columns", "Design", "Papers"].includes(p.type)) : planned.length > 0);
  const tabs: Tab[] = [
    ...(found ? [{ name: !chosen ? "Results" : countsPeople(chosen) ? "Patients" : "Specimens", content: <div className="stack">
      {compared.length > 0 && <div ref={table}><Compare numbers={compared} /></div>}
      <Pieces />
      {!noted && counts(entry) && <p className="small muted">≈ Hospitals add a little random noise to each count, then round it to the nearest 10.</p>}
    </div> }] : []),
    ...(choices.length > 0 ? [{ name: "Design", content: <Design choices={choices} /> }] : []),
    ...(chosen ? [{ name: "Criteria", content: <>
      {named && <h3>{chosen.change ?? chosen.search.label}</h3>}
      <Fields asked={chosen} assumed={[...new Set([...planned.filter((a) => a !== chosen && within(chosen.search.query, a.search.query)), chosen].flatMap((a) => a.search.assumed))]} busy={busy || full} onChange={onChange} />
    </> }] : []),
    ...(papers.length > 0 || unsettled ? [{ name: "Papers", content: <><Papers numbers={papers} />{unsettled && <p className="muted">{unsettled}</p>}</> }] : []),
  ];

  /** A figure in the answer leads to the figure on the page. */
  const jump = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a.cite");
    const [, n] = /^#s(\d+)-/.exec(link?.getAttribute("href") ?? "") ?? [];
    if (n) setAt(0);
    if (n && asked.some((a) => a.search.number === Number(n))) onPick(Number(n));
  };
  return (
    <article>
      <div className="body" onClick={jump}>
        <Title>{entry.title}</Title>
        <Steps entry={entry} busy={busy || full} onRun={(query) => onChange(query, "Your own query")} />
        {failed && <p className="failed" role="alert">{failed}</p>}
        {answer?.html && <Written className="answer" html={answer.html} />}
        {ready && tabs.length > 0 && <PageContext value={page}><Panel id={entry.key} tabs={tabs} at={at} onTab={setAt} /></PageContext>}
        {ready && literature?.state === "failed" && <p className="small muted">PubMed didn't answer, so this answer cites no papers.</p>}
        {changing && !changing.error && <p className="run">Asking the hospitals</p>}
      </div>
    </article>
  );
}
