import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Biobank, Catalog } from "../src/catalog.ts";
import { Bar, width } from "./bars.tsx";
import { Icon } from "./icons.tsx";
import { addressOf, amount, arrival, choices, inStock, least, lots, requestLink, titleOf, useAddress, useCatalog, useName, type Choice, type Held } from "./stock.ts";
import { Storefront } from "./storefront.tsx";
import { number, usd } from "./words.ts";
import "./catalog.css";

const WITHIN = [30, 45, 60, 90];
const FILTERS = ["use", "specimen", "record", "within", "accreditation", "service", "name"] as const;
type Filters = Record<(typeof FILTERS)[number], string>;
type SortKey = "name" | "stock" | "price" | "arrival" | "approved" | "passed" | "accreditation";

interface Row { biobank: Biobank; lots: ReturnType<typeof lots>; held: Held; price: number; days: ReturnType<typeof arrival>; approved?: number; passed?: number; accreditations: string[] }

/** The biobank as a row, or nothing if it doesn't fit. */
function rowOf(biobank: Biobank, f: Filters, { anySpecimen }: Catalog): Row | undefined {
  const { service, addOns, name } = biobank, accreditations = service?.accreditations.map((a) => a.name) ?? [];
  if (!name.toLowerCase().includes(f.name.trim().toLowerCase())) return undefined;
  if (f.accreditation && !(f.accreditation === "none" ? service && accreditations.length === 0 : accreditations.includes(f.accreditation))) return undefined;
  if (f.service && !addOns.some((a) => a.name === f.service)) return undefined;
  const found = lots(biobank, f, anySpecimen), held = inStock(biobank, f, anySpecimen);
  if (!held || found.length === 0) return undefined;
  const days = arrival(biobank, Math.min(...found.map((l) => l.days)));
  if (f.within && !(days && days.to <= Number(f.within))) return undefined;
  const { approved = 0, approvedWithChanges = 0, declined = 0 } = service?.requests ?? {}, decided = approved + approvedWithChanges + declined;
  return {
    biobank, lots: found, held, days, accreditations, price: Math.min(...found.map((l) => l.priceUsd)),
    ...(decided > 0 && { approved: Math.round((100 * (approved + approvedWithChanges)) / decided) }), ...(service && { passed: service.passedChecksPercent }),
  };
}

const SORT: Record<SortKey, (r: Row) => string | number | undefined> = {
  name: (r) => r.biobank.name, stock: (r) => least(r.held), price: (r) => r.price, arrival: (r) => r.days?.to,
  approved: (r) => r.approved, passed: (r) => r.passed, accreditation: (r) => r.accreditations.length,
};

/** A filter behind one button, which names what is picked. */
function Facet({ name, rows, on, required, onPick }: { name: string; rows: { key: string; label: string; count: number }[]; on: string; required?: boolean; onPick(key: string): void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); box.current?.querySelector("button")?.focus(); } };
    addEventListener("pointerdown", press); addEventListener("keydown", escape);
    return () => { removeEventListener("pointerdown", press); removeEventListener("keydown", escape); };
  }, [open]);
  const shown = rows.filter((r) => r.count > 0 || r.key === on), picked = rows.find((r) => r.key === on && on);
  if (shown.length === 0) return null;
  return (
    <div className="facet" ref={box}>
      <button type="button" className={picked && !required ? "on" : undefined} aria-expanded={open} aria-label={picked ? `${name}: ${picked.label}` : name} onClick={() => setOpen(!open)}><span>{picked?.label ?? name}</span><Icon name="chevron" /></button>
      {open && <div className="menu" role="group" aria-label={name}>{shown.map((r) => (
        <button key={r.key} type="button" aria-pressed={r.key === on} onClick={() => { onPick(r.key === on && !required ? "" : r.key); setOpen(false); }}><span>{r.label}</span><span className="muted">{r.count}</span></button>
      ))}</div>}
    </div>
  );
}

