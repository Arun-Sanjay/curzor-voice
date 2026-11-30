// Picks the tutor's model provider from the settings and keeps an honest
// status for /api/config:
//   ANTHROPIC_API_KEY set          → Claude API (key checked once at startup, free call)
//   else CURZOR_USE_CLAUDE_CODE=1  → the logged-in Claude Code (local development)
//   else                           → none: the web app answers from the skill pack

import type { ServerSettings } from "../config";
import { createAnthropicProvider } from "./anthropic";
import { createClaudeCodeProvider } from "./claudeCode";
import { LlmError, type LlmEvent, type LlmMessage, type LlmProvider, type LlmStatus } from "./types";

export type LlmService = {
  status(): LlmStatus;
  /** The provider to use now, or null when none is ready. */
  provider(): LlmProvider | null;
  /** Background checks (key validity, Claude Code login). Never throws. */
  initialize(): Promise<void>;
  close(): void;
};

export function createLlmService(settings: ServerSettings, systemPrompt: string): LlmService {
  if (settings.anthropicApiKey) {
    const anthropic = createAnthropicProvider(settings.anthropicApiKey, settings.model);
    let status: LlmStatus = { ready: true, provider: "anthropic", model: settings.model, message: `Claude ready (${settings.model})` };
    const disable = (message: string) => {
      status = { ready: false, provider: null, model: null, message };
    };
    // A bad key or model should flip the flag, not fail every request the same way.
    const watched: LlmProvider = {
      name: anthropic.name,
      model: anthropic.model,
      async *streamText(system: string, messages: LlmMessage[], signal: AbortSignal): AsyncIterable<LlmEvent> {
        try {
          yield* anthropic.streamText(system, messages, signal);
        } catch (error) {
          if (error instanceof LlmError && error.disablesProvider) disable(error.message);
          throw error;
        }
      },
    };
    return {
      status: () => status,
      provider: () => (status.ready ? watched : null),
      async initialize() {
        const problem = await anthropic.checkAccess();
        if (problem) {
          disable(problem.message);
          console.error(`[tutor] ${problem.message}`);
        }
      },
      close() {},
    };
  }

  if (settings.useClaudeCode) {
    const claudeCode = createClaudeCodeProvider(settings.model);
    return {
      status: () => claudeCode.status(),
      provider: () => (claudeCode.status().ready ? claudeCode : null),
      async initialize() {
        const status = await claudeCode.initialize(systemPrompt);
        console.log(`[tutor] ${status.message}`);
      },
      close: () => claudeCode.close(),
    };
  }

  const notConfigured: LlmStatus = { ready: false, provider: null, model: null, message: "Claude key not set (ANTHROPIC_API_KEY)" };
  return {
    status: () => notConfigured,
    provider: () => null,
    async initialize() {},
    close() {},
  };
}
