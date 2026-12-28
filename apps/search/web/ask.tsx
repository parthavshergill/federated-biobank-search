import type { Query } from "@fbs/contracts";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icons.tsx";
import { QueryEditor } from "./query.tsx";

/** The box for a question, with the tools behind its three dots and the assistant's suggestions above the text. */
export function AskForm({ id, label, busy, focus, next = [], literature, onLiterature, query, onAsk, onRun, children }: {
  id: string; label: string; busy: boolean; focus?: boolean; next?: string[]; literature: boolean; onLiterature(on: boolean): void; /** Where someone who writes their own query starts. */ query: Query;
  onAsk(text: string): void; onRun(query: Query): void; children?: ReactNode;
}) {
  const [text, setText] = useState(""), [open, setOpen] = useState<"tools" | "query">();
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const send = () => {
    if (!text.trim() || busy) return;
    setText("");
    setOpen(undefined);
    onAsk(text.trim());
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
  };
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(undefined); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { setOpen(undefined); input.current?.focus(); } };
    addEventListener("pointerdown", press); addEventListener("keydown", escape);
    return () => { removeEventListener("pointerdown", press); removeEventListener("keydown", escape); };
  }, [open]);
  /** Into the box, not sent, so that a number in it can be changed first. */
  const suggest = (suggestion: string) => { setText(suggestion); input.current?.focus(); };

  return (
    <div id={id} className="ask">
      {children}
      <div className="box" ref={box}>
        {open === "tools" && <div className="menu" role="group" aria-label="Tools">
          <button type="button" role="switch" aria-checked={literature} onClick={() => onLiterature(!literature)}>PubMed<i /></button>
          <button type="button" onClick={() => setOpen("query")}>Write a query<Icon name="chevron" /></button>
        </div>}
        {open === "query" && <div className="menu wide"><QueryEditor query={query} busy={busy} writing onRun={(written) => { setOpen(undefined); onRun(written); }} /></div>}
        <form onSubmit={(event) => { event.preventDefault(); send(); }}>
          {next.length > 0 && !text && <div className="next" role="group" aria-label="Suggested follow-ups">{next.map((suggestion) => <button key={suggestion} type="button" disabled={busy} onClick={() => suggest(suggestion)}>{suggestion}</button>)}</div>}
          <textarea ref={input} rows={1} maxLength={1000} required autoFocus={focus} aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <div className="tools">
            <button type="button" aria-label="Tools" aria-expanded={open !== undefined} onClick={() => setOpen(open ? undefined : "tools")}><Icon name="dots" size={16} /></button>
            {literature && <button type="button" className="on" aria-label="Turn off PubMed" onClick={() => onLiterature(false)}>PubMed<Icon name="close" size={10} /></button>}
            <button className="go" aria-label="Send" disabled={busy}><Icon name="send" size={16} /></button>
          </div>
        </form>
      </div>
    </div>
  );
}
