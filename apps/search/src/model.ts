import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";

type Beta = Anthropic.Beta.Messages.BetaMessage;
export type ModelRequest = Pick<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, "system" | "tools" | "messages"> & {
  /** The shape of the last message, once it stops calling tools. */
  format: Anthropic.Beta.Messages.BetaJSONOutputFormat;
};

/** One turn of the language model. Tests pass a function instead. */
export type Model = (request: ModelRequest, signal: AbortSignal) => Promise<Beta>;

export function claude(options: { apiKey: string; baseURL?: string }): Model {
  const client = new Anthropic({ ...options, timeout: 90_000 });
  return ({ format, ...request }, signal) => client.beta.messages.create({
    // Opus 5.6 needs 30-day retention. The governance principles promise zero
    // retention at model providers, which 5.5 allows once it is agreed with Anthropic.
    model: "claude-opus-5-5",
    max_tokens: 16_000,
    // The API refuses limits such as a largest number, so they go into the descriptions. The caller checks them.
    output_config: { effort: "low", format: { ...format, schema: transformJSONSchema(format.schema) } },
    cache_control: { type: "ephemeral" },
    // Safety filters sometimes decline ordinary biomedical questions. This retries on another model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    ...request,
  }, { signal });
}
