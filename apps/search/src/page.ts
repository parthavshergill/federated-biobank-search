import { Use } from "@fbs/contracts";

// Look and type sizes follow the shared style for all of our screens.
const css = `
  :root { --serif: "STIX Two Text", "Times New Roman", serif; --sans: "Libre Franklin", Arial, sans-serif; --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
    --ink: #16161a; --muted: #5a5a63; --rule: #d4d4d8; --fill: #f3f3f5; --blue: #1a4fb4; --red: #b01020; --card: 320px; --gap: 64px; }
  * { box-sizing: border-box; min-width: 0; }
  [hidden] { display: none !important; }
  body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: #fff; color: var(--ink); font: 400 16px/1.45 var(--sans); }
  a, .link { color: var(--blue); } a:hover, .link:hover { color: var(--ink); }
  .link { border: 0; background: none; padding: 0; font: inherit; text-align: left; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
  .link:disabled { color: var(--muted); text-decoration: none; cursor: default; }
  :focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  header { display: flex; justify-content: space-between; padding: 20px 5vw; border-bottom: 1px solid var(--ink); font-size: 15px; }
  header a { color: var(--ink); text-decoration: none; } header a:hover { text-decoration: underline; } header a:first-child { font-weight: 600; }
  button.main { min-height: 48px; padding: 0 22px; border: 1px solid var(--ink); border-radius: 0; background: var(--ink); color: #fff; font: 600 16px var(--sans); cursor: pointer; }
  button.main:disabled { background: #fff; color: var(--muted); border-color: var(--rule); cursor: default; }
  h1, h2 { margin: 0; font: 500 clamp(27px, 2.6vw, 38px)/1.12 var(--serif); letter-spacing: -.012em; text-wrap: balance; overflow-wrap: anywhere; }
  h2 { font-size: 26px; }

  form { display: flex; gap: 16px; align-items: flex-end; border-bottom: 1px solid var(--ink); padding-bottom: 8px; }
  form:focus-within { border-bottom: 2px solid var(--blue); padding-bottom: 7px; }
  form textarea { flex: 1; min-height: 48px; max-height: 30vh; padding: 9px 0; border: 0; resize: none; field-sizing: content; font: 400 20px/1.5 var(--serif); color: var(--ink); background: #fff; }
  form textarea:focus-visible { outline: 0; } textarea::placeholder { color: var(--muted); }

  #home { width: 100%; max-width: 760px; margin: 0 auto; padding: 21vh 5vw 40px; }
  #home h1 { margin-bottom: 28px; }
  #home ul { margin: 24px 0; padding: 0; list-style: none; }
  #home li { border-bottom: 1px solid var(--rule); }
  #home li .link { width: 100%; padding: 9px 0; color: var(--ink); text-decoration: none; } #home li .link:hover { color: var(--blue); }
  #write { font-size: 14px; }

  main { flex: 1; }
  article { display: grid; grid-template-columns: minmax(0, 960px) var(--card); justify-content: space-between; align-content: start; gap: 32px var(--gap); margin: 0 5vw; padding: 36px 0; border-bottom: 1px solid var(--rule); }
  article:last-child { border: 0; }
  .body { display: grid; gap: 24px; align-content: start; }
  .search { display: grid; gap: 24px; }
  .search h3 { margin: 0; font: 600 16px/1.4 var(--sans); }
  .search + .search { margin-top: 12px; }
  .answer p, .answer li { margin: 0; font: 400 20px/1.5 var(--serif); text-wrap: pretty; max-width: 42em; } .answer p + p { margin-top: 12px; }
  .cite { color: inherit; text-decoration: none; font-variant-numeric: tabular-nums; } .cite:hover { text-decoration: underline; }
  .cite sup { line-height: 0; margin-left: 1px; color: var(--blue); }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: separate; border-spacing: 0; font: 400 15px/1.4 var(--sans); font-variant-numeric: tabular-nums; }
  th, td { padding: 9px 20px 9px 0; text-align: left; font-weight: 400; vertical-align: baseline; border-bottom: 1px solid var(--rule); }
  th:last-child, td:last-child { padding-right: 0; }
  thead th { font-weight: 600; border-top: 1px solid var(--ink); border-bottom-color: var(--ink); }
  tfoot th, tfoot td { font-weight: 600; }
  .num { text-align: right; } .muted { color: var(--muted); } .small { font-size: 14px; } .run { color: var(--blue); } .failed { color: var(--red); font-weight: 600; }
  tr:target > * { background: var(--fill); }
  .receipt { border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule); padding: 5px 0; }
  .receipt th, .receipt td { border: 0; padding-block: 4px; }
  .wide th, .wide td { white-space: nowrap; padding-right: 16px; } .wide :is(th, td):last-child { white-space: normal; padding-right: 0; }
  .receipt th { width: 250px; color: var(--muted); font-size: 14px; overflow-wrap: anywhere; }
  .receipt td:last-child { width: 150px; text-align: right; font-size: 14px; }
  .groups { max-width: 640px; } .groups td { white-space: nowrap; }
  .groups i { display: inline-block; height: 11px; margin-right: 8px; background: var(--ink); }
  .next { display: grid; gap: 8px; justify-items: start; }
  details > summary { width: fit-content; color: var(--blue); font-size: 14px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; list-style: none; }
  details > summary::-webkit-details-marker { display: none; }
  .raw { display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 3fr); gap: 24px 32px; margin-top: 16px; }
  .raw b { display: block; padding-bottom: 9px; border-bottom: 1px solid var(--rule); font-size: 15px; font-weight: 600; }
  .raw textarea, .raw pre { display: block; width: 100%; margin: 0; padding: 12px 0; border: 0; border-radius: 0; background: #fff; color: var(--ink); font: 400 12px/1.55 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; }
  .raw pre { max-height: 420px; }
  .raw textarea { min-height: 120px; field-sizing: content; }
  #write .raw { grid-template-columns: minmax(0, 1fr); }
  .raw p { margin: 8px 0 0; } .raw .main { margin-top: 12px; }

  aside { align-self: start; scroll-margin: 16px; } aside table + table { margin-top: 12px; } aside p { margin: 0 0 12px; } aside .small { margin: 0; }
  aside input[type=number] { width: 72px; min-height: 32px; border: 0; border-bottom: 1px solid var(--ink); border-radius: 0; background: #fff; text-align: right; font: 500 16px var(--sans); color: var(--ink); }
  aside label { display: block; cursor: pointer; } aside label.add { display: grid; grid-template-columns: 16px 1fr auto; gap: 10px; align-items: baseline; }
  aside input[type=checkbox] { accent-color: var(--ink); margin: 0; width: 16px; height: 16px; transform: translateY(2px); }
  aside select { width: 100%; min-height: 40px; margin-bottom: 12px; border: 0; border-bottom: 1px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 500 16px var(--sans); }
  aside .main { width: 100%; margin: 16px 0 10px; }

  /* Beside the request card, not over it. */
  #follow { position: sticky; bottom: 0; background: #fff; margin: 0 5vw; width: min(960px, 90vw - var(--card) - var(--gap)); border-top: 1px solid var(--ink); border-bottom: 0; padding: 8px 0; }
  #follow:focus-within { border-top: 2px solid var(--blue); padding: 7px 0 8px; }
  #end { margin: 24px 5vw; }
  footer { padding: 12px 5vw 20px; font-size: 14px; color: var(--muted); }
  .hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (max-width: 1360px) { :root { --card: 300px; --gap: 40px; } }
  @media (max-width: 1100px) { article { grid-template-columns: minmax(0, 1fr); } #follow { width: auto; } }
  @media (max-width: 600px) { #home { padding-top: 12vh; } .raw { grid-template-columns: minmax(0, 1fr); } .wide { min-width: 680px; } .receipt th { width: 34%; } .receipt td:last-child { width: 84px; } }
  @media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
  html { scroll-padding-bottom: 80px; }`;

