// One interface for every model provider behind /api/tutor.

import type { LlmProviderName } from "../../../shared/protocol";

/** A conversation turn as the providers take it: user first, roles alternate, last is the user. */
export type LlmMessage = { role: "user" | "assistant"; content: string };

export type LlmEvent =
  | { type: "text"; text: string }
  /** Always the last event of a reply that wasn't aborted. */
  | { type: "stop"; stopReason: string | null };

export type LlmStatus = {
  ready: boolean;
  provider: LlmProviderName | null;
  model: string | null;
  message: string;
};

export interface LlmProvider {
  readonly name: LlmProviderName;
  readonly model: string;
  /**
   * Streams one reply: text deltas, then one stop event. Throws LlmError
   * with a message fit for the learner's screen; when `signal` aborts (the
   * client left) it stops quietly without a stop event.
   */
  streamText(system: string, messages: LlmMessage[], signal: AbortSignal): AsyncIterable<LlmEvent>;
}

export class LlmError extends Error {
  /** Set when the error means the provider can't work until its configuration changes (bad key, unknown model, logged out). */
  readonly disablesProvider: boolean;

  constructor(message: string, options: { disablesProvider?: boolean; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "LlmError";
    this.disablesProvider = options.disablesProvider ?? false;
  }
}
