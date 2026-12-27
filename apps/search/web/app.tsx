import type { Query } from "@fbs/contracts";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useConversation } from "./conversation.ts";
import { QueryEditor } from "./query.tsx";
import { Result } from "./result.tsx";

const EXAMPLES = [
  "We're developing a plasma ctDNA assay to detect breast cancer relapse early. Which specimens do we need?",
  "I want to train a model that predicts response to semaglutide from plasma proteins",
  "Breast cancer patients with plasma from before and after metastasis",
];
/** A starting point for people who write their own. */
const STARTER: Query = {
  version: 5, intendedUse: ["academic-research"],
  has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }],
  specimenGroups: [{ types: [{ system: "SNOMED", code: "119361006" }] }],
  breakdown: "donor-age",
};

function AskForm({ id, label, button, busy, focus, onAsk }: { id: string; label: string; button: string; busy: boolean; focus?: boolean; onAsk(text: string): void }) {
  const [text, setText] = useState("");
  const send = () => {
    if (!text.trim() || busy) return;
    setText("");
    onAsk(text.trim());
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
  };
  return (
    <form id={id} onSubmit={(event) => { event.preventDefault(); send(); }}>
      <textarea rows={1} maxLength={1000} required autoFocus={focus} aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
      <button className="main" disabled={busy}>{button}</button>
    </form>
  );
}

export function App() {
  const talk = useConversation();
  const { entries, busy, full } = talk;
  const [literature, setLiterature] = useState(true);
  /** The hospital whose storefront led here. A request starts with it. */
  const [from, setFrom] = useState<string>();
  const end = useRef<HTMLElement>(null);
  useEffect(() => { if (entries.length > 0) end.current?.lastElementChild?.scrollIntoView(); }, [entries.length]);
  // A link from the catalog brings a query. Out of the address first, so that a reload doesn't ask again.
  useEffect(() => {
    const given = new URLSearchParams(location.search), text = given.get("query");
    if (!text) return;
    history.replaceState(null, "", location.pathname);
    setFrom(given.get("from") ?? undefined);
    try { talk.run(JSON.parse(text) as Query, given.get("title")?.slice(0, 200)); } catch { /* A broken link leaves an empty search page. */ }
  }, []);
  const ask = (text: string) => talk.ask(text, literature);
  const last = entries.at(-1);
  const state = !last ? "" : last.error ?? (busy ? "Searching" : "Results ready");

  return (
    <>
      <header><a href="/">The Sample Company</a><nav><a href="/catalog">Catalog</a><a href="/console">Console</a></nav></header>
      {entries.length === 0 && (
        <section id="home">
          <h1>What specimens do you need?</h1>
          <AskForm id="ask" label="Your goal, or the specimens you need" button="Search" busy={busy} focus onAsk={ask} />
          <label className="switch"><input type="checkbox" checked={literature} onChange={(e) => setLiterature(e.target.checked)} />Read PubMed when I describe a goal</label>
          <ul>{EXAMPLES.map((text) => <li key={text}><button className="link" onClick={() => ask(text)}>{text}</button></li>)}</ul>
          <details><summary>Write a query without AI</summary><QueryEditor query={STARTER} busy={busy} onRun={(query) => talk.run(query)} /></details>
        </section>
      )}
      <main ref={end}>
        {entries.map((entry, i) => (
          <Result key={entry.key} from={from} entry={entry} entries={entries} first={i === 0} busy={busy} full={full} onAsk={ask} onChange={(query, text) => talk.change(entry.key, query, text)} />
        ))}
      </main>
      <p className="hidden" role="status">{state}</p>
      {entries.length > 0 && !full && <AskForm id="follow" label="Ask a follow-up" button="Ask" busy={busy} onAsk={ask} />}
      {full && <p id="end">You've reached the end of this search. <a href="/">Start a new one</a>.</p>}
      <footer>All data is synthetic. We send your questions to an AI model and its search terms to PubMed, so leave out patient details.</footer>
    </>
  );
}
