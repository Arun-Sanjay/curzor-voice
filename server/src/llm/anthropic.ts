// Claude through the official Anthropic SDK (ANTHROPIC_API_KEY).
//
// Request shape, from the Claude API docs:
// - claude-opus-5-5 always thinks adaptively: no `thinking` param, no
//   budget_tokens, no temperature. effort "low" keeps the thinking short so
//   the first spoken sentence starts sooner.
// - Server-side fallback (beta) re-runs a policy-declined request on a
//   fallback model inside the same stream; only some models support it
//   (claude-haiku-5-5 has none), so it's sent for those only.
// - The persona is a fixed system block with cache_control, so every turn
//   after the first reads it from the prompt cache.
// - No assistant prefill: the last message is always the learner's.

import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages";
import { LlmError, type LlmEvent, type LlmMessage, type LlmProvider } from "./types";

/** Models that accept `fallbacks` with the server-side-fallback-2026-07-01 beta. */
const modelsWithServerSideFallback = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5"]);

export function supportsServerSideFallback(model: string): boolean {
  return modelsWithServerSideFallback.has(model);
}

export const MAX_REPLY_TOKENS = 8000;

/** The request body for one tutor reply (exported for the offline checks). */
export function buildAnthropicStreamParams(model: string, system: string, messages: LlmMessage[]): BetaMessageStreamParams {
  return {
    model,
    max_tokens: MAX_REPLY_TOKENS,
    ...(supportsServerSideFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    output_config: { effort: "low" },
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: messages.map((message) => ({ role: message.role, content: message.content })),
  };
}

/** Turns an SDK error into a short message for the learner's screen. Most specific first. */
export function describeAnthropicError(error: unknown, model: string): LlmError {
  if (error instanceof Anthropic.AuthenticationError) {
    return new LlmError("Claude rejected the API key (ANTHROPIC_API_KEY).", { disablesProvider: true, cause: error });
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new LlmError(`This Claude API key can't use ${model}.`, { disablesProvider: true, cause: error });
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new LlmError(`Claude model not found: ${model} (CURZOR_MODEL).`, { disablesProvider: true, cause: error });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmError("Claude is rate limited right now. Try again in a minute.", { cause: error });
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new LlmError(`Claude couldn't take this request: ${error.message}`, { cause: error });
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new LlmError("Claude is busy right now. Try again in a moment.", { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new LlmError("Claude took too long to answer. Try again.", { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new LlmError("Can't reach Claude. Check the internet connection.", { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    return new LlmError(`Claude error${error.status ? ` ${error.status}` : ""}: ${error.message}`, { cause: error });
  }
  return new LlmError(`Claude failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

export function createAnthropicProvider(apiKey: string, model: string): LlmProvider & { checkAccess(): Promise<LlmError | null> } {
  // Two retries (the SDK default) for 429/5xx before the stream opens; a
  // spoken reply that hasn't started within 90 s is not coming.
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 90_000 });

  return {
    name: "anthropic",
    model,

    /** A free call (no tokens) that proves the key works and can see the model. Null when it does, or when it's only a network problem. */
    async checkAccess() {
      try {
        await client.models.retrieve(model, {}, { timeout: 15_000, maxRetries: 1 });
        return null;
      } catch (error) {
        const described = describeAnthropicError(error, model);
        return described.disablesProvider ? described : null;
      }
    },

    async *streamText(system: string, messages: LlmMessage[], signal: AbortSignal): AsyncIterable<LlmEvent> {
      const stream = client.beta.messages.stream(buildAnthropicStreamParams(model, system, messages), { signal });
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text.length > 0) {
            yield { type: "text", text: event.delta.text };
          }
        }
        const finalMessage = await stream.finalMessage();
        if (finalMessage.stop_reason === "refusal") {
          const category = finalMessage.stop_details?.category ?? "none";
          console.warn(`[tutor] Claude declined the request (refusal, category ${category})`);
        }
        yield { type: "stop", stopReason: finalMessage.stop_reason ?? null };
      } catch (error) {
        if (signal.aborted || error instanceof Anthropic.APIUserAbortError) return;
        throw describeAnthropicError(error, model);
      }
    },
  };
}
