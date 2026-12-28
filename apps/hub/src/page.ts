/**
 * The dev console: asks the example question and shows how it travels. Plain
 * HTML and one script, so there is nothing to build. The script reads the same
 * API anyone else can. Colours, type and rules follow the shared UI style.
 */
export const page = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dev console</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath fill='%2316161a' d='M0 0h32v32H0z'/%3E%3Ctext x='16' y='24' font-family='Times New Roman,serif' font-size='24' fill='%23fff' text-anchor='middle'%3ES%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=STIX+Two+Text&family=Libre+Franklin:wght@400;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
<style>
  :root {
    --serif: "STIX Two Text", "Times New Roman", serif;
    --sans: "Libre Franklin", Arial, sans-serif;
    --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
    --ink: #16161a; --muted: #5a5a63; --rule: #d4d4d8; --pending: #b9b9c1; --fill: #f3f3f5; --blue: #1a4fb4; --red: #b01020; --graph: 432px;
  }
  * { box-sizing: border-box; min-width: 0; }
  [hidden] { display: none !important; }
  body { margin: 0; background: #fff; color: var(--ink); font: 14px/20px var(--sans); }
  :focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  header nav { display: flex; gap: 24px; } header a { color: inherit; }
  header { display: flex; justify-content: space-between; padding: 18px 5vw; font-size: 15px; line-height: 21px; } header a { text-decoration: none; } header a:hover { text-decoration: underline; } header a[aria-current], header > a { font-weight: 600; }
  h1, h2 { margin: 0; font: inherit; }
  button { background: #fff; color: var(--ink); font: inherit; cursor: pointer; }
  .action { height: 38px; padding: 0 14px; border: 1px solid var(--rule); border-radius: 8px; font-weight: 600; }
  .action:disabled { color: var(--muted); cursor: default; }
  #run { flex: none; height: 40px; padding: 0 20px; border-color: var(--ink); background: var(--ink); color: #fff; } #run:disabled { border-color: var(--rule); background: var(--rule); color: var(--muted); }
  .mono, pre { font: 12px/18px var(--mono); }
  pre { margin: 0; }
  .scroll { overflow-x: auto; }
  main { display: grid; gap: 12px; padding: 12px 5vw 40px; }
  #ask { display: flex; align-items: center; gap: 20px; padding: 10px 10px 10px 18px; border: 1px solid var(--ink); border-radius: 14px; }
  #question { flex: 1; margin: 0; font: 400 19px/1.4 var(--serif); }
  #note { color: var(--red); } #note:empty { display: none; }
  /* A tinted panel, with its content on white. */
  .panel { padding: 8px; border-radius: 12px; background: var(--fill); }
  .sheet { padding: 16px 20px; border-radius: 8px; background: #fff; }
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-bottom: 8px; }
  [role=tablist] { display: flex; gap: 4px; margin-right: auto; overflow-x: auto; scrollbar-width: none; }
  [role=tab] { flex: none; min-height: 38px; padding: 0 14px; border: 1px solid transparent; border-radius: 8px; background: none; font-size: 15px; color: var(--muted); } [role=tab]:hover { color: var(--ink); }
  [role=tab][aria-selected=true] { border-color: var(--rule); background: #fff; color: var(--ink); font-weight: 600; }

  .waiting { color: var(--muted); } .running { color: var(--blue); } .failed { color: var(--red); }

  table { width: 100%; min-width: 780px; border-collapse: separate; border-spacing: 0; text-align: left; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 16px 6px 0; font-weight: 400; } th:last-child, td:last-child { padding-right: 0; }
  thead th { padding-top: 0; font-size: 13px; color: var(--muted); }
  tbody th { font: 12px/20px var(--mono); color: var(--muted); }
  tfoot th, tfoot td { font-weight: 600; }
  th:nth-child(n+6), td:nth-child(n+6) { text-align: right; }

  #sequence { display: grid; grid-template-columns: 52px minmax(336px, 1fr) 416px; min-width: 804px; }
  #sequence .row { height: 28px; line-height: 28px; white-space: nowrap; }
  #times { padding-top: 44px; color: var(--muted); }
  #calls { padding: 44px 0 0 12px; font-variant-numeric: tabular-nums; }
  #calls .row { display: flex; }
  #calls .mono { flex: 0 0 204px; line-height: 28px; }
  #lanes { position: relative; }
  #lanes > * { position: absolute; }
  .lane { bottom: calc(100% - 34px); padding: 0 6px; text-align: center; font: 600 13px/16px var(--sans); }
  .life { top: 38px; bottom: 0; width: 1px; background: var(--pending); }
  .edge { top: 0; bottom: 0; border-left: 1px dashed var(--muted); }
  .busy { width: 7px; margin-left: -3px; background: currentColor; }
  .arrow { height: 0; border-top: 1px solid currentColor; }
  .arrow.reply { border-top-style: dashed; }
  .arrow::after { content: ""; position: absolute; top: -4.5px; width: 7px; height: 8px; background: currentColor; }
  .arrow.right::after { right: 0; clip-path: polygon(0 0, 100% 50%, 0 100%); }
  .arrow.left::after { left: 1px; clip-path: polygon(100% 0, 0 50%, 100% 100%); }

  #clock { display: flex; align-items: center; gap: 14px; }
  #lanesByTime { display: grid; grid-template-columns: min(200px, 36%) minmax(0, 1fr); }
  #lanesByTime .id { padding-right: 12px; line-height: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #scrub { display: block; width: calc(100% + 16px); height: 28px; margin: 0 -8px; accent-color: var(--ink); cursor: pointer; }
  #tracks { position: relative; }
  .track { position: relative; height: 24px; } .track::before { content: ""; position: absolute; inset: 6px 0 7px; border-radius: 3px; background: var(--fill); }
  .seg { position: absolute; top: 6px; height: 11px; min-width: 2px; padding: 0; border: 0; border-right: 1px solid #fff; background: var(--pending); }
  .seg[aria-pressed=true] { top: 1px; height: 21px; }
  .seg.running { background: var(--blue); } .seg.done { background: var(--ink); }
  #head { position: absolute; top: 20px; bottom: 0; width: 1px; background: var(--blue); pointer-events: none; }

  #graphs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--graph)), 1fr)); gap: 12px; margin-top: 20px; } #graphs > * { padding: 12px 14px; border: 1px solid var(--rule); border-radius: 8px; }
  .graph { position: relative; width: 432px; height: 284px; margin-top: 8px; }
  /* Three hospitals side by side on a laptop. */
  @media (min-width: 1240px) and (max-width: 1599px) { :root { --graph: 350px; } .graph { zoom: .74; } }
  @media (min-width: 1400px) and (max-width: 1599px) { :root { --graph: 390px; } .graph { zoom: .84; } }
  .graph svg { position: absolute; inset: 4px 0 0; overflow: visible; }
  .graph path { stroke: var(--pending); fill: none; } .graph path.tip { fill: var(--pending); stroke: none; }
  .graph .done path { stroke: var(--ink); } .graph .done path.tip { fill: var(--ink); stroke: none; }
  .graph .running path { stroke: var(--blue); } .graph .running path.tip { fill: var(--blue); stroke: none; }
  .step { position: absolute; height: 24px; padding: 0; border: 1px solid var(--pending); border-radius: 5px; color: var(--muted); font: 12px/18px var(--mono); }
  .step.done { border-color: var(--ink); color: var(--ink); }
  .step[aria-pressed=true] { background: var(--fill); box-shadow: 0 0 0 1px var(--pending); }
  .step.done[aria-pressed=true] { box-shadow: 0 0 0 1px var(--ink); }
  .step.running { border-color: var(--blue); background: var(--blue); color: #fff; }
  .table { position: absolute; height: 30px; padding-top: 8px; text-align: center; font: 12px/18px var(--mono); }
  .table::before { content: ""; position: absolute; inset: 4px 0 0; border: 1px solid var(--ink); border-top: 0; border-radius: 0 0 50% 50% / 0 0 4px 4px; }
  .table::after { content: ""; position: absolute; inset: 0 0 auto; height: 8px; border: 1px solid var(--ink); border-radius: 50%; }

  #detail { display: flex; flex-wrap: wrap; gap: 12px 40px; margin-top: 20px; }
  #detail > :first-child { flex: 0 0 240px; }
  #detail > :last-child { flex: 1 1 480px; height: 260px; padding: 12px; border-radius: 6px; background: var(--fill); overflow: auto; }
  #durations div { display: flex; justify-content: space-between; }

  #entries { display: grid; gap: 8px; }
  #entries > * { border: 1px solid var(--rule); border-radius: 8px; }
  #entries .head { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 0 14px; } #entries summary { cursor: pointer; list-style: none; } #entries summary::-webkit-details-marker { display: none; }
  #entries .id { flex: 0 0 200px; }
  #entries .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/18px var(--mono); color: var(--muted); }
  #entries pre { margin: 0 14px 14px; padding: 12px; border-radius: 6px; background: var(--fill); }
  #entries [open] .line { visibility: hidden; }
  #entries summary::before { content: ""; flex: none; width: 6px; height: 6px; margin: 0 3px; border: solid var(--ink); border-width: 0 1.5px 1.5px 0; rotate: -45deg; } #entries [open] summary::before { rotate: 45deg; }
  @media (max-width: 639px) { .sheet { padding: 12px; } header nav { white-space: nowrap; } }
</style>
</head>
<body>
<header><a href="/">The Sample Company</a><nav><a href="/">Search</a> <a href="/catalog">Catalog</a> <a href="/console" aria-current="page">Console</a></nav></header>
<main>
  <div>
    <div id="ask"><h1 id="question">Which breast cancer patients have plasma from both before and after their first distant metastasis?</h1><button class="action" id="run">Run</button></div>
    <div id="note" role="status" style="padding: 8px 18px 0"></div>
  </div>
  <section class="panel" aria-label="Sites"><div class="sheet scroll"><table>
    <thead><tr>
      <th scope="col" style="width: 14%">Site<th scope="col" style="width: 22%">Name<th scope="col" style="width: 14%">Connection
      <th scope="col" style="width: 13%">Last contact<th scope="col" style="width: 13%">Query<th scope="col" style="width: 12%">Patients
      <th scope="col" style="width: 12%">Specimens
    </tr></thead>
    <tbody id="sites"></tbody>
    <tfoot id="total"></tfoot>
  </table></div></section>
  <section class="panel">
    <div class="top">
      <div role="tablist">
        <button role="tab" id="tab-sequence" aria-controls="sequenceTab" aria-selected="true">Sequence</button><button role="tab" id="tab-execution" aria-controls="executionTab" aria-selected="false" tabindex="-1">Execution</button><button role="tab" id="tab-audit" aria-controls="auditTab" aria-selected="false" tabindex="-1">Audit</button><button role="tab" id="tab-query" aria-controls="queryTab" aria-selected="false" tabindex="-1">Query</button>
      </div>
      <div id="clock"><span class="mono" id="now"></span><button class="action" id="replay" disabled>Replay</button></div>
    </div>
    <div class="sheet scroll" id="sequenceTab" role="tabpanel" aria-labelledby="tab-sequence"><div id="sequence"><div id="times" class="mono"></div><div id="lanes"></div><div id="calls"></div></div></div>
    <div class="sheet" id="executionTab" role="tabpanel" aria-labelledby="tab-execution" hidden>
      <div id="lanesByTime"><div id="ids" style="padding-top: 28px"></div><div id="tracks">
        <input type="range" id="scrub" aria-label="Time" min="0" max="1000" value="1000" step="1" disabled>
        <div id="segments"></div><div id="head" hidden></div>
      </div></div>
      <div id="graphs"></div>
      <div id="detail">
        <div><div class="mono" id="stepName" style="font-weight: 500"></div><div id="durations"></div></div>
        <div><div class="mono" id="stepKind" style="color: var(--muted)"></div><pre id="stepText"></pre></div>
      </div>
    </div>
    <div class="sheet" id="auditTab" role="tabpanel" aria-labelledby="tab-audit" hidden><div id="entries"></div></div>
    <div class="sheet scroll" id="queryTab" role="tabpanel" aria-labelledby="tab-query" hidden><pre id="ir"></pre></div>
  </section>
</main>
<script type="module">
  const $ = (id) => document.getElementById(id);
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    if (props.style) node.style.cssText = props.style;
    node.append(...children);
    return node;
  };
  const number = (n) => n.toLocaleString("en-US");

  // ---- The tabs ----
  const tabs = [...document.querySelectorAll("[role=tab]")];
  const show = (tab) => {
    for (const t of tabs) {
      t.ariaSelected = String(t === tab);
      t.tabIndex = t === tab ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = t !== tab;
    }
  };
  for (const [i, tab] of tabs.entries()) {
    tab.onclick = () => show(tab);
    tab.onkeydown = ({ key }) => {
      const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0, to = tabs.at((i + step) % tabs.length);
      if (step) { show(to); to.focus(); }
    };
  }

  // ---- The question ----
  const plasma = { system: "SNOMED", code: "119361006" };
  const metastasis = { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] };
  const query = {
    version: 5,
    intendedUse: ["academic-research"],
    has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
    specimenGroups: ["before", "after"].map((when) => ({ types: [plasma], timing: { when, event: metastasis } })),
  };
  /** Indented, with each code on one line. */
  const pretty = (value) => JSON.stringify(value, null, 2).replace(/\{\s+("system": "\w+"),\s+("code": "[\d-]+")\s+\}/g, "{ $1, $2 }");
  $("ir").textContent = pretty(query);

  // ---- The steps of a site's work: name, x, y, width ----
  const STEPS = [
    ["verify", 0, 0, 92], ["codes", 168, 0, 92], ["cohort", 0, 88, 152], ["event_0", 168, 88, 92],
    ["group_0", 40, 160, 150], ["group_1", 220, 160, 176], ["matched", 40, 208, 150], ["matched_specimens", 220, 208, 176],
    ["audit", 40, 252, 150], ["release", 220, 252, 176],
  ];
  const TABLES = [["concept", 276, -3, 92], ["condition_occurrence", 0, 38, 152], ["measurement", 168, 38, 92], ["specimen", 276, 38, 92], ["specimen_inventory", 292, 82, 140]];
  // Lines, each belonging to the step it feeds.
  const LINES = {
    codes: ["92 12 168 12", "276 12 260 12"],
    cohort: ["76 68 76 88"],
    event_0: ["214 68 214 88"],
    group_0: ["76 112 76 160", "200 112 200 132 150 132 150 160", "284 68 284 142 172 142 172 160", "320 112 320 142 172 142 172 160"],
    group_1: ["100 112 100 122 232 122 232 160", "250 112 250 160", "284 68 284 160", "360 112 360 160"],
    matched: ["100 184 100 208", "240 184 240 200 160 200 160 208"],
    matched_specimens: ["176 184 176 192 270 192 270 208", "340 184 340 208", "190 220 220 220"],
    release: ["308 232 308 252"],
    audit: ["220 264 190 264"],
  };
  const svg = (tag, attributes, ...children) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  };
  const arrowhead = (points) => {
    const [ax, ay, x, y] = points.slice(-4), dx = Math.sign(x - ax), dy = Math.sign(y - ay);
    return "M" + [x, y, x - dx * 6 - dy * 3, y - dy * 6 - dx * 3, x - dx * 6 + dy * 3, y - dy * 6 + dx * 3].join(" ") + "Z";
  };

  // ---- What we know ----
  let sites = [];          // GET /api/sites
  let run = null;          // the current question: { events, work, result, axis, live }
  let at = Infinity;       // the moment shown, in ms after the question was asked. Infinity while live
  let selected = "cohort";
  let playing = 0;
  const graphs = new Map(); // site id to its drawn steps

  const call = async (path, init) => {
    const res = await fetch(path, init);
    if (!res.ok) throw new Error("The hub answered " + res.status + ".");
    return res.json();
  };
  const nameOf = (siteId) => sites.find((s) => s.siteId === siteId)?.manifest.name ?? siteId;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const loadSites = async () => { sites = await call("/api/sites"); draw(); };

  const said = (s) => s.status === "answered"
    ? "answered " + [s.patients, s.specimens].filter((n) => n !== null).map(number).join(" / ")
    : s.status.replaceAll("-", " ");

  /** Turns what the hub reports into things that happened at a time. */
  function understand(result, timeline, before, sent, live) {
    const asked = Date.parse(timeline.askedAt), since = (iso) => Date.parse(iso) - asked;
    const events = [
      { t: 0, from: "console", to: "hub", call: "POST /api/queries", body: "query, requester, purpose" },
      { t: sent.replied, from: "hub", to: "console", reply: true, call: "202", body: "id " + result.id.slice(0, 8) },
    ];
    const work = new Map();
    for (const { siteId, claimedAt, answeredAt, trace, tracedAt } of timeline.sites) {
      const known = result.sites.find((s) => s.siteId === siteId);
      const claimed = claimedAt && since(claimedAt), answered = answeredAt && since(answeredAt);
      const site = { claimed, answered, result: known, steps: [] };
      work.set(siteId, site);
      // A site that was asleep makes its first call just before it gets the task.
      const waiting = before.find((s) => s.siteId === siteId && s.connected);
      if (waiting) events.push({ t: -waiting.lastContactMs, from: siteId, to: "hub", call: "GET /site/tasks/next", body: "held open" });
      else if (claimedAt) events.push({ t: claimed - 0.1, from: siteId, to: "hub", call: "GET /site/tasks/next", body: "" });
      if (claimedAt) events.push({ t: claimed, from: "hub", to: siteId, claim: true, reply: true, call: "200", body: "SignedTask" });
      if (claimedAt && answeredAt) events.push({ t: answered, from: siteId, to: "hub", answer: true, call: "POST /site/tasks/:id/answer", body: said(known) });
      if (trace) {
        events.push({ t: since(tracedAt), from: siteId, to: "hub", call: "POST /site/tasks/:id/trace", body: trace.audit ? "steps, audit" : "steps" });
        // The two clocks differ, so centre the site's work between handing out the task and getting the answer.
        const last = trace.steps.at(-1), spare = Math.max(0, answered - claimed - last.start - last.ms) / 2;
        site.steps = trace.steps.map((s) => ({ ...s, from: claimed + spare + s.start, to: claimed + spare + s.start + s.ms }));
        site.entry = trace.audit;
      }
    }
    events.sort((a, b) => a.t - b.t);
    const busy = events.filter((e) => e.t > 0).map((e) => e.t);
    const firstClaim = Math.min(...[...work.values()].map((w) => w.claimed ?? Infinity));
    // Skip the wait for sleeping sites, which would squeeze the work into a corner.
    const from = firstClaim > 1000 && firstClaim < Infinity ? firstClaim - 200 : 0;
    const to = Math.max(...busy) + 20;
    if (result.complete) {
      const { sitesCounted, sitesAsked } = result.total;
      events.push({ t: sent.completed, end: true, from: "hub", to: "console", reply: true, call: "200 /api/queries/:id", body: "complete, " + sitesCounted + " of " + sitesAsked });
    }
    return { result, events, work, live, axis: { from, to } };
  }

  // ---- Drawing ----
  /** Replaces children only when their content changed, so nothing under the pointer is swapped mid-click. */
  const drawn = new WeakMap();
  const fill = (node, key, children) => {
    const text = JSON.stringify(key);
    if (drawn.get(node) === text) return;
    drawn.set(node, text);
    node.replaceChildren(...children());
  };
  const ago = (ms) => ms < 60e3 ? Math.round(ms / 1000) + " s ago" : ms < 3600e3 ? Math.round(ms / 60e3) + " min ago"
    : ms < 172800e3 ? Math.round(ms / 3600e3) + " h ago" : Math.round(ms / 86400e3) + " days ago";
  const FAILED = ["failed", "no-reply", "declined"];
  const looks = (status) => status === "waiting" ? "waiting" : status === "running" || status === "retrying" ? "running" : FAILED.includes(status) ? "failed" : "";

  function draw() {
    const ended = run && (run.live ? run.result.complete : at >= run.axis.to);
    const seen = run ? run.events.filter((e) => e.t <= at || (e.end && ended)) : [];
    const rows = sites.map(({ siteId, manifest, connected, lastContactMs }) => {
      const work = run?.work.get(siteId);
      let status = "", result;
      if (work) {
        const over = ended || (work.answered !== null && work.answered <= at);
        if (over || work.result.status === "retrying") status = work.result.status;
        else status = work.claimed !== null && work.claimed <= at ? "running" : "waiting";
        if (over) result = work.result;
      }
      return { siteId, name: manifest.name, connected, contact: ago(lastContactMs), status, result };
    });
    drawSites(rows);
    drawSequence(seen, ended);
    drawExecution(rows);
    drawAudit();
  }

  /** Hospitals add noise to every count and round it. */
  const about = (n) => "≈" + number(n);

  function drawSites(rows) {
    fill($("sites"), rows, () => rows.map((r) => {
      const counted = r.result?.status === "answered" && r.result;
      return make("tr", {},
        make("th", { scope: "row" }, r.siteId), make("td", {}, r.name),
        make("td", { className: r.connected ? "" : "failed" }, r.connected ? "connected" : "disconnected"), make("td", {}, r.contact),
        make("td", { className: looks(r.status) }, r.status.replaceAll("-", " ")),
        make("td", {}, counted ? about(counted.patients) : ""), make("td", {}, counted && counted.specimens !== null ? about(counted.specimens) : ""));
    }));
    const counted = rows.map((r) => r.result).filter((r) => r?.status === "answered");
    const sum = (key) => about(counted.reduce((n, r) => n + r[key], 0));
    const total = ["Total", "", "", "", run ? counted.length + " of " + run.work.size : "", counted.length ? "up to " + sum("patients") : "", counted.length ? sum("specimens") : ""];
    fill($("total"), total, () => [make("tr", {}, ...total.map((text, i) => make(i ? "td" : "th", {}, text)))]);
  }

  function drawSequence(seen, ended) {
    const names = ["console", "hub", ...sites.map((s) => s.siteId)], share = 100 / names.length;
    const mid = (name) => names.indexOf(name) * share + share / 2;
    const y = (i) => 44 + i * 28 + 14;
    const rows = seen.filter((e) => names.includes(e.from) && names.includes(e.to));
    // Room for every call of a full run, so the page doesn't grow while it runs.
    $("sequence").style.height = 52 + 28 * Math.max(rows.length, 3 + 4 * sites.length) + "px";
    const colour = (i) => i === rows.length - 1 && !ended ? "running" : "";
    fill($("times"), rows.map((e) => e.t), () => rows.map((e) => make("div", { className: "row" }, (e.t < 0 ? "\u2212" : "") + (Math.abs(e.t) / 1000).toFixed(3))));
    fill($("calls"), [rows, ended], () => rows.map((e, i) => make("div", { className: "row " + colour(i) }, make("div", { className: "mono" }, e.call), make("div", {}, e.body))));
    fill($("lanes"), [names.map(nameOf), rows, ended], () => {
      const nodes = names.flatMap((name) => [
        make("div", { className: "lane", style: "left:" + (mid(name) - share / 2) + "%;width:" + share + "%" }, nameOf(name)),
        make("div", { className: "life", style: "left:" + mid(name) + "%" }),
      ]);
      nodes.push(make("div", { className: "edge", style: "left:" + 2 * share + "%" }));
      for (const { siteId } of sites) {
        const from = rows.findIndex((e) => e.claim && e.to === siteId), to = rows.findIndex((e) => e.answer && e.from === siteId);
        if (from < 0) continue;
        const bottom = to < 0 ? y(rows.length - 1) + 14 : y(to);
        nodes.push(make("div", { className: "busy " + (to < 0 && !ended ? "running" : ""), style: "left:" + mid(siteId) + "%;top:" + y(from) + "px;height:" + (bottom - y(from)) + "px" }));
      }
      rows.forEach((e, i) => {
        const a = mid(e.from), b = mid(e.to);
        nodes.push(make("div", {
          className: "arrow " + (b > a ? "right " : "left ") + (e.reply ? "reply " : "") + colour(i),
          style: "top:" + y(i) + "px;left:" + Math.min(a, b) + "%;width:" + Math.abs(a - b) + "%",
        }));
      });
      return nodes;
    });
  }

  const pick = (name) => () => { selected = name; draw(); };
  const phase = (step) => !step || at < step.from ? "pending" : at < step.to ? "running" : "done";

  function drawGraph(siteId) {
    const steps = new Map(), lines = new Map();
    const picture = svg("svg", { width: 432, height: 280, "aria-hidden": "true" });
    for (const [name, paths] of Object.entries(LINES)) {
      const group = svg("g", {}, ...paths.flatMap((path) => {
        const points = path.split(" ").map(Number);
        return [svg("path", { d: "M" + path }), svg("path", { d: arrowhead(points), class: "tip" })];
      }));
      lines.set(name, group);
      picture.append(group);
    }
    const box = (x, y, w) => "left:" + x + "px;top:" + (y + 4) + "px;width:" + w + "px";
    for (const [name, x, y, w] of STEPS) steps.set(name, make("button", { className: "step", style: box(x, y, w), onclick: pick(name) }, name));
    const tables = TABLES.map(([name, x, y, w]) => make("div", { className: "table", style: box(x, y, w) }, name));
    const status = make("span");
    const node = make("div", { className: "scroll" },
      make("div", {}, make("span", { style: "font-weight:600;margin-right:12px" }, nameOf(siteId)), status),
      make("div", { className: "graph" }, picture, ...tables, ...steps.values()));
    return { node, steps, lines, status, picture };
  }

  function drawExecution(rows) {
    const ids = sites.map((s) => s.siteId);
    fill($("ids"), ids, () => ids.map((id) => make("div", { className: "id", title: nameOf(id) }, nameOf(id))));
    fill($("graphs"), ids, () => ids.map((id) => {
      if (!graphs.has(id)) graphs.set(id, drawGraph(id));
      return graphs.get(id).node;
    }));
    const workOf = (id) => run?.work.get(id)?.steps ?? [];
    const { from, to } = run?.axis ?? { from: 0, to: 1 }, percent = (ms) => (ms / (to - from)) * 100;
    fill($("segments"), [ids, from, to, ids.map(workOf)], () => ids.map((id) => make("div", { className: "track" }, ...workOf(id).map((s) => {
      const label = nameOf(id) + " " + s.name + " " + s.ms + " ms";
      const node = make("button", { title: label, ariaLabel: label, onclick: pick(s.name), style: "left:" + percent(s.from - from) + "%;width:" + percent(s.ms) + "%" });
      node.step = s;
      return node;
    }))));
    for (const node of document.querySelectorAll(".track button")) {
      node.className = "seg " + phase(node.step);
      node.ariaPressed = String(node.step.name === selected);
    }
    for (const { siteId, status } of rows) {
      const { steps, lines, status: label, picture } = graphs.get(siteId), work = workOf(siteId);
      const now = work.find((s) => phase(s) === "running");
      label.textContent = now ? now.name : work.length && work.every((s) => phase(s) === "done") ? "done" : status.replaceAll("-", " ");
      label.className = now ? "running" : looks(status) === "failed" ? "failed" : looks(status) === "running" ? "running" : "waiting";
      for (const [name, node] of steps) {
        const state = phase(work.find((s) => s.name === name));
        node.className = "step " + state;
        node.ariaPressed = String(name === selected);
        const line = lines.get(name);
        if (line && line.getAttribute("class") !== state) {
          line.setAttribute("class", state);
          // Shared stretches of line show the busiest step: later drawn is on top.
          const order = ["pending", "done", "running"];
          picture.append(...[...picture.children].sort((a, b) => order.indexOf(a.getAttribute("class")) - order.indexOf(b.getAttribute("class"))));
        }
      }
    }
    const found = ids.map((id) => [id, workOf(id).find((s) => s.name === selected)]), step = found.find(([, s]) => s)?.[1];
    $("stepName").textContent = selected;
    $("stepKind").textContent = step?.kind ?? "";
    $("stepText").textContent = step?.text ?? "";
    fill($("durations"), [selected, found], () => found.map(([id, s]) => make("div", {}, make("span", {}, nameOf(id)), make("span", { className: "mono" }, s ? s.ms.toFixed(1) + " ms" : ""))));

    const idle = !run || run.live || !played(run), shown = Math.min(Math.max(at, from), to);
    $("scrub").disabled = $("replay").disabled = idle;
    $("head").hidden = idle;
    $("head").style.left = percent(shown - from) + "%";
    $("scrub").value = idle ? 1000 : Math.round(percent(shown - from) * 10);
    $("now").textContent = idle ? "" : (shown / 1000).toFixed(3) + " s";
  }

  /** What each site wrote in its own audit log about this question, as the copy in its trace says. */
  function drawAudit() {
    const written = sites.map(({ siteId }) => {
      const { steps = [], entry } = run?.work.get(siteId) ?? {};
      return [siteId, phase(steps.find((s) => s.name === "audit")) === "done" ? entry : undefined];
    });
    fill($("entries"), written, () => written.map(([siteId, entry]) => {
      const id = make("span", { className: "id" }, nameOf(siteId));
      if (!entry) return make("div", { className: "head" }, id);
      return make("details", {}, make("summary", { className: "head" }, id, make("span", { className: "line" }, entry.at + "  " + JSON.stringify(entry.reply))),
        make("div", { className: "scroll" }, make("pre", {}, pretty(entry))));
    }));
  }

  // ---- Doing ----
  const played = (run) => run.events.some((e) => e.claim); // nothing to replay if no site took the question
  function stop() { cancelAnimationFrame(playing); }
  function replay() {
    stop();
    const { from, to } = run.axis;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { at = to; return draw(); }
    // Most runs are over in a blink, so stretch or squeeze each into six seconds.
    const rate = (to - from) / 6000, began = performance.now();
    const tick = () => {
      at = Math.min(to, from + (performance.now() - began) * rate);
      draw();
      if (at < to) playing = requestAnimationFrame(tick);
    };
    tick();
  }

  async function ask() {
    stop();
    run = null;
    at = Infinity;
    $("run").disabled = true;
    $("note").textContent = "";
    try {
      await loadSites();
      // On a new database, hospitals introduce themselves once they are awake.
      for (let i = 0; i < 20 && sites.length === 0; i++) { await wait(1000); await loadSites(); }
      if (sites.length === 0) throw new Error("No hospital has connected yet.");
      const before = sites, start = performance.now(), sent = {};
      const { id } = await call("/api/queries", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ requester: "dev console", purpose: "demo", query }),
      });
      sent.replied = performance.now() - start;
      const look = async () => {
        const [result, timeline] = await Promise.all([call("/api/queries/" + id), call("/api/queries/" + id + "/timeline"), loadSites()]);
        if (result.complete) sent.completed ??= performance.now() - start;
        run = understand(result, timeline, before, sent, true);
        draw();
      };
      do { await look(); await wait(200); } while (!run.result.complete);
      // Traces follow the answers, and only from synthetic sites, so don't wait long for one.
      for (let i = 0; i < 5 && [...run.work.values()].some((w) => w.claimed !== null && w.answered !== null && !w.steps.length); i++) { await wait(200); await look(); }
      run.live = false;
      if (played(run)) replay(); else draw();
    } catch (error) {
      $("note").textContent = error.message;
    } finally {
      $("run").disabled = false;
    }
  }

  $("run").onclick = ask;
  $("replay").onclick = replay;
  $("scrub").oninput = (event) => {
    stop();
    at = run.axis.from + (event.target.value / 1000) * (run.axis.to - run.axis.from);
    draw();
  };
  // Only while someone is looking. Reading the list doesn't wake a sleeping site.
  const refresh = () => { if (!document.hidden && !$("run").disabled) loadSites().catch(() => {}); };
  setInterval(refresh, 5000);
  document.addEventListener("visibilitychange", refresh);
  loadSites().catch((error) => { $("note").textContent = error.message; });
</script>
</body>
</html>
`;
