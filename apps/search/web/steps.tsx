import type { ReactNode } from "react";
import type { Entry } from "./conversation.ts";
import { amount, available, countsPeople, needsPeople, total, waiting } from "./words.ts";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Item({ now, title, children }: { now: boolean; title: string; children?: ReactNode }) {
  return <li className={now ? "now" : undefined}><p>{title}</p>{children}</li>;
}

function Step({ part, live, people }: { part: Entry["steps"][number]; live: boolean; people: boolean }): ReactNode {
  if (part.type === "reasoning") return part.text.trim() && <li className="thought"><p>{part.text.trim()}</p></li>;
  if (part.type === "tool-find_literature" && part.state === "input-available") return live && <Item now title="Searching PubMed" />;
  if (!("output" in part) || !part.output) return null;
  if (part.type === "tool-find_literature") {
    const { output } = part, { state, terms } = output;
    return (
      <Item now={live && state === "searching"} title={output.state === "done" ? `Read ${plural(output.papers, "paper")} on PubMed` : state === "failed" ? "PubMed didn't answer" : "Searching PubMed"}>
        <ul>{terms.map((text) => <li key={text}>{text}</li>)}</ul>
      </Item>
    );
  }
  if (part.type !== "tool-search_hospitals") return null;
  const asked = part.output, sites = asked.sites?.result.sites ?? [], open = !asked.sites?.result.complete;
  const sum = total(asked, (site) => available(asked, site, people)), answered = sites.filter((s) => !waiting(s)).length;
  return (
    <Item now={live && open} title={asked.search.label}>
      <p className="small muted">{open
        ? sites.length === 0 ? "Asking the hospitals" : `${answered} of ${plural(sites.length, "hospital")} answered`
        : sum.sites > 0 ? `${amount(sum, people)} ${people ? "patients" : "specimens"}` : "No hospital gave a count"}</p>
    </Item>
  );
}

/** What is happening while no step shows it. */
function next({ steps, asked, literature }: Entry): string | undefined {
  const running = steps.some((p) => (p.type === "tool-find_literature" && p.state === "input-available")
    || ("output" in p && p.output && p.state === "output-available" && p.preliminary));
  if (running) return undefined;
  return asked.length > 0 ? "Writing the answer" : literature ? "Planning the study" : "Thinking";
}

/** The assistant's work: open while it goes on, one line once the answer is there. */
export function Steps({ entry }: { entry: Entry }) {
  const { steps, asked, literature, answer, error } = entry, live = !answer && !error, soon = live && next(entry);
  const planned = asked.filter((a) => !a.change), people = planned.some(countsPeople) || needsPeople(planned.map((a) => a.search.perPatient));
  const list = <ol className="steps">{steps.map((part, i) => <Step key={i} part={part} live={live} people={people} />)}{soon && <Item now title={soon} />}</ol>;
  if (live) return list;
  const papers = literature?.state === "done" ? literature.papers : 0, searches = planned.length;
  const did = [papers > 0 && `read ${plural(papers, "paper")}`, searches > 0 && `ran ${plural(searches, "search", "searches")}`].filter(Boolean).join(" and ");
  if (!did && !steps.some((p) => p.type === "reasoning" && p.text.trim())) return null;
  return <details className="done"><summary>{did ? did[0]!.toUpperCase() + did.slice(1) : "Thought about your question"}</summary>{list}</details>;
}
