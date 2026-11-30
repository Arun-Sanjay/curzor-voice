// The web app's calls to the server (same origin, /api/…; see shared/protocol.ts).
//
// Nothing here throws for a missing provider or a server that's down:
// fetchConfig answers "nothing ready", speech calls return null or an error
// value, and the tutor stream reports problems as an error event, so the
// keyless fallbacks (browser speech, prepared pack lines) take over.
// fetchPacks and fetchPack do throw: without the packs there's no lesson to
// fall back to, so the shell shows the error.

import type { LanguageCode } from "../../../shared/languages";
import type { PackSummary, SkillPack } from "../../../shared/pack";
import type { ApiError, ServerConfig, SttResponse, TtsRequest, TutorRequest, TutorStreamEvent } from "../../../shared/protocol";

const CONFIG_TIMEOUT_MS = 5000;
const STT_TIMEOUT_MS = 30000;
const TTS_TIMEOUT_MS = 20000;

// ── Config and packs ────────────────────────────────────────────────────────

/** What the app assumes when the server can't be asked: nothing is ready. */
export function offlineConfig(message = "Curzor server not reachable"): ServerConfig {
  return {
    llm: { ready: false, provider: null, model: null, message },
    stt: { ready: false, provider: null, message },
    tts: { ready: false, provider: null, message },
    version: "offline",
  };
}

export async function fetchConfig(): Promise<ServerConfig> {
  const timeout = timeoutSignal(CONFIG_TIMEOUT_MS);
  try {
    const response = await fetch("/api/config", { headers: { Accept: "application/json" }, signal: timeout.signal });
    if (!response.ok) return offlineConfig(`Curzor server error (HTTP ${response.status})`);
    return normalizeConfig(await response.json());
  } catch {
    return offlineConfig();
  } finally {
    timeout.dispose();
  }
}

/**
 * Where the app is served from: "/" normally, "/curzor-voice/" on the GitHub
 * Pages live demo. Read when needed, never at load: outside Vite (the Node
 * checks import this file) import.meta.env is undefined, so it falls back to "/".
 */
function appBase(): string {
  return import.meta.env?.BASE_URL ?? "/";
}

/** The JSON body of a response, or null when it isn't JSON (a static host's HTML 404 page). */
async function jsonBody(response: Response): Promise<unknown> {
  if (!(response.headers.get("content-type") ?? "").includes("json")) return null;
  return response.json().catch(() => null);
}

export async function fetchPacks(): Promise<PackSummary[]> {
  try {
    const response = await fetch("/api/packs", { headers: { Accept: "application/json" } });
    const body = response.ok ? await jsonBody(response) : null;
    if (Array.isArray(body)) return body as PackSummary[];
  } catch {
    // No server: fall through to the pack files shipped with the app.
  }
  // Static hosting (the live demo) has no /api: the build ships the packs as files.
  const response = await fetch(`${appBase()}packs/index.json`, { headers: { Accept: "application/json" } });
  const body = response.ok ? await jsonBody(response) : null;
  if (!Array.isArray(body)) throw new Error(`Couldn't load the skill packs (HTTP ${response.status})`);
  return body as PackSummary[];
}

