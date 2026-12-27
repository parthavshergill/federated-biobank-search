import type { Service } from "@fbs/contracts";
import type { Biobank, Catalog } from "../src/catalog.ts";
import { Bar, width } from "./bars.tsx";
import { addressOf, arrival, choices, lots, patients, recordKey, requestLink, useAddress, useKey, useName } from "./stock.ts";
import { capital, number, usd } from "./words.ts";

const CHOICE = ["use", "specimen", "record"] as const;
const month = (date: string) => new Date(date).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const degrees = (t: number) => `${t < 0 ? "−" : ""}${Math.abs(t)} °C`;

/** Rows that can be picked, each with its share of the largest. */
function Picks({ rows, on, onPick }: { rows: { key: string; name: string; n: number }[]; on: string; onPick(key: string): void }) {
  const most = Math.max(...rows.map((r) => r.n));
  return rows.map((r) => (
    <button key={r.key} type="button" className="pick row" aria-pressed={r.key === on} onClick={() => onPick(r.key)}>
      <span>{r.name}</span><span className="num">{number(r.n)}</span><Bar n={r.n} of={most} />
    </button>
  ));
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
  const steps = ["collect", "process", "store", "ship"] as const, left = 58, step = 84, top = 34, gap = 34;
  const levels = [...new Set(chain.temperatures.flatMap((t) => steps.map((s) => t[s])))].sort((a, b) => b - a);
  const y = (t: number) => top + levels.indexOf(t) * gap, end = left + steps.length * step, bottom = top + (levels.length - 1) * gap + 14;
  const short = (name: string) => name.replace(/ specimen$/, "");
  const shipped = levels.map((t) => ({ t, types: chain.temperatures.filter((x) => x.ship === t).flatMap((x) => x.specimenTypes.map((c) => names[c.code] ?? c.code)) })).filter((l) => l.types.length > 0);
  return (
    <svg viewBox={`0 0 680 ${bottom + 4}`} role="img" aria-label={`Temperature at each step. ${chain.temperatures.map((t) => `${t.specimenTypes.map((c) => names[c.code] ?? c.code).join(", ")}: ${steps.map((s) => `${s} ${degrees(t[s])}`).join(", ")}`).join(". ")}`}>
      {steps.map((s, i) => <g key={s}><path className="grid" d={`M${left + i * step} 6V${bottom}`} /><text x={left + i * step + 6} y="14" className="label">{capital(s)}</text></g>)}
      {levels.map((t) => <text key={t} x="0" y={y(t) + 4} className="label">{degrees(t)}</text>)}
      {chain.temperatures.map((t, i) => <path key={i} className="line" d={`M${left} ${y(t.collect)}${steps.map((s, j) => `V${y(t[s])}H${left + (j + 1) * step}`).join("")}`} />)}
      {shipped.map(({ t, types }) => <text key={t} x={end + 8} y={y(t) + 4}><title>{types.join(", ")}</title>{types.slice(0, 2).map(short).join(", ")}{types.length > 2 && ` and ${types.length - 2} more`}</text>)}
    </svg>
  );
}

