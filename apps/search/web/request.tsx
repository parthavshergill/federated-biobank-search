import { useEffect, useRef, useState } from "react";
import { allocate, bill, costText, sameAddOn, type Charge, type Line } from "../src/order.ts";
import type { Asked } from "./conversation.ts";
import type { Requested } from "./lines.ts";
import { number, usd, type Site } from "./words.ts";

type Answered = Extract<Site, { status: "answered" }>;
const addOnKey = ({ siteId, id }: { siteId: string | null; id: string }) => `${siteId ?? ""}/${id}`;
const nameOf = ({ search, change }: Asked) => change ?? search.label;
const gives = ({ search }: Asked) => {
  const each = search.perPatient;
  return each === null ? undefined : `Each patient gives ${each === 1 ? "one specimen" : each === search.query.specimenGroups.length ? "one of each specimen" : `${each} specimens`}`;
};

const Charges = ({ charges }: { charges: Charge[] }) => charges.map((c) => (
  <tr key={c.name}><td>{c.name}{c.math && <div className="muted small">{c.math}</div>}{c.unpriced.length > 0 && c.usd > 0 && <div className="muted small">{c.unpriced.join(", ")}: ask the hospital</div>}</td><td className="num">{c.usd === 0 && c.unpriced.length > 0 ? "Ask the hospital" : usd(c.usd)}</td></tr>
));

