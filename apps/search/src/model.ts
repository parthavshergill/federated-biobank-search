import { createAnthropic, type AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { defaultSettingsMiddleware, isStepCount, Output, streamText, toUIMessageStream, wrapLanguageModel, type LanguageModel, type ModelMessage, type OnLanguageModelCallEndCallback, type ToolSet, type UIMessageChunk } from "ai";
import type { z } from "zod";

/** Tests pass a stand-in. */
export type Model = Exclude<LanguageModel, string>;

export function claude({ apiKey, baseURL }: { apiKey: string; baseURL?: string }): Model {
  const anthropic = {
    effort: "low",
    // Without this the page would sit still while the model thinks.
    thinking: { type: "adaptive", display: "summarized" },
    cacheControl: { type: "ephemeral" },
    // Safety filters sometimes decline ordinary biomedical questions. This retries on another model.
    fallbacks: "default",
    // The other way forces a tool call, which this model refuses.
    structuredOutputMode: "outputFormat",
  } satisfies AnthropicLanguageModelOptions;
  return wrapLanguageModel({
    // Opus 5.6 needs 30-day retention. The governance principles promise zero retention at model
    // providers, which 5.5 allows once it is agreed with Anthropic. For the same reason, never turn
    // on the provider's `thread` option. Sonnet 5.6 was tried too: docs/decisions.md says how it did.
    model: createAnthropic({ apiKey, ...(baseURL && { baseURL }) })("claude-opus-5-5"),
    middleware: defaultSettingsMiddleware({ settings: { maxOutputTokens: 16_000, providerOptions: { anthropic } } }),
  });
}

// The instructions list every code, about 100,000 tokens. Marked by themselves, they are read once
// an hour for everyone. The setting above marks only the end of a conversation, which no other one shares.
const shared = { anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } } satisfies AnthropicLanguageModelOptions };

/** The provider's safety filters declined the question. */
export class Declined extends Error {}

export interface Talk<T> {
  model: Model;
  instructions: string;
  tools: ToolSet;
  messages: ModelMessage[];
  /** The shape of the last message, once it stops calling tools. */
  last: z.ZodType;
  maxTurns: number;
  /** Whether it has to answer with what it has. */
  enough?: () => boolean;
  signal: AbortSignal;
  /** Called with each reply before any of its tools run. */
  onReply?: OnLanguageModelCallEndCallback;
  /** Reads the last message, or says what is wrong with it so that the model can write it again. */
  check(text: string): { value: T } | { wrong: string };
}

/** Lets the model call tools until its last message passes the check. Returns nothing if it runs out of turns. */
export async function* converse<T>({ model, instructions, tools, messages, last, maxTurns, enough, signal, onReply, check }: Talk<T>): AsyncGenerator<UIMessageChunk, T | undefined> {
  for (let left = maxTurns; left > 0;) {
    const result = streamText({
      model, instructions: { role: "system", content: instructions, providerOptions: shared }, tools, messages, output: Output.object({ schema: last }), stopWhen: isStepCount(left),
      // The last turn is for the answer. Otherwise a model that keeps calling tools leaves none.
      prepareStep: ({ stepNumber }) => (stepNumber === left - 1 || enough?.() ? { toolChoice: "none" } : {}),
      abortSignal: signal, timeout: { stepMs: 90_000 }, onLanguageModelCallEnd: onReply,
      onError: () => {}, // It is thrown below.
    });
    let failure: unknown;
    yield* toUIMessageStream({ stream: result.stream, tools, onError: (error) => { failure = error; return "failed"; } });
    signal.throwIfAborted();
    const [reason, raw, steps] = await Promise.all([result.finishReason, result.rawFinishReason, result.steps]).catch((error: unknown) => { throw failure ?? error; });
    if (raw === "schema_enforcement_failed") {
      // The last reply broke off outside its schema, and asking again usually works. It must not be sent back.
      const said = await result.responseMessages;
      messages = [...messages, ...said.slice(0, said.findLastIndex((m) => m.role === "tool") + 1)];
      left -= steps.length;
      continue;
    }
    if (reason === "content-filter") throw new Declined();
    if (reason === "tool-calls") return undefined;
    if (reason !== "stop") throw failure ?? new Error(`the model stopped early: ${reason}`);
    const checked = check(await result.text);
    if ("value" in checked) return checked.value;
    messages = [...messages, ...await result.responseMessages, { role: "user", content: checked.wrong }];
    left -= steps.length;
  }
  return undefined;
}
