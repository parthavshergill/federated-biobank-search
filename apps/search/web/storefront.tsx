import type { Service } from "@fbs/contracts";
import { useState } from "react";
import type { Biobank, Catalog } from "../src/catalog.ts";
import { Bar, width } from "./bars.tsx";
import { Panel, type Tab } from "./panel.tsx";
import { addressOf, amount, arrival, choices, inStock, least, lots, recordKey, requestLink, useAddress, useKey, useName, type Held } from "./stock.ts";
import { capital, number, usd } from "./words.ts";

const CHOICE = ["use", "specimen", "record"] as const;
const month = (date: string) => new Date(date).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const degrees = (t: number) => `${t < 0 ? "−" : ""}${Math.abs(t)} °C`;

/** One word, and what its figures are if that isn't plain. */
const Head = ({ name, note }: { name: string; note?: string }) => <h3>{name}{note && <span className="muted">{note}</span>}</h3>;

const SHOWN = 15;

/** Rows that can be picked, each with its share of the largest. A long list starts with its first rows and the picked one. */
function Picks({ rows, on, onPick }: { rows: { key: string; name: string; held: Held }[]; on: string; onPick(key: string): void }) {
  const [open, setOpen] = useState(false);
  const most = Math.max(...rows.map((r) => least(r.held)));
  const shown = open ? rows : rows.filter((r, i) => i < SHOWN || r.key === on);
  return <>{shown.map((r) => (
    <button key={r.key} type="button" className="pick row" aria-pressed={r.key === on} onClick={() => onPick(r.key)}>
      <span>{r.name}</span><span className="num">{amount(r.held)}</span><Bar n={least(r.held)} of={most} />
    </button>
  ))}{shown.length < rows.length && <button type="button" className="link all" onClick={() => setOpen(true)}>All {rows.length}</button>}</>;
}

function Histogram({ groups, values, label }: { groups: string[]; values: (number | null)[]; label: string }) {
  const most = Math.max(...values.map((v) => v ?? 0));
  const said = groups.map((g, i) => `${g}: ${values[i] === null ? "too few to show" : number(values[i]!)}`);
  return (
    <>
      <div className="histogram" role="img" aria-label={`${label}. ${said.join(", ")}`}>{groups.map((g, i) => <span key={g} title={said[i]}><i style={{ height: width(values[i] ?? 0, most) }} /></span>)}</div>
      <div className="axis"><span>{groups[0]}</span><span>{groups.at(-1)}</span></div>
    </>
  );
}

/** One line per way of handling, over the temperatures that this biobank uses. */
function ColdChain({ chain, names }: { chain: Service["coldChain"]; names: Catalog["names"] }) {
  const steps = ["collect", "process", "store", "ship"] as const, left = 58, step = 70, top = 34, gap = 34;
  const levels = [...new Set(chain.temperatures.flatMap((t) => steps.map((s) => t[s])))].sort((a, b) => b - a);
  const y = (t: number) => top + levels.indexOf(t) * gap, end = left + steps.length * step, bottom = top + (levels.length - 1) * gap + 14;
  const short = (name: string) => name.replace(/ specimen$/, "");
  const LINE = 36; // letters that fit beside the lines
  const label = (types: string[]) => {
    const shown = types.slice(0, types.slice(0, 2).map(short).join(", ").length > LINE ? 1 : 2);
    return shown.map(short).join(", ") + (types.length > shown.length ? ` and ${types.length - shown.length} more` : "");
  };
  const shipped = levels.map((t) => ({ t, types: chain.temperatures.filter((x) => x.ship === t).flatMap((x) => x.specimenTypes.map((c) => names[c.code] ?? c.code)) })).filter((l) => l.types.length > 0);
  return (
    <svg viewBox={`0 0 680 ${bottom + 4}`} role="img" aria-label={`Temperature at each step. ${chain.temperatures.map((t) => `${t.specimenTypes.map((c) => names[c.code] ?? c.code).join(", ")}: ${steps.map((s) => `${s} ${degrees(t[s])}`).join(", ")}`).join(". ")}`}>
      {steps.map((s, i) => <g key={s}><path className="grid" d={`M${left + i * step} 6V${bottom}`} /><text x={left + i * step + 6} y="14" className="label">{capital(s)}</text></g>)}
      {levels.map((t) => <text key={t} x="0" y={y(t) + 4} className="label">{degrees(t)}</text>)}
      {chain.temperatures.map((t, i) => <path key={i} className="line" d={`M${left} ${y(t.collect)}${steps.map((s, j) => `V${y(t[s])}H${left + (j + 1) * step}`).join("")}`} />)}
      {shipped.map(({ t, types }) => <text key={t} x={end + 8} y={y(t) + 4}><title>{types.join(", ")}</title>{label(types)}</text>)}
    </svg>
  );
}

