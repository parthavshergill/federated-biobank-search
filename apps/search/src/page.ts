import { STATUS_WORDS } from "./answer.ts";

// Look and type sizes follow the shared style for all of our screens.
const css = `
  :root { --serif: "STIX Two Text", "Times New Roman", serif; --sans: "Libre Franklin", Arial, sans-serif;
    --ink: #16161a; --muted: #5a5a63; --rule: #d4d4d8; --blue: #1a4fb4; --red: #b01020; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: #fff; color: var(--ink); font: 400 16px/1.45 var(--sans); }
  a { color: var(--blue); } a:hover { color: var(--ink); }
  :focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  header { padding: 20px 5vw; border-bottom: 1px solid var(--ink); font-size: 15px; font-weight: 600; }
  main { flex: 1; margin: 0 5vw; max-width: 920px; }
  main:empty { flex: 0 1 30vh; }
  article { padding: 36px 0; border-bottom: 1px solid var(--rule); }
  article:last-child { border: 0; }
  h1, h2 { margin: 0 0 24px; font: 500 clamp(29px, 2.8vw, 40px)/1.1 var(--serif); letter-spacing: -.012em; text-wrap: balance; overflow-wrap: anywhere; }
  h2 { font-size: 26px; line-height: 1.15; }
  .answer p, .answer li { font: 400 20px/1.5 var(--serif); text-wrap: pretty; }
  .answer p { margin: 0 0 20px; }
  .cite { color: inherit; text-decoration: none; font-variant-numeric: tabular-nums; }
  .cite sup { line-height: 0; margin-left: 1px; color: var(--blue); }
  .cite:hover { text-decoration: underline; }
  .scroll { overflow-x: auto; margin: 0 0 24px; }
  table { width: 100%; border-collapse: separate; border-spacing: 0; font: 400 15px/1.4 var(--sans); font-variant-numeric: tabular-nums; }
  th, td { padding: 9px 16px 9px 0; text-align: left; border-bottom: 1px solid var(--rule); }
  th:last-child, td:last-child { padding-right: 0; }
  th { font-weight: 600; border-top: 1px solid var(--ink); border-bottom-color: var(--ink); }
  [align=right] { text-align: right; }
  .answer .references { padding-top: 12px; border-top: 1px solid var(--ink); }
  .answer .references p, .answer .references li { margin: 0; font: 400 14px/1.55 var(--sans); }
  .references ol { margin: 9px 0 0; padding-left: 20px; }
  .references li:target { background: #f3f3f5; }
  .progress { font-size: 15px; } .progress p { margin: 0 0 9px; } .progress table { margin-bottom: 24px; }
  .waiting { color: var(--blue); } .failed { color: var(--red); font-weight: 600; }
  form { position: sticky; bottom: 0; background: #fff; margin: 0 5vw; max-width: 920px; padding: 12px 0 0; border-top: 1px solid var(--ink); display: flex; gap: 16px; align-items: flex-end; }
  textarea { flex: 1; min-width: 0; min-height: 48px; max-height: 30vh; padding: 9px 0; border: 0; resize: none; field-sizing: content; font: 400 20px/1.5 var(--serif); color: var(--ink); background: #fff; }
  textarea:focus-visible { outline: 0; } form:focus-within { border-top: 2px solid var(--blue); padding-top: 11px; }
  textarea::placeholder { color: var(--muted); }
  button { min-height: 48px; padding: 0 22px; border: 1px solid var(--ink); border-radius: 0; background: var(--ink); color: #fff; font: 600 16px var(--sans); cursor: pointer; }
  button:disabled { background: #fff; color: var(--muted); border-color: var(--rule); cursor: default; }
  footer { padding: 12px 5vw 20px; font-size: 14px; color: var(--muted); }
  .hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }`;

const script = `
  const form = document.querySelector("form"), box = form.querySelector("textarea"), button = form.querySelector("button");
  const main = document.querySelector("main"), live = document.querySelector("[role=status]");
  const bad = new Set(${JSON.stringify([STATUS_WORDS.failed, STATUS_WORDS["no-reply"]])});
  const open = new Set(${JSON.stringify([STATUS_WORDS.waiting, STATUS_WORDS.retrying])});
  const history = [];
  const make = (tag, text, className) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  };

  async function ask(question) {
    const article = make("article"), progress = make("div", undefined, "progress"), tables = new Map();
    const note = make("p", "Reading the question", "waiting");
    progress.append(note);
    article.append(make(main.children.length ? "h2" : "h1", question), progress);
    main.append(article);
    article.scrollIntoView();
    live.textContent = "Searching";
    const fail = (message) => { progress.remove(); article.append(make("p", message, "failed")); live.textContent = message; };
    const on = {
      search({ number, about }) {
        const table = make("table"), body = table.createTBody();
        note.before(make("p", about), table);
        note.textContent = "Asking the hospitals. A sleeping one takes a few seconds to wake.";
        tables.set(number, body);
      },
      sites({ number, sites }) {
        tables.get(number).replaceChildren(...sites.map(({ name, status }) => {
          const row = make("tr");
          row.append(make("td", name), make("td", status, bad.has(status) ? "failed" : open.has(status) ? "waiting" : ""));
          row.lastChild.align = "right";
          return row;
        }));
        if (sites.every((s) => !open.has(s.status))) note.textContent = sites.length ? "Writing the answer" : "No hospital is connected yet.";
      },
      answer({ html, turn }) {
        progress.remove();
        const answer = make("div", undefined, "answer");
        answer.innerHTML = html; // Built by the server, which escapes everything the model wrote.
        article.append(answer);
        history.push(turn);
        live.textContent = "Answer ready";
      },
      error: ({ message }) => fail(message),
    };
    let finished = false;
    try {
      const res = await fetch("/api/search", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, history: history.slice(-10) }),
      });
      if (!res.ok) return fail((await res.json().catch(() => ({}))).error ?? "The search did not start. Please try again.");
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
    } catch {}
    if (!finished) fail("The connection was lost. Please try again.");
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    const question = box.value.trim();
    if (!question || button.disabled) return;
    box.value = "";
    button.disabled = true;
    await ask(question);
    button.disabled = false;
    box.placeholder = "Ask a follow-up";
    box.focus({ preventScroll: true });
  };
  box.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };`;

export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Search - The Sample Company</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=STIX+Two+Text:ital,wght@0,400;0,500;1,400&family=Libre+Franklin:wght@400;500;600&display=swap">
<style>${css}</style>
<header>The Sample Company</header>
<main></main>
<p class="hidden" role="status"></p>
<form>
  <label class="hidden" for="question">Question</label>
  <textarea id="question" rows="1" maxlength="1000" required autofocus placeholder="Which type 2 diabetes patients have plasma from before and after starting semaglutide?"></textarea>
  <button>Ask</button>
</form>
<footer>All data is synthetic. Questions go to an AI model, so leave out patient details.</footer>
<script type="module">${script}</script>
</html>
`;