function Listings({ catalog }: { catalog: Catalog }) {
  const all = choices(catalog), { biobanks, anySpecimen, names } = catalog;
  const [address, setFilters] = useAddress(FILTERS);
  // A link can name something nobody publishes any more.
  const filters: Filters = { ...address, use: all.uses.includes(address.use) ? address.use : all.uses[0] ?? "", specimen: all.specimens.has(address.specimen) ? address.specimen : "", record: all.records.has(address.record) ? address.record : "" };
  const [sort, setSort] = useState<{ by: SortKey; down: boolean }>({ by: "stock", down: true });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const rowsFor = (f: Filters) => biobanks.flatMap((b) => rowOf(b, f, catalog) ?? []);
  const facet = (name: string, key: Exclude<keyof Filters, "name">, options: (readonly [string, string])[], required = false) => (
    <Facet name={name} on={filters[key]} required={required} onPick={(value) => setFilters({ [key]: value })}
      rows={options.map(([value, label]) => ({ key: value, label, count: rowsFor({ ...filters, [key]: value }).length }))} />
  );
  const value = SORT[sort.by];
  const rows = rowsFor(filters).sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined); // unknown last, either way
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1) || least(b.held) - least(a.held);
  });
  const most = Math.max(...rows.map((r) => least(r.held))), longest = Math.max(...rows.map((r) => r.days?.to ?? 0));
  const star = biobanks.some((b) => b.service?.sample) ? "*" : "";
  const accreditations = [...new Set(biobanks.flatMap((b) => b.service?.accreditations.map((a) => a.name) ?? []))].sort();
  const services = [...new Set(biobanks.flatMap((b) => b.addOns.map((a) => a.name)))].sort();
  const head = (by: SortKey, label: string, down = true) => (
    <th scope="col" aria-sort={sort.by === by ? (sort.down ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => setSort({ by, down: sort.by === by ? !sort.down : down })}>{label}<span className="arrow" aria-hidden="true">{sort.by === by ? (sort.down ? "↓" : "↑") : ""}</span></button>
    </th>
  );
  const flip = (id: string) => setOpen((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  const choice: Choice = filters;

  return (
    <main>
      <div className="title"><h1>{titleOf(choice, all)}</h1><span className="muted">{rows.length} of {biobanks.length} biobanks</span></div>
      <div className="panel">
        <div className="facets">
          <input type="search" aria-label="Name" placeholder="Name" value={filters.name} onChange={(e) => setFilters({ name: e.target.value })} />
          {facet("Use", "use", all.uses.map((key) => [key, useName(key)]), true)}
          {facet("Specimen", "specimen", [...all.specimens].map(([key, s]) => [key, s.name]))}
          {facet("Diagnosis", "record", [...all.records].map(([key, r]) => [key, r.name]))}
          {facet(`Arrival${star}`, "within", WITHIN.map((days) => [String(days), `≤ ${days} days`]))}
          {facet(`Accreditation${star}`, "accreditation", [...accreditations.map((a) => [a, a] as const), ["none", "None"]])}
          {facet("Services", "service", services.map((s) => [s, s]))}
        </div>
        <div className="sheet"><div className="scroll">
          <table className="listings">
            <thead><tr>
              {head("name", "Biobank", false)}{head("stock", "Stock")}{head("price", "Price", false)}{head("arrival", `Arrival${star}`, false)}
              {head("approved", `Approved${star}`)}{head("passed", `Passed${star}`)}{head("accreditation", `Accreditation${star}`)}
            </tr></thead>
            <tbody>{rows.map((r) => {
              const { siteId, name, addOns, service } = r.biobank, isOpen = open.has(siteId);
              return [
                <tr key={siteId}>
                  <th scope="row"><button type="button" className="name" aria-expanded={isOpen} onClick={() => flip(siteId)}><Icon name="chevron" />{name}</button></th>
                  <td><span className="pair"><span className="num">{amount(r.held)}</span><Bar n={least(r.held)} of={most} /></span></td>
                  <td>{usd(r.price)}</td>
                  <td>{r.days && <span className="pair"><span className="nowrap">{r.days.from} to {r.days.to} days</span><span className="track"><i className="fill" style={{ left: width(r.days.from, longest), width: width(r.days.to - r.days.from, longest) }} /></span></span>}</td>
                  <td>{r.approved !== undefined && `${r.approved}%`}</td><td>{r.passed !== undefined && `${r.passed}%`}</td>
                  <td>{service && (r.accreditations.join(", ") || <span className="none">None</span>)}</td>
                </tr>,
                isOpen && (
                  <tr key={`${siteId} lots`}><td colSpan={7} className="more">
                    <div className="facts">
                      <a href={`/catalog/${encodeURIComponent(siteId)}${addressOf({ use: filters.use, specimen: filters.specimen, record: filters.record })}`}>Storefront</a>
                      {service && <span>Minimum{star} {service.minimumOrder} specimens</span>}
                      {addOns.length > 0 && <span>Services: {addOns.map((a) => a.name).join(", ")}</span>}
                    </div>
                    <div className="lots" tabIndex={0}><table><thead><tr><th scope="col">Specimen</th><th scope="col">Stock</th><th scope="col">Patients</th><th scope="col">Price</th><th scope="col">Turnaround</th><th /></tr></thead><tbody>{r.lots.map((l) => (
                      <tr key={l.code}>
                        <th scope="row">{names[l.code] ?? l.code}</th>
                        <td><span className="pair"><span className="num">{amount(l)}</span><Bar n={least(l)} of={least(r.lots[0]!)} /></span></td>
                        <td>{number(l.patients)}</td>
                        <td>{usd(l.priceUsd)} per {l.per}</td><td>{l.days} days</td>
                        <td className="num"><a className="button" href={requestLink({ ...choice, specimen: l.code }, all, anySpecimen, siteId)}>Request</a></td>
                      </tr>
                    ))}</tbody></table></div>
                  </td></tr>
                ),
              ];
            })}</tbody>
          </table>
          </div>
        {rows.length === 0 && <p className="empty">{all.uses.length === 0 ? "No biobank has published its stock yet." : <>No biobank matches. <button type="button" className="link" onClick={() => setFilters({ specimen: "", record: "", within: "", accreditation: "", service: "", name: "" })}>Clear filters</button></>}</p>}
        </div>
      </div>
    </main>
  );
}

/** The catalog's two pages: every biobank, and one biobank's storefront. */
export function CatalogPages() {
  const found = useCatalog(), siteId = decodeURIComponent(location.pathname.replace(/^\/catalog\/?/, ""));
  const biobank = typeof found === "object" ? found.biobanks.find((b) => b.siteId === siteId) : undefined;
  useEffect(() => { document.title = `${biobank?.name ?? "Catalog"} - The Sample Company`; }, [biobank]);
  let page: ReactNode = <p className="empty" role="status">{found === undefined ? "Loading" : String(found)}</p>;
  if (typeof found === "object") page = !siteId ? <Listings catalog={found} /> : biobank ? <Storefront catalog={found} biobank={biobank} /> : <p className="empty">We have no biobank with this address. <a href="/catalog">See all biobanks</a>.</p>;
  const sample = typeof found === "object" && found.biobanks.some((b) => b.service?.sample);
  return (
    <div className="catalog">
      <header><a href="/">The Sample Company</a><nav><a href="/">Search</a><a href="/catalog" aria-current="page">Catalog</a><a href="/console">Console</a></nav></header>
      {page}
      <footer>All data is synthetic. Counts are approximate.{sample && " We made up the values marked *."}</footer>
    </div>
  );
}