/** One request for the whole conversation, with a line for each group of patients. */
export function RequestCard({ lines: wanted, onRemove }: { lines: Requested[]; onRemove(asked: Asked): void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<{ saving?: boolean; problem?: string; reference?: string; saved?: string }>({});
  const card = useRef<HTMLElement>(null);

  const several = wanted.length > 1;
  const lines = wanted.map(({ asked, want }) => {
    const { result, rows } = asked.sites!, sites = result.sites.filter((s): s is Answered => s.status === "answered").map((s) => ({ ...s, offer: rows.find((r) => r.siteId === s.siteId)?.offer }));
    // What someone typed holds until the assistant or a pick asks for something else.
    const start = allocate(sites, want), key = (siteId: string) => `${asked.search.number} ${JSON.stringify(want)} ${siteId}`;
    const filled = sites.map((s) => ({ ...s, key: key(s.siteId), text: typed[key(s.siteId)] ?? String(start[s.siteId]) }))
      .map((s) => ({ ...s, has: s.patients, patients: Math.max(0, Math.min(s.patients, Math.floor(Number(s.text) || 0))) }));
    return { asked, want, sites: filled, addOns: asked.search.addOns, people: filled.reduce((sum, s) => sum + s.patients, 0), found: Object.values(start).reduce((sum, n) => sum + n, 0) };
  });
  const inUse = (siteId: string | null) => lines.some((l) => l.sites.some((s) => (siteId === null || s.siteId === siteId) && s.patients > 0));
  const offers = lines.flatMap((l) => l.addOns.filter((a) => a.siteId === null || l.sites.some((s) => s.siteId === a.siteId))).filter((a, i, all) => all.findIndex((b) => sameAddOn(a, b)) === i);
  const chosen = offers.filter((a) => picked.has(addOnKey(a)) && inUse(a.siteId));
  const cost = bill(lines satisfies Line[], chosen), everyone = lines.reduce((sum, l) => sum + l.people, 0);
  const body = JSON.stringify({
    lines: lines.filter((l) => l.people > 0).map(({ asked: { search }, sites }) => ({ queryId: search.id, query: search.query, sites: sites.filter((s) => s.patients > 0).map(({ siteId, patients }) => ({ siteId, patients })) })),
    addOns: chosen.map(({ siteId, id }) => ({ siteId, id })),
  });
  // A receipt stands only for what was saved.
  const receipt = state.saved === body;
  useEffect(() => { if (receipt) card.current?.scrollIntoView({ block: "nearest" }); }, [receipt]);

  async function save() {
    setState({ ...state, saving: true });
    const res = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...JSON.parse(body) as object, reference: state.reference }) }).catch(() => undefined);
    const said = (await res?.json().catch(() => undefined)) as { reference: string; error?: unknown } | undefined;
    if (res?.ok && said) setState({ reference: said.reference, saved: body });
    else setState({ ...(state.reference && { reference: state.reference }), problem: typeof said?.error === "string" && res?.status !== 500 ? said.error : "We couldn't save the request. Please try again." });
  }

  const total = (
    <table className="total"><tbody><tr><td>Total{cost.unpriced.length > 0 && cost.usd > 0 && <div className="muted small">{costText({ usd: 0, unpriced: cost.unpriced }).replace(/^n/, "N")}</div>}</td><td className="num">{cost.usd === 0 && cost.unpriced.length > 0 ? "Ask the hospital" : usd(cost.usd)}</td></tr></tbody></table>
  );
  const costs = (
    <table>
      <thead><tr><th scope="col" colSpan={2}>Cost</th></tr></thead>
      {cost.lines.map((charges, i) => charges.length > 0 && <tbody key={lines[i]!.asked.search.number}>
        {several && <tr><td colSpan={2} className="group">{nameOf(lines[i]!.asked)}</td></tr>}
        <Charges charges={charges} />
      </tbody>)}
      {cost.addOns.length > 0 && <tbody><Charges charges={cost.addOns} /></tbody>}
    </table>
  );

  if (receipt) {
    return (
      <aside ref={card} aria-label="Specimen request">
        <p>We saved your request as <strong className="nowrap">{state.reference}</strong>.</p>
        {lines.filter((l) => l.people > 0).map(({ asked, people }) => <p key={asked.search.number}><strong>{nameOf(asked) || "Your own query"}</strong><br />{number(people)} {people === 1 ? "patient" : "patients"}. {gives(asked)}{gives(asked) && "."}</p>)}
        {costs}{total}
        <p className="small muted">No hospital has seen it yet, and we haven't ordered or charged anything. Each hospital has to approve a request before it ships.</p>
        <details><summary>Conditions</summary>
          {lines.filter((l) => l.people > 0).map(({ asked: { search } }) => <table key={search.number}><tbody>{search.fields.map(({ path, label, value }) => <tr key={path}><td className="muted small">{label}</td><td>{value}</td></tr>)}</tbody></table>)}
        </details>
        <button type="button" className="link" onClick={() => setState({ reference: state.reference! })}>Edit</button>
      </aside>
    );
  }
  return (
    <aside ref={card} aria-label="Specimen request">
      {lines.map(({ asked, want, sites, found }) => (
        <section key={asked.search.number} className="line">
          <div className="top">{nameOf(asked) && <h3>{nameOf(asked)}</h3>}{several && <button type="button" className="link small" aria-label={`Remove ${nameOf(asked)}`} onClick={() => onRemove(asked)}>Remove</button>}</div>
          {gives(asked) && <p className="small muted">{gives(asked)}</p>}
          <table>
            <thead><tr><th scope="col">Hospital</th><th scope="col" className="num">Patients</th></tr></thead>
            <tbody>{sites.map((s) => (
              <tr key={s.siteId}><td>{s.name}</td><td className="num"><input type="number" min={0} max={s.has} step={10} aria-label={`Patients from ${s.name}`} value={s.text} onChange={(e) => setTyped({ ...typed, [s.key]: e.target.value })} />{Number(s.text) > s.has && <div className="small failed">Has ≈{number(s.has)}</div>}</td></tr>
            ))}</tbody>
          </table>
          {typeof want.patients === "number" && found < want.patients && <p className="small">{want.hospitals.length > 0 ? "The hospitals you chose have" : "The hospitals have"} {number(found)} of the {number(want.patients)} patients you asked for.</p>}
        </section>
      ))}
      {offers.length > 0 && <table>
        <thead><tr><th scope="col">Add-ons</th></tr></thead>
        <tbody>{offers.map((a) => {
          const key = addOnKey(a);
          return (
            <tr key={key}><td><label className="add" title={a.description}>
              <input type="checkbox" checked={picked.has(key)} disabled={!inUse(a.siteId)} onChange={(e) => setPicked(e.target.checked ? new Set([...picked, key]) : new Set([...picked].filter((k) => k !== key)))} />
              <span>{a.name}{a.siteId && <span className="muted small"><br />From {a.offeredBy}</span>}</span>
              <span className="muted small">{usd(a.priceUsd)} per {a.per}</span>
            </label></td></tr>
          );
        })}</tbody>
      </table>}
      {costs}
      <div className="finish">
        {total}
        <button type="button" className="main" disabled={everyone === 0 || state.saving} onClick={() => void save()}>Save</button>
        {state.problem && <p className="failed small" role="alert">{state.problem}</p>}
        <p className="small muted">{state.reference ? `This updates ${state.reference}. ` : ""}We won't order or charge anything yet.</p>
      </div>
    </aside>
  );
}
