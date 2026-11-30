// End-to-end checks of the HTTP API with no real keys and no network:
//   - /api/tutor against a mock Anthropic API (ANTHROPIC_BASE_URL): the exact
//     request the SDK sends, streamed deltas, a refusal, a rejected key, and
//     the upstream call being aborted when the client disconnects;
//   - /api/stt and /api/tts through the real Sarvam and ElevenLabs providers,
//     with their endpoints answered by a fetch stub (request shapes, retries,
//     model fallbacks, the cache, a rejected key turning the route to 503);
//   - saved audio never playing in the wrong voice: a healthy primary always
//     beats the backup's saved lines, and a new voice or speaker never replays
//     the old one's (TTS caches in a temporary folder, never the real one);
//   - the web app: static files, cache headers, the SPA fallback, JSON 404s.
// The server listens on port 3101 (the server engineer's test port).
//
//   server/node_modules/.bin/tsx scripts/checks/server-api.ts

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { ServerConfig, TutorStreamEvent } from "../../shared/protocol";
import { buildApp } from "../../server/src/app";
import { loadSettings } from "../../server/src/config";
import { createLlmService } from "../../server/src/llm";
import { createPackStore } from "../../server/src/packs";
import { TUTOR_PERSONA } from "../../server/src/persona";
import { createSpeechService, type SpeechService } from "../../server/src/speech";

const PORT = 3101;
let passes = 0;
let failures = 0;
function check(name: string, condition: boolean, detail = ""): void {
  if (condition) passes += 1;
  else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}
const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// ── Mock Anthropic API ──────────────────────────────────────────────────────

type RecordedRequest = { url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> };
const anthropicRequests: RecordedRequest[] = [];
let lastStreamClosedEarly = false;
let rejectKey = false;