export function Storefront({ catalog, biobank }: { catalog: Catalog; biobank: Biobank }) {
  const { biobanks, anySpecimen, names, addOns: platform } = catalog, { service, stock, addOns } = biobank;
  const all = choices(catalog), own = choices({ ...catalog, biobanks: [biobank] });
  const [address, choose] = useAddress(CHOICE);
  // What another biobank publishes may be missing here.
  const choice = { use: own.uses.includes(address.use) ? address.use : own.uses[0] ?? "", specimen: own.specimens.has(address.specimen) ? address.specimen : "", record: own.records.has(address.record) ? address.record : "" };
  const held = (change: Partial<typeof choice>, of = biobank) => inStock(of, { ...choice, ...change }, anySpecimen);
  const pick = (key: keyof typeof choice) => (value: string) => choose({ [key]: choice[key] === value && key !== "use" ? "" : value });
  const found = (rows: { key: string; name: string; held: Held | undefined }[]) => rows.flatMap((r) => (r.held ? [{ ...r, held: r.held }] : []));
  const largest = (rows: ReturnType<typeof found>) => rows.sort((a, b) => least(b.held) - least(a.held));
  const star = service?.sample ? "*" : "", [at, setAt] = useState(0);

  const specimens = largest(found([...own.specimens].map(([key, s]) => ({ key, name: s.name, held: held({ specimen: key }) }))));
  const records = largest(found([...own.records].map(([key, r]) => ({ key, name: r.name, held: held({ record: key }) }))));
  const uses = found(own.uses.map((key) => ({ key, name: useName(key), held: held({ use: key }) })));
  const most = Math.max(...biobanks.flatMap((b) => { const h = held({}, b); return h ? [least(h)] : []; }));
  const unrecorded = stock?.cohorts.filter((c) => c.event && !c.patients).map((c) => own.records.get(recordKey(c.event))!.name) ?? [];
  const split = (by: string) => { const b = stock?.breakdowns.find((x) => x.by === by); return b && { groups: b.groups, values: b.patients[stock!.uses.findIndex((u) => useKey(u) === choice.use)]! }; };
  const years = split("collection-year"), ages = split("donor-age");

  // The step that depends on the specimen, for the one picked or the one there is most of.
  const lot = lots(biobank, choice, anySpecimen)[0], due = lot && arrival(biobank, lot.days);
  const steps = service && lot ? [["Review", service.reviewDays], ["Agreement", service.agreementDays], ["Prepare", lot.days], ["Ship", service.transitDays]] as const : [];
  const requests = service && [["Approved", service.requests.approved, ""], ["Changed", service.requests.approvedWithChanges, "mid"], ["Declined", service.requests.declined, "red"]] as const;
  const labs = [...addOns, ...platform], slowest = Math.max(...labs.map((a) => a.turnaroundDays));
  const cold = service?.coldChain;
  const facts: [string, string][] = service ? [
    [`Accreditation${star}`, service.accreditations.map((a) => (a.until ? `${a.name} to ${month(a.until)}` : a.name)).join(", ") || "None"],
    [`Passed${star}`, `${service.passedChecksPercent}%`],
    [`Reply${star}`, days(service.firstReplyDays)],
    [`Minimum${star}`, `${service.minimumOrder} specimens`],
    [`Temperature${star}`, `${cold!.inRangePercent}% in range`],
    [`Processing${star}`, cold!.medianHoursToProcessing ? `${cold!.medianHoursToProcessing} hours` : "Not recorded"],
    [`Backup${star}`, `${cold!.backupPowerHours} hours`],
    [`Logger${star}`, cold!.logger],
    [`Shipping${star}`, cold!.shipsOn.join(", ")],
    [`Export${star}`, service.shipsAbroad],
    [`Enrollment${star}`, service.newPatientsPerMonth > 0 ? `${service.newPatientsPerMonth} patients a month` : "None"],
    [`Follow-up${star}`, `${service.medianFollowUpYears} years`],
    [`Pathology${star}`, service.pathologyReview],
    [`Ethics${star}`, service.ethicsApproval],
  ] : [];

  const tabs: Tab[] = [
    ...(stock ? [{ name: "Stock", content: <div className="panels">
      <section><Head name="Specimen" note="specimens" /><Picks rows={specimens} on={choice.specimen} onPick={pick("specimen")} /></section>
      <section><Head name="Diagnosis" note="specimens" /><Picks rows={records} on={choice.record} onPick={pick("record")} />{unrecorded.length > 0 && <p className="muted">Not recorded: {unrecorded.join(", ")}</p>}</section>
      <div className="stackedpanels">
        <section><Head name="Use" note="specimens" /><Picks rows={uses} on={choice.use} onPick={pick("use")} /></section>
        {years && <section><Head name="Collected" note="patients, any specimen" /><Histogram label="Patients by collection year" groups={years.groups.toReversed()} values={years.values.toReversed()} /></section>}
        {ages && <section><Head name="Age" note="patients, any specimen" /><Histogram label="Patients by donor age" groups={ages.groups.slice(0, -1)} values={ages.values.slice(0, -1)} /></section>}
      </div>
    </div> }] : []),
    ...(cold ? [{ name: `Cold chain${star}`, content: <ColdChain chain={cold} names={names} /> }] : []),
    { name: "Services", content: <div className="labs">{labs.map((a) => (
      <div key={`${platform.includes(a)} ${a.id}`} className="lab"><span>{a.name}</span><span className="num">{usd(a.priceUsd)} per {a.per}</span><Bar n={a.turnaroundDays} of={slowest} /><span className="num muted">{days(a.turnaroundDays)}</span></div>
    ))}</div> },
    ...(facts.length > 0 ? [{ name: "Terms", content: <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> }] : []),
  ];

  return (
    <div className="split">
      <nav aria-label="Biobanks" className="others">
        {biobanks.map((b) => {
          const here = held({}, b), best = lots(b, choice, anySpecimen)[0], when = best && arrival(b, best.days);
          return (
            <a key={b.siteId} href={`/catalog/${encodeURIComponent(b.siteId)}${addressOf(choice)}`} aria-current={b === biobank ? "page" : undefined}>
              <b>{b.name}</b><span className="muted">{here ? amount(here) : "None"}</span><span className="muted num">{when && `${when.usual} days${b.service!.sample ? "*" : ""}`}</span>
              <Bar n={here ? least(here) : 0} of={most} />
            </a>
          );
        })}
        <a href={`/catalog${addressOf(choice)}`} className="back">All biobanks</a>
      </nav>
      <main>
        <div className="title">
          <h1>{biobank.name}</h1>
          {lot && <a className="button dark" href={requestLink(choice, all, anySpecimen, biobank.siteId)}>Request</a>}
        </div>
        {(due || requests) && <div className="panels cards">
          {due && <section className="two"><Head name={`Arrival${star}`} note={`${names[lot.code] ?? lot.code}, ${due.usual} days, usually ${due.from} to ${due.to}`} />
            <div className="timeline">{steps.map(([name, n], i) => <div key={name} style={{ flexGrow: n }}><b className={`s${i}`}>{n}</b><span>{name}</span></div>)}</div>
          </section>}
          {requests && <section><Head name={`Requests${star}`} note="12 months" />
            {requests.map(([name, n, tone]) => <div key={name} className={`count ${tone}`}><span>{name}</span><Bar n={n} of={Math.max(...requests.map((r) => r[1]))} /><span className="num">{n}</span></div>)}
          </section>}
        </div>}
        <Panel id="storefront" tabs={tabs} at={at} onTab={setAt} />
      </main>
    </div>
  );
}
