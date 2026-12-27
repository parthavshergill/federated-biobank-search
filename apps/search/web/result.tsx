import type { Query } from "@fbs/contracts";
import { useState, type MouseEvent, type ReactNode } from "react";
import type { Asked, Entry } from "./conversation.ts";
import { Path } from "./path.tsx";
import { Compare, Funnel, PageContext, Pieces, triedIn, Written } from "./pieces.tsx";
import { QueryEditor } from "./query.tsx";
import { RequestCard } from "./request.tsx";
import { Steps } from "./steps.tsx";
import { funnel, within } from "../src/view.ts";
import { capital } from "./words.ts";

/** The query as its fields and values. Every optional one can be taken out without the assistant. */
function Fields({ asked, assumed, busy, onChange }: { asked: Asked; assumed: string[]; busy: boolean; onChange(query: Query, text: string): void }) {
  const act = (text: string, label: string, onClick: () => void) => <button type="button" className="link" aria-label={label} disabled={busy} onClick={onClick}>{text}</button>;
  return (
    <table className="receipt"><tbody>
      {asked.search.fields.map(({ path, value, without, swap }) => (
        <tr key={path}><th scope="row"><Path text={path} /></th><td>{value}</td><td>
          {swap && act(`Use ${swap.value}`, `Use ${swap.value}`, () => onChange(swap.query, `${path}: ${swap.value}`))}
          {without && act("Remove", `Remove ${without.path}`, () => onChange(without.query, `Without ${without.path}`))}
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

/** The searches a page names, in order. In a funnel the last one is where it leads. */
const restsOn = ({ view }: Entry) => (view?.pieces ?? []).flatMap(({ type, props }) => {
  const { search, searches = [] } = props as { search?: number; searches?: number[] };
  return search ? [search] : type === "Funnel" ? searches.toReversed() : searches;
});

export function Result({ entry, entries, first, busy, full, from, onAsk, onChange, onFunnel }: {
  entry: Entry; entries: Entry[]; first: boolean; busy: boolean; full: boolean; from?: string | undefined; onAsk(text: string): void; onChange(query: Query, text: string): void; onFunnel(asked: Asked): void;
}) {
  const { asked, answer, literature, direct, error, changing } = entry, failed = error ?? changing?.error;
  // The assistant's searches stay in its steps until the answer is there, so that nothing moves once it is on the page.
  const ready = direct || answer !== undefined || error !== undefined;
  const [picked, setPicked] = useState<number>();
  // Until someone picks, the fields and the card are for the newest change, then what the assistant suggests, then the first search.
  const changes = asked.filter((a) => a.change), planned = asked.filter((a) => !a.change);
  const counted = (n: number) => planned.find((a) => a.search.number === n && a.sites?.result.total.sitesCounted);
  const base = planned.find((a) => a.search.number === answer?.suggested) ?? restsOn(entry).map(counted).find(Boolean) ?? planned[0];
  // The card can only be for a search with a count, so it says when that isn't the one the page leads to.
  const leads = planned.find((a) => a.search.number === restsOn(entry)[0]), strictest = leads !== base && leads?.sites?.result.complete && !counted(leads.search.number) ? leads.search.label : undefined;
  const narrowed = [...entry.funnel].flatMap(([, steps]) => steps);
  const chosen = [...asked, ...narrowed].find((a) => a.search.number === picked) ?? changes.at(-1) ?? base;
  const done = asked.length > 0 && asked.every((a) => a.sites?.result.complete) && chosen?.sites?.result.complete;
  // A step picked in it keeps it open.
  const steps = chosen && [...entry.funnel].find(([n, all]) => n === chosen.search.number || all.includes(chosen))?.[1];
  const named = asked.length > 1 || chosen !== base;
  const Title = first ? "h1" : "h2";
  const change = (query: Query, text: string) => { setPicked(undefined); onChange(query, text); };
  const page = {
    entry, busy: busy || full, chosen: chosen?.search.number, onChoose: setPicked, onChange: change, onAsk,
    searches: new Map(entries.flatMap((e) => [...e.asked, ...[...e.funnel.values()].flat()]).map((a) => [a.search.number, a])),
    findings: new Map(entries.flatMap(({ literature: l }) => (l?.state === "done" ? l.findings : [])).map((f) => [f.number, f])),
  };

  // A limit tried on the page shows its count there, so it needs no second table.
  const elsewhere = changes.filter((a) => !triedIn(entry, page.searches, a));

  /** A figure in the answer leads to the figure on the page. */
  const jump = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a.cite");
    const [, n] = /^#s(\d+)-/.exec(link?.getAttribute("href") ?? "") ?? [];
    if (n && asked.some((a) => a.search.number === Number(n))) setPicked(Number(n));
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
          {asked.some((a) => a.sites?.result.total.sitesCounted) && <p className="small muted">≈ Hospitals add a little random noise to each count, then round it to the nearest 10. A change of 10 patients may be noise alone. We count only the specimens this search asks each patient for, so a hospital may hold more.</p>}
          {named && <h3>{chosen.change ?? chosen.search.label}</h3>}
          <Fields asked={chosen} assumed={[...new Set([...planned.filter((a) => a !== chosen && within(chosen.search.query, a.search.query)), chosen].flatMap((a) => a.search.assumed))]} busy={busy || full} onChange={change} />
          {steps ? <div><h3>Funnel</h3><Funnel numbers={steps.map((a) => a.search.number)} /></div>
            : done && funnel(chosen.search.query).length > 1 && <button type="button" className="plain" disabled={busy || full} onClick={() => onFunnel(chosen)}>Funnel</button>}
        </section>}
        {literature && (literature.state === "failed" || ("unsettled" in literature && literature.unsettled)) && <div className="small muted">
          {"unsettled" in literature && literature.unsettled && <p>{literature.unsettled}</p>}
          {literature.state === "failed" && <p>PubMed didn't answer, so this answer cites no papers.</p>}
        </div>}
        {done && chosen && <Raw asked={chosen} busy={busy || full} onRun={(query) => change(query, "Your own query")} />}
        </PageContext>}
        {changing && !changing.error && !steps && <p className="run">Asking the hospitals</p>}
        {answer && answer.next.length > 0 && <div className="next">{answer.next.map((text) => <button key={text} type="button" className="link" disabled={busy || full} onClick={() => onAsk(text)}>{text}</button>)}</div>}
      </div>
      {ready && done && chosen && (chosen.sites?.result.total.sitesCounted ?? 0) > 0 && <RequestCard key={chosen.search.number} asked={chosen} from={from} name={named ? chosen.change ?? chosen.search.label : undefined} uncounted={chosen === base ? strictest : undefined} need={chosen.search.need ?? (chosen.change ? base?.search.need ?? null : null)} />}
    </article>
  );
}