export async function fetchPack(id: string): Promise<SkillPack> {
  try {
    const response = await fetch(`/api/packs/${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } });
    const body = await jsonBody(response);
    if (response.ok && isRecord(body) && typeof body.id === "string") return body as SkillPack;
    // The server answered (JSON) but doesn't have it: a real "not found".
    if (isRecord(body) && body.error === "pack_not_found") throw new Error(`Skill pack "${id}" not found`);
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("not found")) throw error;
  }
  const response = await fetch(`${appBase()}packs/${encodeURIComponent(id)}.json`, { headers: { Accept: "application/json" } });
  if (response.status === 404) throw new Error(`Skill pack "${id}" not found`);
  const body = response.ok ? await jsonBody(response) : null;
  if (!isRecord(body) || typeof body.id !== "string") throw new Error(`Couldn't load skill pack "${id}" (HTTP ${response.status})`);
  return body as SkillPack;
}

// ── Speech ──────────────────────────────────────────────────────────────────

/** Sends a recording to /api/stt. Errors come back as { error } ("stt_not_configured", "network", "aborted", "timeout", …). */
export async function transcribeAudio(wav: Blob, language: LanguageCode | "auto", signal?: AbortSignal): Promise<SttResponse | { error: string }> {
  const timeout = timeoutSignal(STT_TIMEOUT_MS, signal);
  try {
    const response = await fetch(`/api/stt?lang=${encodeURIComponent(language)}`, {
      method: "POST",
      headers: { "Content-Type": wav.type || "audio/wav" },
      body: wav,
      signal: timeout.signal,
    });
    if (!response.ok) return { error: await apiErrorCode(response) };
    const body: unknown = await response.json();
    if (!isRecord(body) || typeof body.text !== "string") return { error: "bad_response" };
    return {
      text: body.text,
      language: typeof body.language === "string" ? (body.language as LanguageCode) : null,
      provider: body.provider === "elevenlabs" ? "elevenlabs" : "sarvam",
      durationMs: typeof body.durationMs === "number" ? body.durationMs : 0,
    };
  } catch (error) {
    if (signal?.aborted) return { error: "aborted" };
    return { error: timeout.timedOut() ? "timeout" : isAbortError(error) ? "aborted" : "network" };
  } finally {
    timeout.dispose();
  }
}

/** Audio for one sentence from /api/tts, or null (not configured, failed, aborted). */
export async function synthesizeSpeech(text: string, language: LanguageCode, signal?: AbortSignal): Promise<Blob | null> {
  const timeout = timeoutSignal(TTS_TIMEOUT_MS, signal);
  try {
    const request: TtsRequest = { text, language };
    const response = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/*" },
      body: JSON.stringify(request),
      signal: timeout.signal,
    });
    if (!response.ok) return null;
    const audio = await response.blob();
    return audio.size > 0 ? audio : null;
  } catch {
    return null;
  } finally {
    timeout.dispose();
  }
}

// ── Tutor (server-sent events) ──────────────────────────────────────────────

/**
 * POSTs to /api/tutor and calls onEvent for each event as it streams in.
 * Never throws: a failed request or a dropped stream becomes an error event
 * (llm_failed). An abort through `signal` just stops, with no event.
 *
 * Also callable as streamTutor(request, signal), which returns the same
 * events as an AsyncIterable for `for await` (see tutorEventStream).
 */
export function streamTutor(request: TutorRequest, onEvent: (event: TutorStreamEvent) => void, signal?: AbortSignal): Promise<void>;
export function streamTutor(request: TutorRequest, signal?: AbortSignal): AsyncIterable<TutorStreamEvent>;
export function streamTutor(
  request: TutorRequest,
  onEventOrSignal?: ((event: TutorStreamEvent) => void) | AbortSignal,
  signal?: AbortSignal,
): Promise<void> | AsyncIterable<TutorStreamEvent> {
  if (typeof onEventOrSignal === "function") return streamTutorEvents(request, onEventOrSignal, signal);
  return tutorEventStream(request, onEventOrSignal);
}

/**
 * The tutor's events as an AsyncIterable. Leaving the loop early (break)
 * aborts the request; like streamTutor, it never throws.
 */
export function tutorEventStream(request: TutorRequest, signal?: AbortSignal): AsyncIterable<TutorStreamEvent> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<TutorStreamEvent> {
      const controller = new AbortController();
      const onOuterAbort = () => controller.abort();
      if (signal?.aborted) controller.abort();
      else signal?.addEventListener("abort", onOuterAbort, { once: true });
      const queued: TutorStreamEvent[] = [];
      let finished = false;
      let wake: (() => void) | null = null;
      const wakeUp = () => {
        const waiting = wake;
        wake = null;
        waiting?.();
      };
      void streamTutorEvents(
        request,
        (event) => {
          queued.push(event);
          wakeUp();
        },
        controller.signal,
      ).finally(() => {
        finished = true;
        signal?.removeEventListener("abort", onOuterAbort);
        wakeUp();
      });
      return {
        async next(): Promise<IteratorResult<TutorStreamEvent>> {
          for (;;) {
            const event = queued.shift();
            if (event) return { value: event, done: false };
            if (finished || controller.signal.aborted) return { value: undefined, done: true };
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        },
        async return(): Promise<IteratorResult<TutorStreamEvent>> {
          controller.abort();
          queued.length = 0;
          return { value: undefined, done: true };
        },
      };
    },
  };
}

async function streamTutorEvents(request: TutorRequest, onEvent: (event: TutorStreamEvent) => void, signal?: AbortSignal): Promise<void> {
  let sawFinalEvent = false;
  const deliver = (event: TutorStreamEvent) => {
    // Nothing after the reply's last event (done or error) is passed on.
    if (sawFinalEvent) return;
    if (event.type !== "delta") sawFinalEvent = true;
    try {
      onEvent(event);
    } catch (error) {
      console.error("[tutor] event handler failed", error);
    }
  };

  let response: Response;
  try {
    response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(request),
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) return;
    deliver({ type: "error", code: "llm_failed", message: `Couldn't reach the tutor: ${errorMessage(error)}` });
    return;
  }

  if (!response.ok || (response.headers.get("content-type") ?? "").includes("application/json")) {
    deliver(await errorEventFrom(response));
    return;
  }

  const parser = new ServerSentEventParser((data) => {
    const event = parseTutorEvent(data);
    if (event) deliver(event);
  });
  try {
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
        if (sawFinalEvent) {
          void reader.cancel().catch(() => undefined);
          break;
        }
      }
      parser.push(decoder.decode());
    } else {
      parser.push(await response.text());
    }
    parser.finish();
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) return;
    if (!sawFinalEvent) deliver({ type: "error", code: "llm_failed", message: `The tutor's reply was cut off: ${errorMessage(error)}` });
    return;
  }
  if (!sawFinalEvent && !signal?.aborted) {
    deliver({ type: "error", code: "llm_failed", message: "The tutor's reply ended before it finished" });
  }
}