function sse(response: http.ServerResponse, event: Record<string, unknown>): void {
  response.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`);
}

const mockAnthropic = http.createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")));
  request.on("end", async () => {
    if (rejectKey) {
      response.writeHead(401, { "content-type": "application/json", "request-id": "req_test" });
      response.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
      return;
    }
    if (request.method === "GET" && request.url?.startsWith("/v1/models/")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ type: "model", id: "claude-opus-5-5", display_name: "Claude Opus 5.5", created_at: "2026-10-01T00:00:00Z" }));
      return;
    }
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    anthropicRequests.push({ url: request.url ?? "", headers: request.headers, body });
    const messages = body.messages as { role: string; content: string }[];
    const lastText = String(messages[messages.length - 1]?.content ?? "");
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    sse(response, {
      type: "message_start",
      message: { id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1 } },
    });
    sse(response, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    const deltas = lastText.includes("SLOW")
      ? Array.from({ length: 40 }, (_, index) => `word${index} `)
      : lastText.includes("REFUSE")
        ? ["Let me ", "think"]
        : ["ಈಗ Party ", "ಆಯ್ಕೆ ಮಾಡಿ. ", "[[point:inv.", "party|Party]]", " Sri Lakshmi Traders ಆರಿಸಿ."];
    lastStreamClosedEarly = false;
    response.on("close", () => {
      if (!response.writableFinished) lastStreamClosedEarly = true;
    });
    for (const text of deltas) {
      if (response.destroyed) return;
      sse(response, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
      if (lastText.includes("SLOW")) await sleep(150);
    }
    sse(response, { type: "content_block_stop", index: 0 });
    const refused = lastText.includes("REFUSE");
    sse(response, {
      type: "message_delta",
      delta: { stop_reason: refused ? "refusal" : "end_turn", stop_sequence: null, ...(refused ? { stop_details: { type: "refusal", category: "cyber", explanation: "test" } } : {}) },
      usage: { output_tokens: 9 },
    });
    sse(response, { type: "message_stop" });
    response.end();
  });
});

// ── Fetch stub for Sarvam and ElevenLabs ────────────────────────────────────

type StubbedCall = { url: string; method: string; headers: Record<string, string>; json?: Record<string, unknown>; form?: FormData };
const speechCalls: StubbedCall[] = [];
let sarvamRejectsLanguageCode = false;
let elevenLabsRejectsKey = false;
/** How many of the next Sarvam text-to-speech calls answer 429 (a passing rate limit). */
let sarvamTtsFailures = 0;
const originalFetch = globalThis.fetch;

function tinyWav(): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + 320, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(22_050, 24);
  header.writeUInt32LE(44_100, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(320, 40);
  return Buffer.concat([header, Buffer.alloc(320)]);
}

/** A 16 kHz mono PCM16 WAV of `sampleCount` silent samples (what the web app records). */
function pcmWav16k(sampleCount: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + sampleCount * 2, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(sampleCount * 2, 40);
  return Buffer.concat([header, Buffer.alloc(sampleCount * 2)]);
}

globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith("https://api.sarvam.ai/") && !url.startsWith("https://api.elevenlabs.io/")) return originalFetch(input, init);
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const call: StubbedCall = { url, method: init?.method ?? "GET", headers };
  if (typeof init?.body === "string") call.json = JSON.parse(init.body) as Record<string, unknown>;
  if (init?.body instanceof FormData) call.form = init.body;
  speechCalls.push(call);
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

  if (url === "https://api.sarvam.ai/text-to-speech") {
    if (headers["api-subscription-key"] !== "sarvam-test-key") return json(403, { error: { message: "Invalid API key", code: "invalid_api_key_error" } });
    if (sarvamTtsFailures > 0) {
      sarvamTtsFailures -= 1;
      return json(429, { error: { message: "Rate limit exceeded", code: "rate_limit_exceeded_error" } });
    }
    if (sarvamRejectsLanguageCode && call.json && "language_code" in call.json) return json(422, { error: { message: "target_language_code: field required", code: "invalid_request_error" } });
    return json(200, { request_id: "r1", audios: [tinyWav().toString("base64")] });
  }
  if (url === "https://api.sarvam.ai/speech-to-text") {
    return json(200, { request_id: "r2", transcript: "GST bill ಹೇಗೆ ಮಾಡೋದು?", language_code: "kn-IN", language_probability: 0.97 });
  }
  if (url === "https://api.elevenlabs.io/v1/speech-to-text") {
    return json(200, { text: "(background noise) Sales Invoice ಎಲ್ಲಿದೆ?", language_code: "kan", language_probability: 0.9, words: [] });
  }
  if (url.startsWith("https://api.elevenlabs.io/v1/text-to-speech/")) {
    if (elevenLabsRejectsKey) return json(401, { detail: { status: "invalid_api_key", message: "Invalid API key" } });
    if (call.json?.model_id === "eleven_v4_turbo") return json(400, { detail: { status: "model_not_found", message: "Model eleven_v4_turbo not found" } });
    // The voice id goes into the bytes, so a check can tell one voice's audio from another's.
    const voice = decodeURIComponent(url.slice("https://api.elevenlabs.io/v1/text-to-speech/".length).split("?")[0]);
    return new Response(Buffer.from(`ID3\u0004fake-mp3-${voice}`), { status: 200, headers: { "content-type": "audio/mpeg" } });
  }
  return json(404, { error: "unexpected stub URL" });
};

// ── Helpers ─────────────────────────────────────────────────────────────────

const base = `http://localhost:${PORT}`;

async function readEvents(response: Response): Promise<TutorStreamEvent[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice(6)) as TutorStreamEvent);
}

