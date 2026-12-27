import type { Query } from "@fbs/contracts";
import { useRef, useState } from "react";
import type { SearchEvent, Turn } from "../src/agent.ts";

type Of<T extends SearchEvent["type"]> = Extract<SearchEvent, { type: T }>;

/** One query to the hospitals and what they said. */
export interface Asked {
  search: Of<"search">;
  /** Missing until the first hospital has been heard from. */
  sites?: Of<"sites">;
  /** What the researcher changed, if they and not the assistant sent it. */
  change?: string;
}

/** A question and everything that came back for it. */
export interface Entry {
  key: number;
  title: string;
  /** Written by the researcher as a query, so there is no assistant to wait for. */
  direct: boolean;
  literature?: Of<"literature">;
  design?: Of<"design">;
  asked: Asked[];
  answer?: Of<"answer">;
  error?: string;
  /** A change that is being asked now, or that failed. */
  changing?: { text: string; error?: string };
}

const MAX_TURNS = 10, MAX_SEARCHES = 20;

async function* read(body: object): AsyncGenerator<SearchEvent> {
  const res = await fetch("/api/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    const said = (await res.json().catch(() => ({}))) as { error?: string };
    return yield { type: "error", message: said.error ?? "The search didn't start. Please try again." };
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ""; ;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield JSON.parse(line) as SearchEvent;
  }
}

function add(entry: Entry, event: SearchEvent, change?: string): Entry {
  switch (event.type) {
    case "literature": return { ...entry, literature: event };
    case "design": return { ...entry, design: event };
    case "search": return { ...entry, asked: [...entry.asked, { search: event, ...(change && { change }) }] };
    case "sites": return { ...entry, asked: entry.asked.map((a) => (a.search.number === event.number ? { ...a, sites: event } : a)) };
    // A changed query brings no answer of its own, so the one there stays.
    case "answer": return change ? entry : { ...entry, answer: event };
    case "error": return change ? { ...entry, changing: { text: change, error: event.message } } : { ...entry, error: event.message };
  }
}

/** The conversation, and the ways to add to it. */
export function useConversation() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const history = useRef<Turn[]>([]), keys = useRef(0), running = useRef(false);

  async function follow(key: number, body: object, change?: string): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    const update = (step: (entry: Entry) => Entry) => setEntries((all) => all.map((e) => (e.key === key ? step(e) : e)));
    let turn: Turn | undefined, ended = false;
    try {
      for await (const event of read({ ...body, history: history.current })) {
        update((entry) => add(entry, event, change));
        if (event.type === "answer") turn = event.turn;
        ended ||= event.type === "answer" || event.type === "error";
      }
    } catch (error) { console.error(error); }
    if (!ended) update((entry) => add(entry, { type: "error", message: "We lost the connection. Please try again." }, change));
    if (turn) {
      // A changed query joins the question it came from, so the assistant can still refer to it.
      const last = history.current.at(-1);
      if (change && last && last.searches.length < MAX_SEARCHES) last.searches.push(...turn.searches);
      else history.current.push(turn);
      if (change) update(({ changing: _, ...entry }) => entry);
    }
    running.current = false;
    setBusy(false);
    return turn !== undefined;
  }

  const start = (title: string, body: object, direct: boolean) => {
    const key = ++keys.current;
    if (!running.current) setEntries((all) => [...all, { key, title, direct, asked: [] }]);
    return follow(key, body);
  };
  return {
    entries, busy, full: history.current.length >= MAX_TURNS,
    ask: (question: string, literature: boolean) => start(question, { question, literature }, false),
    run: (query: Query) => start("Your own query", { query }, true),
    /** Asks a changed query beside the ones already there, with no language model. */
    change: (key: number, query: Query, text: string) => {
      if (running.current) return;
      setEntries((all) => all.map((e) => (e.key === key ? { ...e, changing: { text } } : e)));
      return follow(key, { query }, text);
    },
  };
}
export type Conversation = ReturnType<typeof useConversation>;
