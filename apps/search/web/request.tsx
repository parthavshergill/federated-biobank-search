import { useEffect, useRef, useState, type RefObject } from "react";
import { allocate, applies, bill, choices, missing, type Charge, type Line, type AddOnPick } from "../src/order.ts";
import type { Card } from "../src/agent.ts";
import type { Asked } from "./conversation.ts";
import { Icon } from "./icons.tsx";
import type { addOnsOf, Requested } from "./lines.ts";
import { number, usd, type Site } from "./words.ts";

type Answered = Extract<Site, { status: "answered" }>;
const keyOf = ({ siteId, id, specimen }: AddOnPick) => `${siteId ?? ""}/${id}/${specimen ?? ""}`;
const nameOf = ({ search, change }: Asked) => change ?? search.label;
const gives = ({ search }: Asked) => {
  const each = search.perPatient;
  return each === null ? undefined : `Each patient gives ${each === 1 ? "one specimen" : each === search.query.specimenGroups.length ? "one of each specimen" : `${each} specimens`}`;
};

const Charges = ({ charges }: { charges: Charge[] }) => charges.map((c) => (
  <tr key={c.name}><td>{c.name}{c.math && <div className="muted small">{c.math}</div>}{c.unpriced.length > 0 && c.usd > 0 && <div className="muted small">{c.unpriced.join(", ")}: ask the hospital</div>}</td><td className="num">{c.usd === 0 && c.unpriced.length > 0 ? "Ask the hospital" : usd(c.usd)}</td></tr>
));