export function Storefront({ catalog, biobank }: { catalog: Catalog; biobank: Biobank }) {
  const { biobanks, anySpecimen, names, addOns: platform } = catalog, { service, stock, addOns } = biobank;
  const all = choices(catalog), own = choices({ ...catalog, biobanks: [biobank] });
  const [address, choose] = useAddress(CHOICE);
  // What another biobank publishes may be missing here.
  const choice = { use: own.uses.includes(address.use) ? address.use : own.uses[0] ?? "", specimen: own.specimens.has(address.specimen) ? address.specimen : "", record: own.records.has(address.record) ? address.record : "" };
  const count = (change: Partial<typeof choice>, of = biobank) => patients(of, { ...choice, ...change }, anySpecimen) ?? 0;
  const pick = (key: keyof typeof choice) => (value: string) => choose({ [key]: choice[key] === value && key !== "use" ? "" : value });
  const found = (rows: { key: string; name: string; n: number }[]) => rows.filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
  const star = service?.sample ? "*" : "";

  const specimens = found([...own.specimens].map(([key, s]) => ({ key, name: s.name, n: count({ specimen: key }) })));
  const records = found([...own.records].map(([key, r]) => ({ key, name: r.name, n: count({ record: key }) })));
  const uses = own.uses.map((key) => ({ key, name: useName(key), n: count({ use: key }) })).filter((r) => r.n > 0 || r.key === choice.use);
  const unrecorded = stock?.cohorts.filter((c) => c.event && !c.patients).map((c) => own.records.get(recordKey(c.event))!.name) ?? [];
  const split = (by: string) => { const b = stock?.breakdowns.find((x) => x.by === by); return b && { groups: b.groups, values: b.patients[stock!.uses.findIndex((u) => useKey(u) === choice.use)]! }; };
  const years = split("collection-year"), ages = split("donor-age");

  // The step that depends on the specimen, for the one picked or the one there is most of.
  const lot = lots(biobank, choice, anySpecimen)[0], due = lot && arrival(biobank, lot.days);
  const steps = service && lot ? [["Review", service.reviewDays], ["Agreement", service.agreementDays], [`Prepare ${lower(names[lot.code] ?? "")}`, lot.days], ["Ship", service.transitDays]] as const : [];
  const requests = service && [["Approved as asked", service.requests.approved, ""], ["Approved with changes", service.requests.approvedWithChanges, "mid"], ["Declined", service.requests.declined, "red"]] as const;
  const labs = [...addOns, ...platform], slowest = Math.max(...labs.map((a) => a.turnaroundDays));
  const cold = service?.coldChain;
  const facts: [string, string][] = service ? [
    [`Accreditation${star}`, service.accreditations.map((a) => (a.until ? `${a.name} to ${month(a.until)}` : a.name)).join(", ") || "None"],
    [`Passed checks on arrival${star}`, `${service.passedChecksPercent}%`],
    [`First reply${star}`, days(service.firstReplyDays)],
    [`Minimum order${star}`, `${service.minimumOrder} specimens`],
    [`Shipments in temperature range${star}`, `${cold!.inRangePercent}%`],
    [`Median time to processing${star}`, cold!.medianHoursToProcessing ? `${cold!.medianHoursToProcessing} hours` : "Not recorded"],
    [`Backup power${star}`, `${cold!.backupPowerHours} hours`],
    [`Temperature logger${star}`, cold!.logger],
    [`Ships on${star}`, cold!.shipsOn.join(", ")],
    [`Ships abroad${star}`, service.shipsAbroad],
    [`New patients${star}`, service.newPatientsPerMonth > 0 ? `${service.newPatientsPerMonth} a month` : "None"],
    [`Median follow-up${star}`, `${service.medianFollowUpYears} years`],
    [`Pathology review${star}`, service.pathologyReview],
    [`Ethics approval needed${star}`, service.ethicsApproval],
  ] : [];

  return (
    <div className="split">
      <nav aria-label="Biobanks" className="others">
        {biobanks.map((b) => {
          const n = count({}, b), best = lots(b, choice, anySpecimen)[0], when = best && arrival(b, best.days);
          return (
            <a key={b.siteId} href={`/catalog/${encodeURIComponent(b.siteId)}${addressOf(choice)}`} aria-current={b === biobank ? "page" : undefined}>
              <b>{b.name}</b><span className="muted">{n > 0 ? number(n) : "No stock to show"}</span><span className="muted num">{when && `${when.usual} days${b.service!.sample ? "*" : ""}`}</span>
              <Bar n={n} of={Math.max(...biobanks.map((x) => count({}, x)))} />
            </a>
          );
        })}
        <a href={`/catalog${addressOf(choice)}`} className="back">All biobanks</a>
      </nav>
      <main>
        <div className="title">
          <h1>{biobank.name}</h1>
          {lot && <a className="button dark" href={requestLink(choice, all, anySpecimen, biobank.siteId)}>Request specimens</a>}
        </div>
        <div className="panels">
          {due && <section className="two"><h3>{due.usual} days from request to arrival{star}</h3>
            <div className="timeline">{steps.map(([name, n], i) => <div key={name} style={{ flexGrow: n }}><b className={`s${i}`}>{n}</b><span>{name}</span></div>)}</div>
            <p className="muted">Most arrive in {due.from} to {due.to} days.</p>
          </section>}
          {requests && <section><h3>Requests in the last 12 months{star}</h3>
            {requests.map(([name, n, tone]) => <div key={name} className={`count ${tone}`}><span>{name}</span><Bar n={n} of={Math.max(...requests.map((r) => r[1]))} /><span className="num">{n}</span></div>)}
          </section>}

          {stock && <>
            <section><h3>Patients with stock, by specimen</h3><Picks rows={specimens} on={choice.specimen} onPick={pick("specimen")} /></section>
            <section><h3>Patients with stock, by diagnosis</h3><Picks rows={records} on={choice.record} onPick={pick("record")} />{unrecorded.length > 0 && <p className="muted">Not recorded here: {unrecorded.join(", ")}</p>}</section>
            <div className="stackedpanels">
              <section><h3>Permitted use</h3><Picks rows={uses} on={choice.use} onPick={pick("use")} /></section>
              {years && <section><h3>Collection year, all specimens</h3><Histogram label="Patients by collection year" groups={years.groups.toReversed()} values={years.values.toReversed()} /></section>}
              {ages && <section><h3>Donor age at collection, all specimens</h3><Histogram label="Patients by donor age" groups={ages.groups.slice(0, -1)} values={ages.values.slice(0, -1)} /></section>}
            </div>
          </>}

          {cold && <section className="two"><h3>Cold chain{star}</h3><ColdChain chain={cold} names={names} /></section>}
          <section><h3>Lab services</h3>
            {labs.map((a) => (
              <div key={`${platform.includes(a)} ${a.id}`} className="lab"><span>{a.name}</span><span className="num">{usd(a.priceUsd)} per {a.per}</span><Bar n={a.turnaroundDays} of={slowest} /><span className="num muted">{days(a.turnaroundDays)}</span></div>
            ))}
          </section>
          {facts.length > 0 && <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
        </div>
      </main>
    </div>
  );
}

/** Lower case, except for abbreviations. */
const lower = (name: string) => (/^[A-Z][a-z ]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);
