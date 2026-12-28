import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface Tab { name: string; content: ReactNode }

/** One part of the results at a time. The first tab sets the height and the others scroll inside it, so the page stays where it is. */
export function Panel({ id, tabs, at, onTab }: { id: string; tabs: Tab[]; at: number; onTab(at: number): void }) {
  const list = useRef<HTMLDivElement>(null), shown = Math.min(at, tabs.length - 1);
  const key = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const to = (shown + step + tabs.length) % tabs.length;
    onTab(to);
    (list.current?.children[to] as HTMLElement | undefined)?.focus();
  };
  return (
    <section className="panel">
      <div role="tablist" ref={list} onKeyDown={key}>{tabs.map(({ name }, i) => (
        <button key={name} type="button" role="tab" id={`${id}-tab-${i}`} aria-controls={`${id}-${i}`} aria-selected={i === shown} tabIndex={i === shown ? 0 : -1} onClick={() => onTab(i)}>{name}</button>
      ))}</div>
      <div className="sheet">{tabs.map(({ name, content }, i) => (
        <div key={name} role="tabpanel" id={`${id}-${i}`} aria-labelledby={`${id}-tab-${i}`} className={i === shown ? undefined : "away"} tabIndex={i === shown ? 0 : undefined}>{content}</div>
      ))}</div>
    </section>
  );
}
