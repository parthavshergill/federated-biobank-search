import { useEffect, useRef, useState } from "react";
import type { Asked } from "./conversation.ts";
import { Path } from "./path.tsx";
import { number, usd, type Site } from "./words.ts";

type Answered = Extract<Site, { status: "answered" }>;
interface Line { name: string; math?: string; /** Missing if the hospital publishes no price, or the number of specimens isn't known. */ usd?: number }

const addOnKey = ({ siteId, id }: { siteId: string | null; id: string }) => `${siteId ?? ""}/${id}`;
const times = (people: number, each: number, price: number) => `${number(people)} ${people === 1 ? "patient" : "patients"}${each > 1 ? ` × ${each}` : ""} × ${usd(price)}`;

function Cost({ lines, total }: { lines: Line[]; total: number | null }) {
  const price = (n: number | null | undefined) => (n === undefined || n === null ? "Ask the hospital" : usd(n));
  return (
    <table>
      <thead><tr><th scope="col" colSpan={2}>Cost</th></tr></thead>
      <tbody>{lines.map((l) => <tr key={l.name}><td>{l.name}{l.math && <div className="muted small">{l.math}</div>}</td><td className="num">{price(l.usd)}</td></tr>)}</tbody>
      <tfoot><tr><td>Total</td><td className="num">{price(total)}</td></tr></tfoot>
    </table>
  );
}