/** A starting point for people who write their own. */
const starter = {
  version: 3,
  intendedUse: ["academic-research"],
  has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  specimenGroups: [{ types: [{ system: "SNOMED", code: "119361006" }] }],
  breakdown: "donor-age",
};
const examples = [
  "I'm developing a blood test to predict who responds to semaglutide in type 2 diabetes",
  "Colon cancer tissue blocks that already have whole exome sequencing",
  "Breast cancer patients with plasma from before and after metastasis",
];

const script = `
  const $ = (id) => document.getElementById(id);
  const main = document.querySelector("main"), live = $("live"), follow = $("follow"), history = [];
  const MAX_TURNS = 10;
  const n = (x) => x.toLocaleString("en-US"), about = (x) => "≈" + n(x), usd = (x) => "$" + n(x), capital = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);
  let busy = false;

  /** make("td", { className: "num" }, "text", node, ...). Text is always set as text, never as HTML. */
  function make(tag, props, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children.filter((c) => c !== undefined && c !== null && c !== false));
    return el;
  }
  const link = (text, onclick) => make("button", { type: "button", className: "link", onclick }, text);
  const cells = (tag, ...list) => list.map((c) => make(tag, typeof c === "object" && !(c instanceof Node) ? { className: c.c ?? "", colSpan: c.span ?? 1 } : {}, c instanceof Node || typeof c !== "object" ? c : c.t));
  const table = (className, head, rows, foot) => make("table", { className },
    head && make("thead", {}, make("tr", {}, ...cells("th", ...head))), make("tbody", {}, ...rows), foot && make("tfoot", {}, make("tr", {}, ...cells("td", ...foot))));
  const pretty = (value) => JSON.stringify(value, null, 2)
    .replace(/\\{\\s+("\\w+": [^\\s{\\[,]+),\\s+("\\w+": (?:"[^"]*"|[^\\s{\\[,]+))\\s+\\}/g, "{ $1, $2 }").replace(/\\[\\s+(\\{[^{}]*\\})\\s+\\]/g, "[$1]");

  /** The query as it is, field by field. */
  function receipt({ fields, assumed, latest }) {
    const button = (text, label, query, title) => make("button", { type: "button", className: "link", ariaLabel: label, onclick: () => ask({ query }, title, undefined, latest()) }, text);
    const row = (label, value, action) => make("tr", {}, make("th", { scope: "row" }, label), make("td", {}, value), make("td", {}, action));
    return table("receipt", undefined, [
      ...fields.map(({ path, value, without, swap }) => row(path, value,
        swap ? button(swap.value, path + ": " + swap.value, swap.query, path + ": " + swap.value) : without && button("Remove", "Remove: " + without.path, without.query, "Removed: " + without.path))),
      ...assumed.map((text, i) => row(i ? "" : "We assumed", capital(text))),
    ]);
  }

  function hospitals(number, { result, rows }, before) {
    const waiting = (s) => s.status === "waiting" || s.status === "retrying";
    const was = ({ siteId }) => {
      const old = before?.sites.find((s) => s.siteId === siteId);
      return old?.status === "answered" && make("div", { className: "muted small" }, "was " + about(old.patients));
    };
    const body = result.sites.map((s, i) => {
      const { number: row, reason, offer } = rows[i];
      const tr = make("tr", { id: "s" + number + "-" + s.siteId }, make("td", {}, row + ". " + s.name));
      if (s.status !== "answered") tr.append(...cells("td", { t: waiting(s) ? "Searching" : reason, c: waiting(s) ? "run" : s.status === "failed" || s.status === "no-reply" ? "failed" : "muted", span: 6 }));
      else tr.append(make("td", { className: "num" }, about(s.patients), was(s)), ...cells("td", { t: about(s.specimens), c: "num" }, { t: s.availableSpecimens === null ? "Too few" : about(s.availableSpecimens), c: "num" },
        ...(offer ? [{ t: [...new Set(offer.prices.map((p) => usd(p.priceUsd) + (p.per === "patient" ? " per patient" : "")))].join(", "), c: "num" }, { t: offer.turnaroundDays + " days", c: "num" },
          offer.permittedUses.length === ${Use.options.length} ? "Any kind" : capital(offer.permittedUses.map((u) => u.replace("-research", "")).join(", ")) || "Ask the hospital"] : [{ t: "Ask the hospital", c: "muted", span: 3 }])));
      return tr;
    });
    const { total } = result, open = result.sites.flatMap((s) => s.status === "answered" ? [s.availableSpecimens] : []);
    const foot = total.sitesCounted > 1 && result.complete && ["Total", { t: "up to " + about(total.patientsUpTo), c: "num" }, { t: about(total.specimens), c: "num" },
      { t: (open.includes(null) ? "at least " : "") + about(open.reduce((a, b) => a + (b ?? 0), 0)), c: "num" }, { t: "", span: 3 }];
    const el = table("wide", ["Hospital", { t: "Patients", c: "num" }, { t: "Specimens", c: "num" }, { t: "Available now", c: "num" }, { t: "Price each", c: "num" }, { t: "Ships in", c: "num" }, "Allows research"], body, foot);
    if (foot) el.tFoot.rows[0].id = "s" + number + "-total";
    return [make("div", { className: "scroll" }, el), total.sitesCounted > 0 && make("p", { className: "small muted", style: "margin: 8px 0 0" },
      "≈ Hospitals add random noise to every count, then round it to the nearest 10. Patient counts are usually within 10 of the true number. Specimen counts can be off by 100 or more.")].filter(Boolean);
  }

  function breakdown({ title, sites, groups, hidden }) {
    const most = Math.max(1, ...groups.flatMap((g) => g.patients.map((p) => p ?? 0)));
    const rows = groups.map((g) => make("tr", {}, make("td", {}, g.name), ...g.patients.map((p) => {
      if (p === null) return make("td", { className: "muted" }, "Too few");
      const bar = make("i"); bar.style.width = Math.max(1, p / most * 90) + "px";
      return make("td", {}, bar, about(p));
    })));
    const others = hidden > 0 && make("tr", {}, ...cells("td", { t: (groups.length ? hidden + " other " + (hidden === 1 ? "group has" : "groups have") : "Every group has") + " too few patients to show", c: "muted", span: sites.length + 1 }));
    return make("div", { className: "scroll" }, table("groups", [title, ...sites], others ? [...rows, others] : rows));
  }

  function raw(query, result) {
    const box = make("textarea", { value: pretty(query), spellcheck: false, ariaLabel: "Query" }), wrong = make("p", { className: "failed", role: "alert" });
    const run = make("button", { type: "button", className: "main", onclick: () => {
      let query;
      try { query = JSON.parse(box.value); } catch { wrong.textContent = "This query isn't valid JSON."; return; }
      wrong.textContent = "";
      ask({ query }, "Your own query", (message) => { wrong.textContent = message; });
    } }, "Run without AI");
    return make("div", { className: "raw" }, make("div", {}, make("b", {}, "Query"), box, run, wrong),
      result && make("div", {}, ...result.sites.flatMap(({ siteId, name, ...said }) => [make("b", {}, name), make("pre", {}, pretty(said))])));
  }

  /** The request card for one search, or for the one picked when there were several. */
  function card(searches) {
    const aside = make("aside", { ariaLabel: "Specimen request" });
    const usable = searches.filter((s) => s.sites.result.total.sitesCounted > 0);
    const draw = (s) => {
      const { result, rows } = s.sites, form = new Map(), adds = new Map();
      const problem = make("p", { className: "failed small", role: "alert" });
      const save = make("button", { type: "button", className: "main" }, "Save request");
      const given = result.sites.flatMap((site, i) => site.status === "answered" ? [{ ...site, offer: rows[i].offer }] : []);
      const count = (siteId) => { const box = form.get(siteId); return Math.max(0, Math.min(+box.max, Math.floor(+box.value || 0))); };
      const everyone = () => given.reduce((sum, g) => sum + count(g.siteId), 0);
      const times = (people, each, price) => n(people) + (people === 1 ? " patient" : " patients") + (each > 1 ? " × " + each : "") + " × " + usd(price);
      /** What the total is made of: a line for each hospital's specimens and each add-on. No usd means the hospital publishes no price. */
      const lines = () => [
        ...given.filter((g) => count(g.siteId)).map(({ siteId, name, offer }) => {
          if (!offer) return { name };
          const people = count(siteId), { prices, perPatientUsd } = offer;
          const flat = prices.every((p) => p.per === "specimen" && p.priceUsd === prices[0].priceUsd);
          return { name, math: flat ? times(people, prices.length, prices[0].priceUsd) : times(people, 1, perPatientUsd), usd: perPatientUsd * people };
        }),
        ...[...adds].filter(([, box]) => box.checked && !box.disabled).map(([a]) => {
          if (a.per === "order") return { name: a.name, usd: a.priceUsd };
          const people = a.siteId ? count(a.siteId) : everyone();
          return { name: a.name, math: times(people, a.perPatient, a.priceUsd), usd: a.priceUsd * a.perPatient * people };
        }),
      ];
      const costs = (list, total) => table("", ["Cost", ""], list.map((l) => make("tr", {}, make("td", {}, l.name, l.math && make("div", { className: "muted small" }, l.math)),
        make("td", { className: "num" }, l.usd === undefined ? "Ask the hospital" : usd(l.usd)))), ["Total", { t: total === null ? "Ask the hospital" : usd(total), c: "num" }]);
      const cost = make("div", { style: "margin-top: 12px" });
      const sum = () => {
        for (const [a, box] of adds) box.disabled = (a.siteId ? count(a.siteId) : everyone()) === 0;
        const list = lines();
        cost.replaceChildren(costs(list, list.some((l) => l.usd === undefined) ? null : list.reduce((sum, l) => sum + l.usd, 0)));
        save.disabled = everyone() === 0;
      };
      const people = given.map((g, i) => {
        const box = make("input", { type: "number", min: 0, max: g.patients, step: 10, value: i ? 0 : Math.min(100, g.patients), ariaLabel: "Patients from " + g.name });
        form.set(g.siteId, box);
        return make("tr", {}, make("td", {}, g.name), make("td", { className: "num" }, box));
      });
      const offers = s.search.addOns.filter((a) => !a.siteId || form.has(a.siteId)).map((a) => {
        const box = make("input", { type: "checkbox" });
        adds.set(a, box);
        return make("tr", {}, make("td", {}, make("label", { className: "add", title: a.description }, box,
          make("span", {}, a.name, a.siteId && given.length > 1 && make("span", { className: "muted small" }, make("br"), "From " + a.offeredBy)), make("span", { className: "muted small" }, usd(a.priceUsd) + " per " + a.per))));
      });
      const each = "Each patient gives " + (s.search.query.specimenGroups.length > 1 ? "one of each specimen" : "one specimen");
      const pick = usable.length > 1 && make("select", { ariaLabel: "Search", onchange: (e) => draw(usable[e.target.value]) }, ...usable.map((u, i) => make("option", { value: i, selected: u === s }, u.search.label)));
      aside.replaceChildren(...[pick, make("p", {}, each), table("", ["Hospital", { t: "Patients", c: "num" }], people), offers.length > 0 && table("", ["Add-ons"], offers),
        cost, save, problem, make("p", { className: "small muted" }, "We won't order or charge anything yet.")].filter(Boolean));
      aside.oninput = sum;
      sum();
      save.onclick = async () => {
        save.disabled = true; problem.textContent = "";
        const chosen = [...adds].filter(([, box]) => box.checked && !box.disabled).map(([a]) => a);
        const res = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          queryId: result.id, query: s.search.query, sites: given.filter((g) => count(g.siteId)).map((g) => ({ siteId: g.siteId, patients: count(g.siteId) })),
          addOns: chosen.map(({ siteId, id }) => ({ siteId, id })) }) }).catch(() => undefined);
        const saved = await res?.json().catch(() => undefined);
        if (!res?.ok) { save.disabled = false; problem.textContent = (typeof saved?.error === "string" && res.status !== 500 && saved.error) || "We couldn't save the request. Please try again."; return; }
        const form0 = [...aside.childNodes];
        aside.replaceChildren(make("p", {}, "We saved your request as ", make("strong", { style: "white-space: nowrap" }, saved.reference), "."),
          costs(lines(), saved.estimateUsd),
          make("p", { className: "small muted", style: "margin: 12px 0" }, "We haven't ordered or charged anything."),
          link("Change and save again", () => { aside.replaceChildren(...form0); sum(); }));
        aside.scrollIntoView({ block: "nearest" });
        live.textContent = "Request saved as " + saved.reference;
      };
    };
    if (usable.length === 0) return undefined;
    draw(usable[0]);
    return aside;
  }

  async function ask(input, title, refuse, before) {
    if (busy) return;
    busy = true;
    for (const b of document.querySelectorAll("form button, .receipt button, .next button, .raw button")) b.disabled = true;
    const body = make("div", { className: "body" }), article = make("article", {}, body), note = make("p", { className: "run", style: "margin: 0" }, input.query ? "Asking the hospitals" : "Reading your question"), answer = make("div", { className: "answer" });
    const searches = new Map();
    body.append(make(main.children.length ? "h2" : "h1", {}, title), note);
    const fail = (message) => {
      if (refuse && !searches.size) { article.remove(); if (!main.children.length) $("home").hidden = false; refuse(message); }
      else note.replaceWith(make("p", { className: "failed", role: "alert", style: "margin: 0" }, message));
      live.textContent = message;
    };
    const on = {
      search(e) {
        const slot = make("div"), section = make("section", { className: "search" }, receipt({ ...e, latest: () => searches.get(e.number).sites?.result }), slot);
        if (searches.size === 1) { const [first] = searches.values(); first.section.prepend(make("h3", {}, first.search.label)); first.section.before(note); }
        if (searches.size >= 1) section.prepend(make("h3", {}, e.label));
        body.append(section);
        if (searches.size === 0) section.insertBefore(note, slot);
        searches.set(e.number, { search: e, section, slot });
        note.textContent = "Asking the hospitals. A sleeping hospital takes a few seconds to wake.";
      },
      sites(e) {
        const s = searches.get(e.number);
        s.sites = e;
        s.slot.replaceChildren(...hospitals(e.number, e, before));
        if (!e.result.complete) return;
        if (!e.result.sites.length) note.textContent = "No hospital is connected yet.";
        else if (!input.query) note.textContent = "Writing the answer";
        if (e.breakdown) s.section.append(breakdown(e.breakdown));
        const summary = make("summary", {}, "Show query and responses");
        s.section.append(make("details", { ontoggle: (event) => { summary.textContent = (event.target.open ? "Hide" : "Show") + " query and responses"; } }, summary, raw(s.search.query, e.result)));
      },
      answer({ html, next, turn }) {
        answer.innerHTML = html; // Built by the server, which escapes everything the model wrote.
        if (html) note.replaceWith(answer); else note.remove();
        const aside = card([...searches.values()]);
        if (aside) article.append(aside);
        if (next.length) body.append(make("div", { className: "next" }, ...next.map((text) => link(text, () => ask({ question: text }, text)))));
        history.push(turn);
        live.textContent = "Answer ready";
      },
      error: ({ message }) => fail(message),
    };
    $("home").hidden = true;
    main.append(article);
    article.scrollIntoView();
    live.textContent = "Searching";
    let finished = false;
    try {
      const res = await fetch("/api/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, history }) });
      if (!res.ok) { finished = true; fail((await res.json().catch(() => ({}))).error ?? "The search didn't start. Please try again."); }
      else {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (let rest = ""; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = (rest + value).split("\\n");
          rest = lines.pop();
          for (const event of lines.map((line) => JSON.parse(line))) {
            on[event.type](event);
            finished ||= event.type === "answer" || event.type === "error";
          }
        }
      }
    } catch (error) { console.error(error); }
    if (!finished) fail("We lost the connection. Please try again.");
    busy = false;
    const full = history.length >= MAX_TURNS;
    for (const b of document.querySelectorAll("form button, .receipt button, .next button, .raw button")) b.disabled = full;
    follow.hidden = full || !main.children.length;
    $("end").hidden = !full;
  }

  for (const form of document.forms) {
    const box = form.querySelector("textarea");
    form.onsubmit = (event) => {
      event.preventDefault();
      const question = box.value.trim();
      if (!question || busy) return;
      box.value = "";
      ask({ question }, question);
    };
    box.onkeydown = (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
    };
  }
  $("examples").append(...${JSON.stringify(examples)}.map((text) => make("li", {}, link(text, () => ask({ question: text }, text)))));
  $("write").append(raw(${JSON.stringify(starter)}));`;

