import type { Query } from "@fbs/contracts";
import type { ReactNode } from "react";
import type { Asked, Entry } from "./conversation.ts";
import { Icon } from "./icons.tsx";
import { QueryEditor } from "./query.tsx";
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

const Card = ({ title, found, children }: { title: string; found: string; children: ReactNode }) => (
  <details className="card"><summary><Icon name="chevron" /><span>{title}</span><span className="muted">{found}</span></summary>{children}</details>
);

/** The assistant's work: open while it goes on, one line once the answer is there. Each search opens to its query and what the hospitals said. */
export function Steps({ entry, busy, onRun }: { entry: Entry; busy: boolean; onRun(query: Query): void }) {
  const { steps, asked, literature, answer, error, direct } = entry, live = !answer && !error, soon = live && next(entry);
  const people = asked.some(countsPeople) || needsPeople(asked.map((a) => a.search.perPatient));
  if (live) return !direct && <ol className="steps">{steps.map((part, i) => <Step key={i} part={part} live={live} people={people} />)}{soon && <Item now title={soon} />}</ol>;
  const papers = literature?.state === "done" ? literature.papers : 0;
  const did = [papers > 0 && `read ${plural(papers, "paper")}`, asked.length > 0 && `ran ${plural(asked.length, "search", "searches")}`].filter(Boolean).join(" and ");
  const card = (a: Asked) => {
    const sum = total(a, (site) => available(a, site, people));
    return <Card key={a.search.number} title={a.change ?? (a.search.label || "Your own query")} found={!a.sites?.result.complete ? "" : sum.sites > 0 ? `${amount(sum, people)} ${people ? "patients" : "specimens"}` : "No count"}>
      <QueryEditor query={a.search.query} busy={busy} onRun={onRun} sites={a.sites?.result.sites ?? []} />
    </Card>;
  };
  // Thoughts alone say nothing that the answer doesn't.
  return did && <details className="done">
    <summary><Icon name="chevron" />{did[0]!.toUpperCase() + did.slice(1)}</summary>
    <div className="cards">
      {steps.map((part, i) => {
        if (part.type === "reasoning") return part.text.trim() && <p key={i} className="muted">{part.text.trim()}</p>;
        if (!("output" in part) || !part.output) return null;
        if (part.type === "tool-find_literature") return <Card key={i} title="PubMed" found={papers ? plural(papers, "paper") : "No answer"}><ul>{part.output.terms.map((text) => <li key={text}>{text}</li>)}</ul></Card>;
        if (part.type !== "tool-search_hospitals") return null;
        const { number } = part.output.search, found = asked.find((a) => a.search.number === number);
        return found && card(found);
      })}
      {asked.filter((a) => a.change).map(card)}
    </div>
  </details>;
}
