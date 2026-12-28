import { useChat } from "@ai-sdk/react";
import type { Query } from "@fbs/contracts";
import { DefaultChatTransport } from "ai/ui";
import type { View } from "../src/view.ts";
import type { Answer, Asked as Sent, Card, Reading, SearchMessage, Turn } from "../src/agent.ts";

/** One query to the hospitals and what they said. */
export interface Asked extends Sent {
  /** What the researcher changed, if they and not the assistant sent it. */
  change?: string;
}

/** A question and everything that came back for it. */
export interface Entry {
  key: string;
  title: string;
  /** Written by the researcher as a query, so there is no assistant to wait for. */
  direct: boolean;
  /** The assistant's thoughts and tool calls, in the order they came. */
  steps: SearchMessage["parts"];
  literature?: Reading;
  view?: View;
  asked: Asked[];
  /** Searches counted one condition at a time, by their number. */
  funnel: Map<number, Asked[]>;
  answer?: Answer;
  error?: string;
  /** A change that is being asked now, or that failed. */
  changing?: { text: string; error?: string };
}

const MAX_TURNS = 10, MAX_SEARCHES = 20;

/** What the server said when it refused a question, if that is why it failed. */
function said(error: Error | undefined): string {
  try { return (JSON.parse(error!.message) as { error: string }).error; } catch { return "We lost the connection. Please try again."; }
}

/** The page's entries. A changed query joins the question it came from. */
function entriesOf(messages: SearchMessage[], busy: boolean, failure: Error | undefined): Entry[] {
  const entries: Entry[] = [];
  for (const [i, { id, role, parts, metadata }] of messages.entries()) {
    if (role !== "user") continue;
    const reply = messages[i + 1]?.role === "assistant" ? messages[i + 1]!.parts : [], last = i >= messages.length - 2;
    const asked: Asked[] = [], got: Partial<Entry> = {};
    for (const part of reply) {
      if (part.type === "data-answer") got.answer = part.data;
      if (part.type === "data-error") got.error = part.data;
      if (!("output" in part) || !part.output) continue;
      if (part.type === "tool-find_literature") got.literature = part.output;
      if (part.type === "tool-show_page") got.view = part.output;
      if (part.type === "tool-search_hospitals") asked.push(part.output);
    }
    if (!got.answer && !(busy && last)) got.error ??= said(last ? failure : undefined);
    const { change, query, funnel } = metadata ?? {};
    if (!change) {
      entries.push({ key: id, title: parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""), direct: query !== undefined, steps: reply, asked, funnel: new Map(), ...got });
      continue;
    }
    const entry = entries.find((e) => e.key === change.of)!;
    if (funnel === undefined) entry.asked.push(...asked.map((a) => ({ ...a, change: change.text })));
    // One that failed can be tried again.
    else if (asked.length > 0 && !got.error) entry.funnel.set(funnel, asked);
    entry.changing = got.answer ? undefined : { text: change.text, error: got.error };
  }
  return entries;
}

/** What the server needs to go on: every finished turn, with changed queries counted to the turn before them. */
function historyOf(messages: SearchMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const [i, { parts }] of messages.entries()) {
    const turn = parts.find((p) => p.type === "data-answer")?.data.turn, last = turns.at(-1);
    if (!turn) continue;
    if (messages[i - 1]?.metadata?.change && last && last.searches.length + turn.searches.length <= MAX_SEARCHES) turns[turns.length - 1] = { ...last, searches: [...last.searches, ...turn.searches] };
    else turns.push(turn);
  }
  return turns;
}

const transport = new DefaultChatTransport<SearchMessage>({
  api: "/api/search",
  prepareSendMessagesRequest({ messages }) {
    const { parts, metadata } = messages.at(-1)!, history = historyOf(messages);
    const question = parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
    return { body: metadata?.query ? { query: metadata.query, history, ...(metadata.funnel !== undefined && { funnel: true }) } : { question, literature: metadata?.literature, card: metadata?.card, history } };
  },
});

/** The conversation, and the ways to add to it. */
export function useConversation() {
  const { messages, sendMessage, status, error } = useChat<SearchMessage>({ transport });
  const busy = status === "submitted" || status === "streaming";
  const send = (text: string, metadata: SearchMessage["metadata"]) => { if (!busy) void sendMessage({ text, metadata }); };
  return {
    entries: entriesOf(messages, busy, error), busy, full: historyOf(messages).length >= MAX_TURNS,
    ask: (question: string, literature: boolean, card: Card | undefined) => send(question, { literature, card }),
    run: (query: Query, title = "Your own query") => send(title, { query }),
    /** Asks a changed query beside the ones already there, with no language model. */
    change: (of: string, query: Query, text: string) => send(text, { query, change: { of, text } }),
    /** Counts one of its searches a condition at a time, also without a model. */
    funnel: (of: string, { search: { number, query } }: Asked) => send("Funnel", { query, change: { of, text: "Funnel" }, funnel: number }),
  };
}