export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Sample Company</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath fill='%2316161a' d='M0 0h32v32H0z'/%3E%3Ctext x='16' y='24' font-family='Times New Roman,serif' font-size='24' fill='%23fff' text-anchor='middle'%3ES%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=STIX+Two+Text:ital,wght@0,400;0,500;1,400&family=Libre+Franklin:wght@400;500;600&family=IBM+Plex+Mono&display=swap">
<style>${css}</style>
<header><a href="/">The Sample Company</a><a href="/console">Console</a></header>
<section id="home">
  <h1>What specimens do you need?</h1>
  <form><textarea id="question" rows="1" maxlength="1000" required autofocus aria-label="Your goal, or the specimens you need" placeholder="Your goal, or the specimens you need"></textarea><button class="main">Search</button></form>
  <ul id="examples"></ul>
  <details id="write"><summary>Write a query without AI</summary></details>
</section>
<main></main>
<p class="hidden" id="live" role="status"></p>
<form id="follow" hidden><textarea rows="1" maxlength="1000" required aria-label="Ask a follow-up" placeholder="Ask a follow-up"></textarea><button class="main">Ask</button></form>
<p id="end" hidden>You've reached the end of this search. <a href="/">Start a new one</a>.</p>
<footer>All data is synthetic. We send your questions to an AI model, so leave out patient details.</footer>
<script type="module">${script}</script>
</html>
`;
