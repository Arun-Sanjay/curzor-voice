// Claude through the learner's own logged-in Claude Code (CURZOR_USE_CLAUDE_CODE=1,
// local development only: it lets the builder record the demo without an API
// key; Docker never uses it).
//
// The Agent SDK runs Claude Code as a subprocess, and spawning one costs
// about 2.5 s. So one session is always started ahead: a query() in
// streaming-input mode whose prompt queue is still empty. accountInfo() on
// it proves the login without spending a token. A tutor request takes that
// ready session, pushes its one message, reads one reply, and closes it;
// the next session starts warming at once. Each reply still runs in a fresh
// process with no memory of earlier ones (one query() per request), and the
// conversation so far travels inside the prompt.
//
// Options follow the Mac app's bridge (bridge/src/claudeChatSession.ts):
// no tools, no settings files, no MCP servers, no claude.ai connectors, a
// permission mode that never prompts, the persona as the whole system prompt.

import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Options, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { LlmError, type LlmEvent, type LlmMessage, type LlmProvider, type LlmStatus } from "./types";

type AgentSdk = typeof import("@anthropic-ai/claude-agent-sdk");

/** A turn with no message from Claude Code for this long is treated as hung. */
const inactivityTimeoutMilliseconds = 60_000;
const loginCheckTimeoutMilliseconds = 30_000;

/** Interactive tools that must never stall a headless session (a second line of defence after tools: []). */
const alwaysDisallowedToolNames = ["AskUserQuestion", "ExitPlanMode", "EnterPlanMode"];

/** The subprocess environment: ours minus API credentials, so Claude Code uses the subscription login. */
function subscriptionOnlyEnvironment(): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = { ...process.env };
  // Claude Code prefers an API key over the login; a placeholder key would break it.
  delete environment.ANTHROPIC_API_KEY;
  delete environment.ANTHROPIC_AUTH_TOKEN;
  environment.CLAUDE_AGENT_SDK_CLIENT_APP = "curzor-voice/0.1";
  // Keep the persona clean: no auto-memory and no CLAUDE.md files leaking in.
  environment.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  environment.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  return environment;
}

/** An empty folder to run in, so no project files are ever in view. */
function isolatedWorkingDirectory(): string {
  const directory = path.join(os.tmpdir(), "curzor-voice-claude-code");
  mkdirSync(directory, { recursive: true });
  return directory;
}

/**
 * The whole request as one prompt: earlier turns as a transcript, then the
 * last user message (the context block and the learner's words).
 */
export function flattenForSinglePrompt(messages: LlmMessage[]): string {
  const last = messages[messages.length - 1];
  if (!last) return "";
  const earlier = messages.slice(0, -1);
  if (earlier.length === 0) return last.content;
  const transcript = earlier.map((message) => `${message.role === "user" ? "Learner" : "Curzor (you)"}: ${message.content}`).join("\n\n");
  return `<conversation_so_far>\n${transcript}\n</conversation_so_far>\n\n${last.content}`;
}

/** The prompt queue the SDK reads; it stays empty until the session is used. */
class PromptQueue implements AsyncIterable<SDKUserMessage> {
  private pending: SDKUserMessage[] = [];
  private waitingReader: ((result: IteratorResult<SDKUserMessage>) => void) | null = null;
  private closed = false;

  push(message: SDKUserMessage): void {
    if (this.waitingReader) {
      const reader = this.waitingReader;
      this.waitingReader = null;
      reader({ value: message, done: false });
    } else {
      this.pending.push(message);
    }
  }

  close(): void {
    this.closed = true;
    this.waitingReader?.({ value: undefined, done: true });
    this.waitingReader = null;
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const message = this.pending.shift();
        if (message) return Promise.resolve({ value: message, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waitingReader = resolve));
      },
    };
  }
}

type Session = { query: Query; queue: PromptQueue; systemPrompt: string };

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The session's messages, ending quietly instead of throwing when the
 * iteration fails because we stopped it ourselves (the client left, or the
 * watchdog gave up on a hung process).
 */
async function* readMessages(query: Query, wasAborted: () => boolean, wasHung: () => boolean): AsyncGenerator<SDKMessage> {
  try {
    yield* query;
  } catch (error) {
    if (wasAborted() || wasHung()) return;
    throw error;
  }
}