/**
 * An incremental text/event-stream parser: events are "data:" lines ended by
 * a blank line. Handles \n, \r\n and \r line ends split across chunks,
 * comments (": ping"), multi-line data, and a last event with no blank line.
 */
export class ServerSentEventParser {
  private buffer = "";
  private dataLines: string[] = [];

  constructor(private readonly onData: (data: string) => void) {}

  push(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const lineEnd = this.buffer.search(/[\r\n]/);
      if (lineEnd === -1) break;
      // A "\r" at the very end may be the first half of "\r\n": wait for the next chunk.
      if (this.buffer[lineEnd] === "\r" && lineEnd === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, lineEnd);
      const separatorLength = this.buffer[lineEnd] === "\r" && this.buffer[lineEnd + 1] === "\n" ? 2 : 1;
      this.buffer = this.buffer.slice(lineEnd + separatorLength);
      this.processLine(line);
    }
  }

  finish(): void {
    if (this.buffer.length > 0) {
      const lastLine = this.buffer.replace(/\r$/, "");
      this.buffer = "";
      this.processLine(lastLine);
    }
    this.dispatch();
  }

  private processLine(line: string): void {
    if (line === "") {
      this.dispatch();
      return;
    }
    if (line.startsWith(":")) return;
    const colonIndex = line.indexOf(":");
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.dataLines.push(value);
  }

  private dispatch(): void {
    if (this.dataLines.length === 0) return;
    const data = this.dataLines.join("\n");
    this.dataLines = [];
    this.onData(data);
  }
}

function parseTutorEvent(data: string): TutorStreamEvent | null {
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    console.warn(`[tutor] skipped an event that isn't JSON: ${data.slice(0, 120)}`);
    return null;
  }
  if (!isRecord(body)) return null;
  switch (body.type) {
    case "delta":
      return typeof body.text === "string" ? { type: "delta", text: body.text } : null;
    case "done":
      return { type: "done", stopReason: typeof body.stopReason === "string" ? body.stopReason : null };
    case "error":
      return { type: "error", code: tutorErrorCode(body.code), message: typeof body.message === "string" ? body.message : "" };
    default:
      return null;
  }
}

async function errorEventFrom(response: Response): Promise<TutorStreamEvent> {
  const body = await readJson(response);
  const apiError = isRecord(body) ? (body as Partial<ApiError> & Record<string, unknown>) : null;
  // A JSON body may itself be a stream event ({ type: "error", code: … }).
  const code =
    typeof apiError?.code === "string"
      ? tutorErrorCode(apiError.code)
      : typeof apiError?.error === "string"
        ? tutorErrorCode(apiError.error)
        : response.status === 400
          ? "bad_request"
          : response.status === 503
            ? "llm_not_configured"
            : "llm_failed";
  const message = typeof apiError?.message === "string" && apiError.message ? apiError.message : `The tutor answered HTTP ${response.status}`;
  return { type: "error", code, message };
}

function tutorErrorCode(value: unknown): "llm_not_configured" | "llm_failed" | "bad_request" {
  return value === "llm_not_configured" || value === "bad_request" ? value : "llm_failed";
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function normalizeConfig(body: unknown): ServerConfig {
  if (!isRecord(body)) return offlineConfig("Unexpected answer from /api/config");
  const fallback = offlineConfig("Not reported by the server");
  const llm = isRecord(body.llm) ? body.llm : {};
  const stt = isRecord(body.stt) ? body.stt : {};
  const tts = isRecord(body.tts) ? body.tts : {};
  const speechProvider = (value: unknown) => (value === "sarvam" || value === "elevenlabs" ? value : null);
  return {
    llm: {
      ready: llm.ready === true,
      provider: llm.provider === "anthropic" || llm.provider === "claude-code" ? llm.provider : null,
      model: typeof llm.model === "string" ? llm.model : null,
      message: typeof llm.message === "string" ? llm.message : fallback.llm.message,
    },
    stt: { ready: stt.ready === true, provider: speechProvider(stt.provider), message: typeof stt.message === "string" ? stt.message : fallback.stt.message },
    tts: { ready: tts.ready === true, provider: speechProvider(tts.provider), message: typeof tts.message === "string" ? tts.message : fallback.tts.message },
    version: typeof body.version === "string" ? body.version : "unknown",
  };
}

async function apiErrorCode(response: Response): Promise<string> {
  const body = await readJson(response);
  if (isRecord(body) && typeof body.error === "string" && body.error) return body.error;
  return `http_${response.status}`;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await response.text());
  } catch {
    return null;
  }
}

/** An AbortSignal that fires after `milliseconds` or when `outer` aborts. */
function timeoutSignal(milliseconds: number, outer?: AbortSignal): { signal: AbortSignal; dispose: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let didTimeOut = false;
  const timer = setTimeout(() => {
    didTimeOut = true;
    controller.abort();
  }, milliseconds);
  const onOuterAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener("abort", onOuterAbort, { once: true });
  }
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onOuterAbort);
    },
    timedOut: () => didTimeOut,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
