import type { Query } from "@fbs/contracts";
import { useState } from "react";
import { pretty, type Site } from "./words.ts";

/** The query as the hospitals get it, beside what each of them said. It can be changed and run with no language model. */
export function QueryEditor({ query, busy, writing = false, onRun, sites = [] }: { query: Query; busy: boolean; /** Whether it can be changed from the start. */ writing?: boolean; onRun(query: Query): void; sites?: Site[] }) {
  const [text, setText] = useState(() => pretty(query)), [wrong, setWrong] = useState(""), [editing, setEditing] = useState(writing);
  const [picked, setPicked] = useState<string>(), shown = sites.find((s) => s.siteId === picked) ?? sites[0];
  const run = () => {
    try { onRun(JSON.parse(text) as Query); setWrong(""); setEditing(writing); } catch { setWrong("This query isn't valid JSON."); }
  };
  const said = shown && (({ siteId: _, name: __, ...rest }) => rest)(shown);
  return (
    <div className="raw">
      <div>
        <div className="bar-top"><b>Query</b>{editing ? <button type="button" className="link" disabled={busy} onClick={run}>Run</button> : <button type="button" className="link" onClick={() => setEditing(true)}>Edit</button>}</div>
        {editing ? <textarea spellCheck={false} autoFocus aria-label="Query" value={text} onChange={(e) => setText(e.target.value)} /> : <pre tabIndex={0}>{text}</pre>}
        {wrong && <p className="failed" role="alert">{wrong}</p>}
      </div>
      {shown && <div>
        <div className="bar-top">{sites.map((s) => <button key={s.siteId} type="button" aria-pressed={s === shown} onClick={() => setPicked(s.siteId)}>{s.name}</button>)}</div>
        <pre tabIndex={0}>{pretty(said)}</pre>
      </div>}
    </div>
  );
}