const tutorBody = (userText: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    language: "kn",
    mode: "practice",
    userText,
    history: [{ role: "assistant", text: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ. [[point:dash.sales-invoice|Sales Invoice]]" }],
    view: "practice",
    practiceTargets: [{ id: "inv.party", label: "Party" }],
    ...extra,
  });

function makeWebDist(): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), "curzor-web-"));
  mkdirSync(path.join(directory, "assets"));
  mkdirSync(path.join(directory, "fonts"));
  writeFileSync(path.join(directory, "index.html"), "<!doctype html><title>Curzor</title><div id=root></div>");
  writeFileSync(path.join(directory, "assets", "app-abc123.js"), "console.log('app')");
  writeFileSync(path.join(directory, "fonts", "Excalifont-Regular.woff2"), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  return directory;
}

// ── TTS: saved audio never plays in the wrong voice ─────────────────────────

/** Disk cache writes finish in the background: waits until `folder` holds `count` audio files. */
async function waitForSavedAudio(folder: string, count: number): Promise<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (existsSync(folder) && readdirSync(folder).filter((name) => /\.(wav|mp3)$/.test(name)).length >= count) return true;
    await sleep(10);
  }
  return false;
}

/** Each service is one server start; services sharing a folder share the disk cache. */
async function checkSavedVoices(cacheRoot: string): Promise<void> {
  sarvamRejectsLanguageCode = false;
  elevenLabsRejectsKey = false;
  const line = "ಇವತ್ತು GST ಬಿಲ್ ಮಾಡೋಣ.";
  const sarvamKey = { SARVAM_API_KEY: "sarvam-test-key" };
  const elevenKey = (voice: string) => ({ ELEVENLABS_API_KEY: "eleven-test-key", ELEVENLABS_VOICE_ID: voice });
  const service = (folder: string, env: Record<string, string>) => createSpeechService(loadSettings({ CURZOR_TTS_CACHE_DIR: path.join(cacheRoot, folder), ...env }));
  const ttsCalls = (host: string) => speechCalls.filter((call) => call.url.startsWith(host) && call.url.includes("/text-to-speech")).length;
  const speak = async (speech: SpeechService, text = line) => {
    const sarvamBefore = ttsCalls("https://api.sarvam.ai/");
    const elevenBefore = ttsCalls("https://api.elevenlabs.io/");
    const spoken = await speech.synthesize(text, "kn");
    const result = {
      provider: spoken.provider,
      cached: spoken.cached,
      sarvamCalls: ttsCalls("https://api.sarvam.ai/") - sarvamBefore,
      elevenCalls: ttsCalls("https://api.elevenlabs.io/") - elevenBefore,
      bytes: spoken.audio.toString("latin1"),
    };
    return { ...result, detail: JSON.stringify({ ...result, bytes: result.bytes.slice(0, 24) }) };
  };

  // Rehearsed with ElevenLabs only, then the Sarvam key added (auto: Sarvam first).
  await speak(service("added", elevenKey("voiceA")));
  check("tts saved voices: the backup-only line is on disk", await waitForSavedAudio(path.join(cacheRoot, "added"), 1));
  const added = await speak(service("added", { ...sarvamKey, ...elevenKey("voiceA") }));
  check("tts saved voices: a new primary speaks lines the backup saved earlier", added.provider === "sarvam" && !added.cached && added.sarvamCalls === 1 && added.elevenCalls === 0, added.detail);

  // One passing Sarvam failure: the backup speaks that once, then the primary's voice is back.
  const both = service("passing", { ...sarvamKey, ...elevenKey("voiceA") });
  sarvamTtsFailures = 1;
  const failed = await speak(both);
  check("tts saved voices: a failed primary falls back to the backup", failed.provider === "elevenlabs" && !failed.cached && failed.sarvamCalls === 1, failed.detail);
  const recovered = await speak(both);
  check("tts saved voices: the healthy primary speaks it again, not the backup's saved audio", recovered.provider === "sarvam" && !recovered.cached && recovered.sarvamCalls === 1 && recovered.elevenCalls === 0, recovered.detail);
  const replayed = await speak(both);
  check("tts saved voices: then the primary's own audio is the hit", replayed.provider === "sarvam" && replayed.cached && replayed.sarvamCalls === 0 && replayed.elevenCalls === 0, replayed.detail);
  check("tts saved voices: both voices on disk", await waitForSavedAudio(path.join(cacheRoot, "passing"), 2));
  const restarted = await speak(service("passing", { ...sarvamKey, ...elevenKey("voiceA") }));
  check("tts saved voices: after a restart, the primary's saved audio wins", restarted.provider === "sarvam" && restarted.cached && restarted.sarvamCalls === 0 && restarted.elevenCalls === 0, restarted.detail);

  // While the primary keeps failing, the backup's saved audio saves a call.
  const outage = service("outage", { ...sarvamKey, ...elevenKey("voiceA") });
  sarvamTtsFailures = 2;
  await speak(outage);
  const duringOutage = await speak(outage);
  check("tts saved voices: the backup's saved audio is used only after the primary fails", duringOutage.provider === "elevenlabs" && duringOutage.cached && duringOutage.sarvamCalls === 1 && duringOutage.elevenCalls === 0, duringOutage.detail);
  sarvamTtsFailures = 0;

  // CURZOR_TTS_PROVIDER switched to elevenlabs after a take with Sarvam.
  await speak(service("switch", { ...sarvamKey, ...elevenKey("voiceA") }));
  check("tts saved voices: the Sarvam take is on disk", await waitForSavedAudio(path.join(cacheRoot, "switch"), 1));
  const switched = await speak(service("switch", { ...sarvamKey, ...elevenKey("voiceA"), CURZOR_TTS_PROVIDER: "elevenlabs" }));
  check("tts saved voices: switching the provider takes effect for saved lines", switched.provider === "elevenlabs" && !switched.cached && switched.sarvamCalls === 0, switched.detail);

  // ELEVENLABS_VOICE_ID changed between two server starts.
  const voiceA = await speak(service("voices", elevenKey("voiceA")));
  check("tts saved voices: voice A spoke", voiceA.provider === "elevenlabs" && voiceA.bytes.endsWith("voiceA"), voiceA.detail);
  check("tts saved voices: voice A's line is on disk", await waitForSavedAudio(path.join(cacheRoot, "voices"), 1));
  const voiceAAgain = await speak(service("voices", elevenKey("voiceA")));
  check("tts saved voices: the same voice replays its saved line after a restart", voiceAAgain.cached && voiceAAgain.elevenCalls === 0 && voiceAAgain.bytes.endsWith("voiceA"), voiceAAgain.detail);
  const voiceB = await speak(service("voices", elevenKey("voiceB")));
  check("tts saved voices: a new ELEVENLABS_VOICE_ID never plays the old voice's audio", !voiceB.cached && voiceB.elevenCalls > 0 && voiceB.bytes.endsWith("voiceB"), voiceB.detail);

  // SARVAM_TTS_SPEAKER changed between two server starts.
  await speak(service("speakers", sarvamKey));
  check("tts saved voices: the default speaker's line is on disk", await waitForSavedAudio(path.join(cacheRoot, "speakers"), 1));
  const newSpeaker = await speak(service("speakers", { ...sarvamKey, SARVAM_TTS_SPEAKER: "shubh" }));
  const lastSarvamCall = speechCalls.filter((call) => call.url === "https://api.sarvam.ai/text-to-speech").pop();
  check("tts saved voices: a new SARVAM_TTS_SPEAKER never plays the old speaker's audio", !newSpeaker.cached && newSpeaker.sarvamCalls === 1 && lastSarvamCall?.json?.speaker === "shubh", newSpeaker.detail);
}