/** One request for the whole conversation, with a line for each group of patients. */
export function RequestCard({ lines: wanted, given, holds, onRemove }: { lines: Requested[]; given: ReturnType<typeof addOnsOf>; /** Kept up to date with what the card holds, so that the next question can tell the assistant. */ holds: RefObject<Card | undefined>; onRemove(asked: Asked): void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  // What someone ticked holds until the assistant puts other add-ons in.
  const [ticked, setTicked] = useState<{ of: string; keys: string[] }>({ of: "", keys: [] }), picked = ticked.of === given.of ? ticked.keys : given.picks.map(keyOf);
  const [state, setState] = useState<{ saving?: boolean; problem?: string; reference?: string; saved?: string }>({});
  const card = useRef<HTMLElement>(null);

  const several = wanted.length > 1;
  const lines = wanted.map(({ asked, want, from }) => {
    const { result, rows } = asked.sites!, sites = result.sites.filter((s): s is Answered => s.status === "answered").map((s) => ({ ...s, offer: rows.find((r) => r.siteId === s.siteId)?.offer }));
    // What someone typed holds until the assistant or a pick asks for something else.
    const start = allocate(sites, want), key = (siteId: string) => `${asked.search.number} ${from} ${JSON.stringify(want)} ${siteId}`;
    const filled = sites.map((s) => ({ ...s, key: key(s.siteId), text: typed[key(s.siteId)] ?? String(start[s.siteId]) }))
      .map((s) => ({ ...s, has: s.patients, patients: Math.max(0, Math.min(s.patients, Math.floor(Number(s.text) || 0))) }));
    return { asked, want, sites: filled, addOns: asked.search.addOns, people: filled.reduce((sum, s) => sum + s.patients, 0), found: Object.values(start).reduce((sum, n) => sum + n, 0) };
  });
  const offers = choices(lines), chosen = offers.map((o) => o.pick).filter((p) => picked.includes(keyOf(p)) && applies(lines, p));
  const cost = bill(lines satisfies Line[], chosen), everyone = lines.reduce((sum, l) => sum + l.people, 0);
  const body = JSON.stringify({
    lines: lines.filter((l) => l.people > 0).map(({ asked: { search }, sites }) => ({ queryId: search.id, query: search.query, sites: sites.filter((s) => s.patients > 0).map(({ siteId, patients }) => ({ siteId, patients })) })),
    addOns: chosen,
  });
  // A receipt stands only for what was saved.
  const receipt = state.saved === body;
  useEffect(() => {
    holds.current = {
      lines: lines.map((l) => ({ search: l.asked.search.number, sites: Object.fromEntries(l.sites.map((s) => [s.siteId, s.patients])) })),
      addOns: chosen, ...(state.reference && { reference: state.reference }), saved: receipt,
    };
    return () => { holds.current = undefined; };
  });
  useEffect(() => { if (receipt) card.current?.scrollIntoView({ block: "nearest" }); }, [receipt]);

  async function save() {
    setState({ ...state, saving: true });
    const res = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...JSON.parse(body) as object, reference: state.reference }) }).catch(() => undefined);
    const said = (await res?.json().catch(() => undefined)) as { reference: string; error?: unknown } | undefined;
    if (res?.ok && said) setState({ reference: said.reference, saved: body });
    else setState({ ...(state.reference && { reference: state.reference }), problem: typeof said?.error === "string" && res?.status !== 500 ? said.error : "We couldn't save the request. Please try again." });
  }

  /** The total, which opens to what it is made of. */
  const total = (open: boolean) => (
    <details className="total" open={open}>
      <summary><span>Total<Icon name="chevron" /></span><b>{cost.usd === 0 && cost.unpriced.length > 0 ? "Ask the hospital" : usd(cost.usd)}</b></summary>
      <table>
        {cost.lines.map((charges, i) => charges.length > 0 && <tbody key={lines[i]!.asked.search.number}>
          {several && <tr><td colSpan={2} className="group">{nameOf(lines[i]!.asked)}</td></tr>}
          <Charges charges={charges} />
        </tbody>)}
        {cost.addOns.length > 0 && <tbody><Charges charges={cost.addOns} /></tbody>}
      </table>
    </details>
  );
  const gap = cost.unpriced.length > 0 && cost.usd > 0 && <p className="muted small">No listed price for {missing(cost)}</p>;

  if (receipt) {
    return (
      <aside ref={card} aria-label="Specimen request">
        <p>We saved your request as <strong className="nowrap">{state.reference}</strong>.</p>
        {lines.filter((l) => l.people > 0).map(({ asked, people }) => <p key={asked.search.number}><strong>{nameOf(asked) || "Your own query"}</strong><br />{number(people)} {people === 1 ? "patient" : "patients"}. {asked.search.perPatient !== 1 && gives(asked) && `${gives(asked)}.`}</p>)}
        {total(true)}{gap}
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
          <table>
            <thead><tr>
              <th scope="col">{nameOf(asked) || "Hospital"}{several && <> <button type="button" className="link small" aria-label={`Remove ${nameOf(asked)}`} onClick={() => onRemove(asked)}>Remove</button></>}</th>
              <th scope="col" className="num">Patients</th>
            </tr></thead>
            <tbody>{sites.map((s) => (
              <tr key={s.siteId}><td>{s.name}</td><td className="num"><input type="number" min={0} max={s.has} step={10} aria-label={`Patients from ${s.name}`} value={s.text} onChange={(e) => setTyped({ ...typed, [s.key]: e.target.value })} />{Number(s.text) > s.has && <div className="small failed">Has ≈{number(s.has)}</div>}</td></tr>
            ))}</tbody>
          </table>
          {gives(asked) && asked.search.perPatient !== 1 && <p className="small muted">{gives(asked)}</p>}
          {typeof want.patients === "number" && found < want.patients && <p className="small">{want.hospitals.length > 0 ? "The hospitals you chose have" : "The hospitals have"} {number(found)} of the {number(want.patients)} patients you asked for.</p>}
        </section>
      ))}
      {offers.length > 0 && <details className="addons"><summary><b>Add-ons</b><span className="muted">{chosen.length > 0 && `${chosen.length} of ${offers.length}`}<Icon name="chevron" /></span></summary><table>
        <tbody>{offers.filter((o, i) => offers.findIndex((p) => p.addOn === o.addOn) === i).map(({ addOn, several }) => {
          const about = <span>{addOn.name}<span className="muted small"><br />{usd(addOn.priceUsd)} per {addOn.per}{addOn.siteId && <><br />From {addOn.offeredBy}</>}</span></span>;
          const ticks = offers.filter((o) => o.addOn === addOn).map(({ pick }) => (
            <label key={keyOf(pick)} className="add">
              <input type="checkbox" checked={picked.includes(keyOf(pick))} disabled={!applies(lines, pick)} aria-label={several ? `${addOn.name}, ${pick.specimen}` : undefined}
                onChange={(e) => setTicked({ of: given.of, keys: e.target.checked ? [...picked, keyOf(pick)] : picked.filter((k) => k !== keyOf(pick)) })} />
              {several ? <span>{pick.specimen}</span> : about}
            </label>
          ));
          return <tr key={`${addOn.siteId ?? ""}/${addOn.id}`}><td title={addOn.description}>{several && <div className="add">{about}</div>}{ticks}</td></tr>;
        })}</tbody>
      </table></details>}
      <div className="finish">
        {total(false)}{gap}
        <button type="button" className="main" disabled={everyone === 0 || state.saving} onClick={() => void save()}>Save</button>
        {state.problem && <p className="failed small" role="alert">{state.problem}</p>}
        <p className="small muted">{state.reference ? `This updates ${state.reference}. ` : ""}We won't order or charge anything yet.</p>
      </div>
    </aside>
  );
}