/** Asks for a number of patients from each hospital, starting from how many the researcher said they need. */
export function RequestCard({ asked: { search, sites }, need, name, uncounted, from }: { asked: Asked; need: Asked["search"]["need"]; /** The search, when the page has several. */ name?: string | undefined; /** The search the page leads to, if no hospital counted it. */ uncounted?: string | undefined; /** The hospital to fill the request from first. */ from?: string | undefined }) {
  const { result, rows } = sites!;
  const groups = search.query.specimenGroups, each = search.perPatient;
  const given = result.sites.filter((s): s is Answered => s.status === "answered").map((s) => ({ ...s, offer: rows.find((r) => r.siteId === s.siteId)?.offer }));
  // Someone who needs tubes needs only as many patients as give them.
  const wanted = need && Math.ceil(need.of === "specimens" && each ? need.count / each : need.count);
  const [people, setPeople] = useState<Record<string, string>>(() => {
    let left = wanted ?? 100;
    return Object.fromEntries(given.toSorted((a, b) => Number(b.siteId === from) - Number(a.siteId === from)).map(({ siteId, patients }) => {
      const some = Math.min(left, patients);
      left -= some;
      return [siteId, String(some)];
    }));
  });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<{ saving?: boolean; problem?: string; saved?: { reference: string; estimateUsd: number | null } }>({});
  const card = useRef<HTMLElement>(null);
  useEffect(() => { if (state.saved) card.current?.scrollIntoView({ block: "start" }); }, [state.saved]);

  const count = ({ siteId, patients }: { siteId: string; patients: number }) => Math.max(0, Math.min(patients, Math.floor(Number(people[siteId]) || 0)));
  const everyone = given.reduce((sum, g) => sum + count(g), 0);
  const forAddOn = (siteId: string | null) => (siteId ? count(given.find((g) => g.siteId === siteId)!) : everyone);
  const offers = search.addOns.filter((a) => !a.siteId || given.some((g) => g.siteId === a.siteId));
  const chosen = offers.filter((a) => picked.has(addOnKey(a)) && forAddOn(a.siteId) > 0);

  const lines: Line[] = [
    ...given.filter((g) => count(g) > 0).map((g) => {
      const { prices = [], perPatientUsd = null } = g.offer ?? {};
      if (perPatientUsd === null) return { name: g.name };
      const flat = prices.every((p) => p.per === "specimen" && p.priceUsd === prices[0]!.priceUsd);
      return { name: g.name, math: flat && each ? times(count(g), each, prices[0]!.priceUsd) : times(count(g), 1, perPatientUsd), usd: perPatientUsd * count(g) };
    }),
    ...chosen.map((a) => (a.per === "order" ? { name: a.name, usd: a.priceUsd } : a.perPatient === null ? { name: a.name } : { name: a.name, math: times(forAddOn(a.siteId), a.perPatient, a.priceUsd), usd: a.priceUsd * a.perPatient * forAddOn(a.siteId) })),
  ];
  const total = lines.some((l) => l.usd === undefined) ? null : lines.reduce((sum, l) => sum + l.usd!, 0);

  async function save() {
    setState({ saving: true });
    const res = await fetch("/api/requests", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        queryId: search.id, query: search.query, sites: given.filter((g) => count(g) > 0).map((g) => ({ siteId: g.siteId, patients: count(g) })), addOns: chosen.map(({ siteId, id }) => ({ siteId, id })),
      }),
    }).catch(() => undefined);
    const said = (await res?.json().catch(() => undefined)) as { reference: string; estimateUsd: number | null; error?: unknown } | undefined;
    if (res?.ok && said) setState({ saved: said });
    else setState({ problem: typeof said?.error === "string" && res?.status !== 500 ? said.error : "We couldn't save the request. Please try again." });
  }

  if (state.saved) {
    return (
      <aside ref={card} aria-label="Specimen request">
        <p>We saved your request as <strong className="nowrap">{state.saved.reference}</strong>.</p>
        <table>
          <tbody>{search.fields.map(({ path, value }) => <tr key={path}><td><span className="muted small"><Path text={path} /></span><br />{value}</td></tr>)}</tbody>
        </table>
        <Cost lines={lines} total={state.saved.estimateUsd} />
        <p className="small muted">We haven't ordered or charged anything.</p>
        <button type="button" className="link" onClick={() => setState({})}>Change and save again</button>
      </aside>
    );
  }
  return (
    <aside ref={card} aria-label="Specimen request">
      {name && <h3>{name}</h3>}
      {uncounted && <p className="small">No hospital gave a count for “{uncounted}”, so you can't request it here.</p>}
      {each && <p>Each patient gives {each === 1 ? "one specimen" : each === groups.length ? "one of each specimen" : `${each} specimens`}</p>}
      <table>
        <thead><tr><th scope="col">Hospital</th><th scope="col" className="num">Patients</th></tr></thead>
        <tbody>{given.map((g) => (
          <tr key={g.siteId}><td>{g.name}</td><td className="num"><input type="number" min={0} max={g.patients} step={10} aria-label={`Patients from ${g.name}`} value={people[g.siteId]} onChange={(e) => setPeople({ ...people, [g.siteId]: e.target.value })} />{Number(people[g.siteId]) > g.patients && <div className="small failed">Has ≈{number(g.patients)}</div>}</td></tr>
        ))}</tbody>
      </table>
      {wanted && everyone < wanted && <p className="small">This requests {number(everyone)} of the {number(wanted)} patients you need.</p>}
      {offers.length > 0 && <table>
        <thead><tr><th scope="col">Add-ons</th></tr></thead>
        <tbody>{offers.map((a) => {
          const key = addOnKey(a);
          return (
            <tr key={key}><td><label className="add" title={a.description}>
              <input type="checkbox" checked={picked.has(key)} disabled={forAddOn(a.siteId) === 0} onChange={(e) => setPicked(e.target.checked ? new Set([...picked, key]) : new Set([...picked].filter((k) => k !== key)))} />
              <span>{a.name}{a.siteId && given.length > 1 && <span className="muted small"><br />From {a.offeredBy}</span>}</span>
              <span className="muted small">{usd(a.priceUsd)} per {a.per}</span>
            </label></td></tr>
          );
        })}</tbody>
      </table>}
      <Cost lines={lines} total={total} />
      <button type="button" className="main" disabled={everyone === 0 || state.saving} onClick={() => void save()}>Save request</button>
      {state.problem && <p className="failed small" role="alert">{state.problem}</p>}
      <p className="small muted">We won't order or charge anything yet.</p>
    </aside>
  );
}