async function main(): Promise<void> {
  await new Promise<void>((resolve) => mockAnthropic.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(mockAnthropic.address() as AddressInfo).port}`;

  // Never the real .cache/tts: test audio there would play in the app, and a second run would read it back.
  const ttsCacheRoot = mkdtempSync(path.join(os.tmpdir(), "curzor-tts-cache-"));
  const settings = loadSettings({
    PORT: String(PORT),
    ANTHROPIC_API_KEY: "sk-ant-test",
    SARVAM_API_KEY: "sarvam-test-key",
    ELEVENLABS_API_KEY: "eleven-test-key",
    ELEVENLABS_VOICE_ID: "voice123",
    CURZOR_TTS_CACHE_DIR: path.join(ttsCacheRoot, "main"),
  });
  const llm = createLlmService(settings, TUTOR_PERSONA);
  const speech = createSpeechService(settings);
  const webDist = makeWebDist();
  const app = await buildApp({ llm, speech, packs: createPackStore(null), webDist, rateLimits: { tutor: 100, tts: 100, stt: 100 } });
  await app.listen({ port: PORT, host: "127.0.0.1" });

  try {
    await llm.initialize();
    const config = (await (await fetch(`${base}/api/config`)).json()) as ServerConfig;
    check("config: llm ready (anthropic) after the key check", config.llm.ready && config.llm.provider === "anthropic" && config.llm.model === "claude-opus-5-5", JSON.stringify(config.llm));
    check("config: sarvam primary, elevenlabs backup", config.stt.provider === "sarvam" && config.tts.provider === "sarvam" && config.tts.message.includes("ElevenLabs as backup"), JSON.stringify(config));

    // ── A normal reply
    const response = await fetch(`${base}/api/tutor`, { method: "POST", headers: { "content-type": "application/json" }, body: tutorBody("party yelli?") });
    check("tutor: event-stream headers", response.headers.get("content-type")?.startsWith("text/event-stream") === true && response.headers.get("x-accel-buffering") === "no" && response.headers.get("cache-control")?.includes("no-cache") === true);
    const events = await readEvents(response);
    const text = events.filter((event) => event.type === "delta").map((event) => (event as { text: string }).text).join("");
    check("tutor: deltas stream through with markers intact", text === "ಈಗ Party ಆಯ್ಕೆ ಮಾಡಿ. [[point:inv.party|Party]] Sri Lakshmi Traders ಆರಿಸಿ.", text);
    check("tutor: ends with done end_turn", JSON.stringify(events[events.length - 1]) === JSON.stringify({ type: "done", stopReason: "end_turn" }));

    const sent = anthropicRequests[0];
    const body = sent?.body ?? {};
    check("anthropic request: messages endpoint", sent?.url.startsWith("/v1/messages") === true, sent?.url);
    check("anthropic request: fallback beta header", String(sent?.headers["anthropic-beta"]).includes("server-side-fallback-2026-07-01"), String(sent?.headers["anthropic-beta"]));
    check("anthropic request: model, tokens, stream", body.model === "claude-opus-5-5" && body.max_tokens === 8000 && body.stream === true);
    check("anthropic request: fallbacks default, effort low", body.fallbacks === "default" && (body.output_config as { effort?: string })?.effort === "low");
    check("anthropic request: no thinking, no temperature", !("thinking" in body) && !("temperature" in body) && !("betas" in body));
    const system = body.system as { type: string; text: string; cache_control?: { type: string } }[];
    check("anthropic request: persona is one cached system block", system?.length === 1 && system[0].text === TUTOR_PERSONA && system[0].cache_control?.type === "ephemeral");
    const sentMessages = body.messages as { role: string; content: string }[];
    check("anthropic request: user first and last", sentMessages[0]?.role === "user" && sentMessages[sentMessages.length - 1]?.role === "user" && sentMessages.length === 3);
    check("anthropic request: context block then the words", sentMessages[2].content.startsWith("<context>") && sentMessages[2].content.endsWith("The learner said (Kannada): party yelli?"));

    // ── A refusal ends kindly
    const refusal = await readEvents(await fetch(`${base}/api/tutor`, { method: "POST", headers: { "content-type": "application/json" }, body: tutorBody("REFUSE this") }));
    const refusalText = refusal.filter((event) => event.type === "delta").map((event) => (event as { text: string }).text).join("");
    check("tutor refusal: a kind line in the learner's language", refusalText.startsWith("Let me think\n") && refusalText.includes("ಕ್ಷಮಿಸಿ"), refusalText);
    check("tutor refusal: done with stopReason refusal", JSON.stringify(refusal[refusal.length - 1]) === JSON.stringify({ type: "done", stopReason: "refusal" }));

    // ── The learner interrupts: the upstream call is aborted
    const controller = new AbortController();
    const slow = await fetch(`${base}/api/tutor`, { method: "POST", headers: { "content-type": "application/json" }, body: tutorBody("SLOW please"), signal: controller.signal });
    const reader = slow.body!.getReader();
    await reader.read();
    await sleep(400);
    controller.abort();
    await sleep(800);
    check("tutor interrupt: the upstream stream was closed early", lastStreamClosedEarly);

    // ── Bad requests
    const bad = await readEvents(await fetch(`${base}/api/tutor`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ language: "kn" }) }));
    check("tutor bad request: one error event", bad.length === 1 && bad[0].type === "error" && (bad[0] as { code: string }).code === "bad_request");
    const notJson = await fetch(`${base}/api/tutor`, { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
    const notJsonBody = (await notJson.json()) as { error?: string };
    check("tutor invalid JSON: 400 ApiError", notJson.status === 400 && notJsonBody.error === "bad_request");

    // ── Speech: Sarvam TTS, with a retry when the API wants the other field name
    sarvamRejectsLanguageCode = true;
    const ttsResponse = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ. [[point:dash.sales-invoice|Sales Invoice]]", language: "kn" }) });
    const ttsBytes = Buffer.from(await ttsResponse.arrayBuffer());
    check("tts sarvam: WAV audio back", ttsResponse.status === 200 && ttsResponse.headers.get("content-type") === "audio/wav" && ttsBytes.toString("latin1", 0, 4) === "RIFF" && ttsResponse.headers.get("x-curzor-tts-provider") === "sarvam");
    const sarvamTtsCalls = speechCalls.filter((call) => call.url.endsWith("/text-to-speech"));
    check("tts sarvam: retried with target_language_code", sarvamTtsCalls.length === 2 && sarvamTtsCalls[1].json?.target_language_code === "kn-IN" && !("language_code" in (sarvamTtsCalls[1].json ?? {})));
    check("tts sarvam: markers never reach the voice", sarvamTtsCalls.every((call) => call.json?.text === "Sales Invoice ಮೇಲೆ click ಮಾಡಿ."));
    check("tts sarvam: auth header, model, speaker", sarvamTtsCalls[0].headers["api-subscription-key"] === "sarvam-test-key" && sarvamTtsCalls[0].json?.model === "bulbul:v3" && sarvamTtsCalls[0].json?.speaker === "ishita");
    const again = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ.", language: "kn" }) });
    await again.arrayBuffer();
    check("tts cache: the same sentence is a hit", again.headers.get("x-curzor-tts-cache") === "hit" && speechCalls.filter((call) => call.url.endsWith("/text-to-speech")).length === 2);
    const tooLong = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "ಅ".repeat(2_600), language: "kn" }) });
    check("tts: over 2,500 characters is a 400", tooLong.status === 400 && ((await tooLong.json()) as { error: string }).error === "bad_request");
    const badLanguage = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hi", language: "fr" }) });
    check("tts: unknown language is a 400", badLanguage.status === 400);

    // ── Speech: Sarvam STT (half a second of 16 kHz mono silence)
    const wav = pcmWav16k(8_000);
    const stt = await fetch(`${base}/api/stt?lang=kn`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav });
    const sttBody = (await stt.json()) as { text: string; language: string; provider: string; durationMs: number };
    check("stt sarvam: transcript, language, provider", stt.status === 200 && sttBody.text === "GST bill ಹೇಗೆ ಮಾಡೋದು?" && sttBody.language === "kn" && sttBody.provider === "sarvam" && typeof sttBody.durationMs === "number", JSON.stringify(sttBody));
    const sarvamStt = speechCalls.find((call) => call.url.endsWith("/speech-to-text") && call.url.includes("sarvam"));
    check("stt sarvam: multipart fields", sarvamStt?.form?.get("model") === "saaras:v4" && sarvamStt.form.get("language_code") === "kn-IN" && sarvamStt.form.get("mode") === "codemix" && sarvamStt.form.get("file") instanceof Blob);
    const sttBadLang = await fetch(`${base}/api/stt?lang=xx`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav });
    check("stt: unknown lang is a 400", sttBadLang.status === 400);
    const sttEmpty = await fetch(`${base}/api/stt`, { method: "POST", headers: { "content-type": "audio/wav" }, body: Buffer.alloc(0) });
    check("stt: an empty body is a 400 ApiError", sttEmpty.status === 400 && ((await sttEmpty.json()) as { error: string }).error === "bad_request");
    const shortClip = pcmWav16k(50);
    const callsBefore = speechCalls.length;
    const sttShort = (await (await fetch(`${base}/api/stt?lang=auto`, { method: "POST", headers: { "content-type": "audio/wav" }, body: shortClip })).json()) as { text: string };
    check("stt: a clip too short for words costs no provider call", sttShort.text === "" && speechCalls.length === callsBefore);

    await app.close();
    // Let the client's connection pool notice the closed sockets before the next server takes the port.
    await sleep(300);

    // ── ElevenLabs only: model fallback, STT cleanup, a rejected key
    const elevenSettings = loadSettings({ PORT: String(PORT), ELEVENLABS_API_KEY: "eleven-test-key", ELEVENLABS_VOICE_ID: "voice123", CURZOR_TTS_CACHE_DIR: path.join(ttsCacheRoot, "eleven") });
    const elevenSpeech = createSpeechService(elevenSettings);
    const elevenApp = await buildApp({ llm: createLlmService(elevenSettings, TUTOR_PERSONA), speech: elevenSpeech, packs: createPackStore(null), webDist, rateLimits: { tutor: 100, tts: 100, stt: 100 } });
    await elevenApp.listen({ port: PORT, host: "127.0.0.1" });
    try {
      const elevenConfig = (await (await fetch(`${base}/api/config`)).json()) as ServerConfig;
      check("config: llm not set without a key", !elevenConfig.llm.ready && elevenConfig.llm.message === "Claude key not set (ANTHROPIC_API_KEY)");
      const before = speechCalls.length;
      const elevenTts = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "ನಮಸ್ಕಾರ", language: "kn" }) });
      await elevenTts.arrayBuffer();
      const ttsCalls = speechCalls.slice(before).filter((call) => call.url.includes("/text-to-speech/"));
      check("tts elevenlabs: falls back from v4_turbo to v3 for Kannada", elevenTts.status === 200 && elevenTts.headers.get("content-type") === "audio/mpeg" && ttsCalls.map((call) => call.json?.model_id).join() === "eleven_v4_turbo,eleven_v3");
      check("tts elevenlabs: request shape", ttsCalls[0]?.url === "https://api.elevenlabs.io/v1/text-to-speech/voice123?output_format=mp3_44100_128" && ttsCalls[0].headers["xi-api-key"] === "eleven-test-key" && ttsCalls[0].json?.language_code === "kn");
      const next = speechCalls.length;
      await (await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "ಮುಂದೆ ಹೋಗೋಣ", language: "kn" }) })).arrayBuffer();
      check("tts elevenlabs: the working model is remembered", speechCalls.slice(next).map((call) => call.json?.model_id).join() === "eleven_v3");

      const pcmWav = pcmWav16k(3_200);
      const elevenStt = (await (await fetch(`${base}/api/stt?lang=kn`, { method: "POST", headers: { "content-type": "audio/wav" }, body: pcmWav })).json()) as { text: string; language: string; provider: string };
      check("stt elevenlabs: tags stripped, language mapped", elevenStt.text === "Sales Invoice ಎಲ್ಲಿದೆ?" && elevenStt.language === "kn" && elevenStt.provider === "elevenlabs", JSON.stringify(elevenStt));
      const elevenSttCall = speechCalls.filter((call) => call.url === "https://api.elevenlabs.io/v1/speech-to-text").pop();
      check("stt elevenlabs: raw PCM, scribe_v1, no tags", elevenSttCall?.form?.get("file_format") === "pcm_s16le_16" && elevenSttCall.form.get("model_id") === "scribe_v1" && elevenSttCall.form.get("tag_audio_events") === "false" && (elevenSttCall.form.get("file") as Blob).size === 6_400);

      elevenLabsRejectsKey = true;
      const rejected = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "ಹೊಸ ವಾಕ್ಯ", language: "kn" }) });
      check("tts rejected key: 502 tts_failed once", rejected.status === 502 && ((await rejected.json()) as { error: string }).error === "tts_failed");
      const afterwards = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "ಇನ್ನೊಂದು", language: "kn" }) });
      check("tts rejected key: then 503 tts_not_configured", afterwards.status === 503 && ((await afterwards.json()) as { error: string }).error === "tts_not_configured");
      const rejectedConfig = (await (await fetch(`${base}/api/config`)).json()) as ServerConfig;
      check("config: tts not ready after the key was rejected", !rejectedConfig.tts.ready && rejectedConfig.tts.message.includes("rejected the API key"), rejectedConfig.tts.message);

      // ── Web app
      const index = await fetch(`${base}/`);
      check("web: / is index.html, not cached", index.status === 200 && (await index.text()).includes("<div id=root>") && index.headers.get("cache-control") === "no-cache");
      const asset = await fetch(`${base}/assets/app-abc123.js`);
      check("web: assets cached for a year", asset.status === 200 && asset.headers.get("cache-control") === "public, max-age=31536000, immutable" && (asset.headers.get("content-type") ?? "").includes("javascript"));
      const font = await fetch(`${base}/fonts/Excalifont-Regular.woff2`);
      check("web: fonts served", font.status === 200 && font.headers.get("content-type") === "font/woff2", String(font.headers.get("content-type")));
      const route = await fetch(`${base}/lesson/gst`);
      check("web: app routes get index.html", route.status === 200 && (await route.text()).includes("<div id=root>") && route.headers.get("cache-control") === "no-cache");
      const missingAsset = await fetch(`${base}/assets/missing.js`);
      check("web: a missing asset is a 404, not index.html", missingAsset.status === 404);
      const missingApi = await fetch(`${base}/api/nope`);
      check("web: unknown API path is a JSON 404", missingApi.status === 404 && ((await missingApi.json()) as { error: string }).error === "not_found");
      const health = (await (await fetch(`${base}/api/health`)).json()) as { ok: boolean };
      check("health", health.ok === true);
    } finally {
      await elevenApp.close();
    }

    await checkSavedVoices(ttsCacheRoot);

    // ── A rejected Claude key turns the tutor off with a clear message
    rejectKey = true;
    const badKeySettings = loadSettings({ PORT: String(PORT), ANTHROPIC_API_KEY: "sk-ant-wrong" });
    const badKeyLlm = createLlmService(badKeySettings, TUTOR_PERSONA);
    await badKeyLlm.initialize();
    check("llm: a rejected key is reported by the startup check", !badKeyLlm.status().ready && badKeyLlm.status().message === "Claude rejected the API key (ANTHROPIC_API_KEY).", badKeyLlm.status().message);
  } finally {
    mockAnthropic.close();
    rmSync(webDist, { recursive: true, force: true });
    rmSync(ttsCacheRoot, { recursive: true, force: true });
  }

  console.log(`server-api: ${passes} passed, ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
