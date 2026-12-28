import type { Query } from "@fbs/contracts";
import type { MouseEvent, ReactNode } from "react";
import type { Asked, Entry } from "./conversation.ts";
import { askedIn, baseOf, chosenIn, type Act } from "./lines.ts";
import { Compare, Funnel, PageContext, Pieces, triedIn, Written } from "./pieces.tsx";
import { QueryEditor } from "./query.tsx";
import { Steps } from "./steps.tsx";
import { funnel, within } from "../src/view.ts";
import { capital } from "./words.ts";

/** The query as its fields and values. Every optional one can be taken out without the assistant. */
function Fields({ asked, assumed, busy, onChange }: { asked: Asked; assumed: string[]; busy: boolean; onChange(query: Query, text: string): void }) {
  const act = (text: string, label: string, onClick: () => void) => <button type="button" className="link" aria-label={label} disabled={busy} onClick={onClick}>{text}</button>;
  return (
    <table className="receipt"><tbody>
      {asked.search.fields.map(({ path, label, value, codes, without, swap }) => (
        <tr key={path}><th scope="row">{label}</th><td>{value}{codes && <span className="muted small"> {codes}</span>}</td><td>
          {swap && act(swap.label, swap.label, () => onChange(swap.query, swap.label))}
          {without && act("Remove", `Remove ${label}: ${value}`, () => onChange(without.query, `Without ${label.toLowerCase()}`))}
        </td></tr>
      ))}
      {assumed.map((text, i) => <tr key={text}><th scope="row">{i === 0 && "Assumed"}</th><td colSpan={2} className="assumed">{capital(text)}</td></tr>)}
    </tbody></table>
  );
}

function Raw({ asked, busy, onRun }: { asked: Asked; busy: boolean; onRun(query: Query): void }): ReactNode {
  return (
    <details>
      <summary>Query</summary>
      <QueryEditor key={asked.search.number} query={asked.search.query} busy={busy} onRun={onRun} sites={asked.sites?.result.sites ?? []} />
    </details>
  );
}

/** Whether a hospital gave a count under a question. */
export const counts = (entry: Entry) => entry.asked.some((a) => a.sites?.result.total.sitesCounted);

export function Result({ entry, entries, acts, first, noted, busy, full, onAsk, onPick, onChange, onFunnel }: {
  entry: Entry; entries: Entry[]; acts: Act[]; first: boolean; /** Whether an earlier question already explained the counts. */ noted: boolean; busy: boolean; full: boolean;
  onAsk(text: string): void; onPick(search: number): void; onChange(query: Query, text: string): void; onFunnel(asked: Asked): void;
}) {
  const { asked, answer, literature, direct, error, changing } = entry, failed = error ?? changing?.error;
  // The assistant's searches stay in its steps until the answer is there, so that nothing moves once it is on the page.
  const ready = direct || answer !== undefined || error !== undefined;
  const changes = asked.filter((a) => a.change), planned = asked.filter((a) => !a.change);
  const base = baseOf(entry), chosen = chosenIn(entry, acts);
  const done = asked.length > 0 && asked.every((a) => a.sites?.result.complete) && chosen?.sites?.result.complete;
  // A step picked in it keeps it open.
  const steps = chosen && [...entry.funnel].find(([n, all]) => n === chosen.search.number || all.includes(chosen))?.[1];
  const named = asked.length > 1 || chosen !== base;
  const Title = first ? "h1" : "h2";
  const page = {
    entry, busy: busy || full, chosen: chosen?.search.number, onChoose: onPick, onChange, onAsk,
    searches: new Map(entries.flatMap(askedIn).map((a) => [a.search.number, a])),
    findings: new Map(entries.flatMap(({ literature: l }) => (l?.state === "done" ? l.findings : [])).map((f) => [f.number, f])),
  };

  // A limit tried on the page shows its count there, so it needs no second table.
  const elsewhere = changes.filter((a) => !triedIn(entry, page.searches, a));

  /** A figure in the answer leads to the figure on the page. */
  const jump = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a.cite");
    const [, n] = /^#s(\d+)-/.exec(link?.getAttribute("href") ?? "") ?? [];
    if (n && asked.some((a) => a.search.number === Number(n))) onPick(Number(n));
  };
  return (
    <article>
      <div className="body" onClick={jump}>
        <Title>{entry.title}</Title>
        {!direct && <Steps entry={entry} />}
        {failed && <p className="failed" role="alert">{failed}</p>}
        {answer?.html && <Written className="answer" html={answer.html} />}
        {ready && <PageContext value={page}>
        <Pieces />
        {elsewhere.length > 0 && base && <Compare numbers={[base, ...elsewhere.slice(-4)].map((a) => a.search.number)} />}
        {chosen && <section>
          {!noted && counts(entry) && <p className="small muted">≈ Hospitals add a little random noise to each count, then round it to the nearest 10. A change of 10 patients may be noise alone. We count only the specimens this search asks each patient for, so a hospital may hold more.</p>}
          {named && <h3>{chosen.change ?? chosen.search.label}</h3>}
          <Fields asked={chosen} assumed={[...new Set([...planned.filter((a) => a !== chosen && within(chosen.search.query, a.search.query)), chosen].flatMap((a) => a.search.assumed))]} busy={busy || full} onChange={onChange} />
          {steps ? <div><h3>Funnel</h3><Funnel numbers={steps.map((a) => a.search.number)} /></div>
            : done && funnel(chosen.search.query).length > 1 && <button type="button" className="plain" disabled={busy || full} onClick={() => onFunnel(chosen)}>Funnel</button>}
        </section>}
        {literature && (literature.state === "failed" || ("unsettled" in literature && literature.unsettled)) && <div className="small muted">
          {"unsettled" in literature && literature.unsettled && <p>{literature.unsettled}</p>}
          {literature.state === "failed" && <p>PubMed didn't answer, so this answer cites no papers.</p>}
        </div>}
        {done && chosen && <Raw asked={chosen} busy={busy || full} onRun={(query) => onChange(query, "Your own query")} />}
        </PageContext>}
        {changing && !changing.error && !steps && <p className="run">Asking the hospitals</p>}
        {answer && answer.next.length > 0 && <div className="next">{answer.next.map((text) => <button key={text} type="button" className="link" disabled={busy || full} onClick={() => onAsk(text)}>{text}</button>)}</div>}
      </div>
    </article>
  );
}
