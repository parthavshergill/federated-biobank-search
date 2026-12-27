import type { Query } from "@fbs/contracts";
import { useState } from "react";
import { pretty, type Site } from "./words.ts";

/** The query as the hospitals get it. It can be changed and run with no language model. */
export function QueryEditor({ query, busy, onRun, sites = [] }: { query: Query; busy: boolean; onRun(query: Query): void; sites?: Site[] }) {
  const [text, setText] = useState(() => pretty(query)), [wrong, setWrong] = useState("");
  const run = () => {
    try { onRun(JSON.parse(text) as Query); setWrong(""); } catch { setWrong("This query isn't valid JSON."); }
  };
  return (
    <div className="raw">
      <div>
        <b>Query</b>
        <textarea spellCheck={false} aria-label="Query" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="main" disabled={busy} onClick={run}>Run without AI</button>
        {wrong && <p className="failed" role="alert">{wrong}</p>}
      </div>
      {sites.length > 0 && <div>{sites.map(({ siteId, name, ...said }) => <div key={siteId}><b>{name}</b><pre>{pretty(said)}</pre></div>)}</div>}
    </div>
  );
}