/** Claude Code's assistant error codes, as words for the learner's screen. */
function describeAssistantError(code: string): LlmError {
  switch (code) {
    case "authentication_failed":
    case "oauth_org_not_allowed":
      return new LlmError("Claude Code is not logged in. Run `claude` in a terminal, log in, then restart the server.", { disablesProvider: true });
    case "account_on_hold":
    case "billing_error":
    case "verification_required":
      return new LlmError("Claude Code can't answer: check the Claude account (billing or verification).", { disablesProvider: true });
    case "model_not_found":
      return new LlmError("Claude Code can't use this model (CURZOR_MODEL).", { disablesProvider: true });
    case "rate_limit":
      return new LlmError("Claude is rate limited right now. Try again in a minute.");
    case "overloaded":
    case "server_error":
      return new LlmError("Claude is busy right now. Try again in a moment.");
    default:
      return new LlmError(`Claude Code failed (${code}).`);
  }
}

export type ClaudeCodeProvider = LlmProvider & {
  /** Loads the SDK and checks the login; resolves with the status to show. */
  initialize(systemPrompt: string): Promise<LlmStatus>;
  status(): LlmStatus;
  close(): void;
};

export function createClaudeCodeProvider(model: string): ClaudeCodeProvider {
  let sdk: AgentSdk | null = null;
  let currentStatus: LlmStatus = { ready: true, provider: "claude-code", model, message: `Claude Code login (${model}, local development)` };
  let nextSession: Promise<Session | null> | null = null;
  let closed = false;
  const workingDirectory = isolatedWorkingDirectory();

  const markNotReady = (message: string) => {
    currentStatus = { ready: false, provider: null, model: null, message };
  };

  // The SDK is an optional dependency (never installed in Docker): load it on first use, once.
  let sdkLoading: Promise<boolean> | null = null;
  const loadSdk = (): Promise<boolean> => {
    sdkLoading ??= import("@anthropic-ai/claude-agent-sdk").then(
      (loaded) => {
        sdk = loaded;
        return true;
      },
      (error: unknown) => {
        markNotReady("Claude Code SDK not installed (npm install in server/), and the Claude key is not set (ANTHROPIC_API_KEY)");
        console.error(`[claude-code] can't load @anthropic-ai/claude-agent-sdk: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      },
    );
    return sdkLoading;
  };

  const buildOptions = (systemPrompt: string): Options => ({
    cwd: workingDirectory,
    model,
    env: subscriptionOnlyEnvironment(),
    systemPrompt: { type: "custom", prompt: systemPrompt },
    // No user, project or local settings: nothing from the builder's own Claude Code setup applies.
    settingSources: [],
    settings: { disableClaudeAiConnectors: true, syncClaudeAiSkills: false, syncClaudeAiPlugins: false },
    tools: [],
    disallowedTools: alwaysDisallowedToolNames,
    mcpServers: {},
    strictMcpConfig: true,
    // dontAsk: anything not pre-approved is denied instead of prompting, so it can never stall.
    permissionMode: "dontAsk",
    includePartialMessages: true,
    persistSession: false,
    maxTurns: 1,
    // claude-opus-5-5 always thinks adaptively; low effort keeps spoken replies quick.
    effort: "low",
    stderr: (text) => {
      const trimmed = text.trim();
      if (trimmed) console.error(`[claude-code] ${trimmed.slice(0, 400)}`);
    },
  });

  /** Starts a Claude Code process and waits until it's initialized and logged in. */
  const startSession = async (systemPrompt: string): Promise<Session> => {
    if (!sdk) throw new LlmError("The Claude Agent SDK is not loaded.");
    const queue = new PromptQueue();
    const query = sdk.query({ prompt: queue, options: buildOptions(systemPrompt) });
    try {
      const account = await withTimeout(query.accountInfo(), loginCheckTimeoutMilliseconds, "Claude Code took too long to start");
      const loggedIn = Boolean(account.email || account.subscriptionType) || (account.tokenSource !== undefined && account.tokenSource !== "none") || (account.apiKeySource !== undefined && account.apiKeySource !== "none");
      if (!loggedIn) {
        throw new LlmError("Claude Code is not logged in. Run `claude` in a terminal, log in, then restart the server.", { disablesProvider: true });
      }
      return { query, queue, systemPrompt };
    } catch (error) {
      queue.close();
      query.close();
      if (error instanceof LlmError) throw error;
      throw new LlmError(`Claude Code didn't start: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };

  const warmNextSession = (systemPrompt: string) => {
    if (closed || nextSession) return;
    nextSession = startSession(systemPrompt).catch((error: unknown) => {
      if (error instanceof LlmError && error.disablesProvider) markNotReady(error.message);
      console.error(`[claude-code] warm-up failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
  };

  /** The warmed session if it matches, else a fresh one. Starts warming the next either way. */
  const takeSession = async (systemPrompt: string): Promise<Session> => {
    const warming = nextSession;
    nextSession = null;
    const warmed = warming ? await warming : null;
    warmNextSession(systemPrompt);
    if (warmed && warmed.systemPrompt === systemPrompt) return warmed;
    if (warmed) {
      warmed.queue.close();
      warmed.query.close();
    }
    return startSession(systemPrompt);
  };

  async function* readReply(session: Session, prompt: string, signal: AbortSignal): AsyncGenerator<LlmEvent> {
    const { query, queue } = session;
    const stop = () => {
      queue.close();
      query.close();
    };
    signal.addEventListener("abort", stop, { once: true });
    let lastMessageAt = Date.now();
    let hung = false;
    const watchdog = setInterval(() => {
      if (Date.now() - lastMessageAt > inactivityTimeoutMilliseconds) {
        hung = true;
        stop();
      }
    }, 5_000);

    let sawTextDelta = false;
    let stopReason: string | null = null;
    try {
      queue.push({ type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null });
      for await (const message of readMessages(query, () => signal.aborted, () => hung)) {
        lastMessageAt = Date.now();
        if (message.type === "stream_event") {
          if (message.parent_tool_use_id !== null) continue;
          const event = message.event;
          if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text.length > 0) {
            sawTextDelta = true;
            yield { type: "text", text: event.delta.text };
          } else if (event.type === "message_delta" && event.delta.stop_reason) {
            stopReason = event.delta.stop_reason;
          }
          continue;
        }
        if (message.type === "assistant" && message.parent_tool_use_id === null) {
          if (message.error) throw describeAssistantError(message.error);
          // Only when partial messages didn't stream (they normally do).
          if (!sawTextDelta) {
            for (const block of message.message.content) {
              if (block.type === "text" && block.text.length > 0) yield { type: "text", text: block.text };
            }
          }
          continue;
        }
        if (message.type === "result") {
          if (message.subtype === "success" && !message.is_error) {
            yield { type: "stop", stopReason: message.stop_reason ?? stopReason };
            return;
          }
          const detail = message.subtype === "success" ? message.result : message.errors.join("; ") || message.subtype;
          throw new LlmError(`Claude Code couldn't answer: ${detail.slice(0, 200)}`);
        }
      }
      if (signal.aborted) return;
      throw new LlmError(hung ? "Claude Code stopped responding. Try again." : "Claude Code ended without a reply. Try again.");
    } finally {
      clearInterval(watchdog);
      signal.removeEventListener("abort", stop);
      stop();
    }
  }

  return {
    name: "claude-code",
    model,

    status: () => currentStatus,

    async initialize(systemPrompt) {
      if (!(await loadSdk())) return currentStatus;
      warmNextSession(systemPrompt);
      const warmed = nextSession ? await nextSession : null;
      if (warmed) {
        currentStatus = { ready: true, provider: "claude-code", model, message: `Claude Code login ready (${model}, local development)` };
      } else if (currentStatus.ready) {
        // Didn't start for a reason other than the login: say so, but let requests try again.
        currentStatus = { ...currentStatus, message: `Claude Code login (${model}); the first start failed, retrying on the next question` };
      }
      return currentStatus;
    },

    async *streamText(system, messages, signal) {
      if (!(await loadSdk())) throw new LlmError(currentStatus.message, { disablesProvider: true });
      if (!currentStatus.ready) throw new LlmError(currentStatus.message, { disablesProvider: true });
      const prompt = flattenForSinglePrompt(messages);
      // A warmed process can have died while idle: one fresh try if nothing came back yet.
      for (let attempt = 1; ; attempt += 1) {
        let yieldedAnything = false;
        try {
          const session = await takeSession(system);
          if (signal.aborted) {
            session.queue.close();
            session.query.close();
            return;
          }
          for await (const event of readReply(session, prompt, signal)) {
            yieldedAnything = true;
            yield event;
          }
          return;
        } catch (error) {
          if (signal.aborted) return;
          const llmError = error instanceof LlmError ? error : new LlmError(`Claude Code failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
          if (llmError.disablesProvider) {
            markNotReady(llmError.message);
            throw llmError;
          }
          if (yieldedAnything || attempt >= 2) throw llmError;
          console.error(`[claude-code] retrying with a fresh process: ${llmError.message}`);
        }
      }
    },

    close() {
      closed = true;
      const warming = nextSession;
      nextSession = null;
      void warming?.then((session) => {
        session?.queue.close();
        session?.query.close();
      });
    },
  };
}
