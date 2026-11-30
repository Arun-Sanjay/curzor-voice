// Harness for the voice modules (capture, speech, turn player), served by
// vite dev: http://localhost:5182/harness/voice.html
//
// By hand: pick a language, hold to talk, play a sample turn, interrupt,
// carry on. Headless (scripts/checks/voice-browser.ts): everything is driven
// through window.voiceHarness. URL parameters swap in fakes before the
// modules load:
//   ?mock=1                      an in-page fake /api server (config, tts, stt)
//   ?synth=fake&voices=hi-IN,en-IN  a scripted speechSynthesis with only those voices
//   ?synth=none                  no speechSynthesis at all

import type { LanguageCode } from "../../shared/languages";
import type { CaptureResult, PlayingTurn, TurnAction, TurnResult } from "../src/contracts";

const parameters = new URLSearchParams(location.search);

// ── Fakes (installed before the modules are imported) ───────────────────────

type FakeVoice = { name: string; lang: string; localService: boolean; default: boolean; voiceURI: string };
type FakeSynthBehaviour = "normal" | "no-end" | "no-start";

class FakeUtterance {
  text: string;
  voice: FakeVoice | null = null;
  lang = "";
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart: ((event: unknown) => void) | null = null;
  onend: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text = "") {
    this.text = text;
  }
}

/** A scripted speechSynthesis: records what it's asked to say and plays it in 10 ms per character. */
class FakeSynthesis {
  readonly spoken: { text: string; voice: string | null; at: number }[] = [];
  speaking = false;
  pending = false;
  paused = false;
  behaviour: FakeSynthBehaviour = "normal";
  private current: FakeUtterance | null = null;
  private timers: number[] = [];

  constructor(private readonly voices: FakeVoice[]) {}

  getVoices(): FakeVoice[] {
    return this.voices;
  }

  speak(utterance: FakeUtterance): void {
    this.spoken.push({ text: utterance.text, voice: utterance.voice?.name ?? null, at: performance.now() });
    if (utterance.volume === 0) return; // the unlock primer
    this.current = utterance;
    if (this.behaviour === "no-start") return; // dropped without a sound or an event (Chrome bug)
    this.speaking = true;
    this.timers.push(window.setTimeout(() => utterance.onstart?.({}), 20));
    if (this.behaviour === "no-end") return;
    this.timers.push(
      window.setTimeout(() => {
        if (this.current !== utterance) return;
        this.current = null;
        this.speaking = false;
        utterance.onend?.({});
      }, 20 + utterance.text.length * 10),
    );
  }

  cancel(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    const utterance = this.current;
    this.current = null;
    this.speaking = false;
    utterance?.onerror?.({ error: "interrupted" });
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

let fakeSynthesis: FakeSynthesis | null = null;
const synthMode = parameters.get("synth");
if (synthMode === "fake") {
  const voices = (parameters.get("voices") ?? "")
    .split(",")
    .filter(Boolean)
    .map((tag): FakeVoice => ({ name: `Fake ${tag}`, lang: tag, localService: true, default: false, voiceURI: `fake-${tag}` }));
  fakeSynthesis = new FakeSynthesis(voices);
  Object.defineProperty(window, "speechSynthesis", { value: fakeSynthesis, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true, writable: true });
} else if (synthMode === "none") {
  Object.defineProperty(window, "speechSynthesis", { value: undefined, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: undefined, configurable: true, writable: true });
}

// The in-page fake server: canned config, a tone for /api/tts, and a transcript for /api/stt.
type WavInfo = { sampleRate: number; channels: number; bitsPerSample: number; durationMs: number; bytes: number; riff: boolean };
const mockServer = {
  enabled: parameters.get("mock") === "1",
  ttsStatus: 200,
  ttsDelayMs: 50,
  ttsRequests: [] as { text: string; language: string }[],
  sttRequests: [] as { language: string; contentType: string; wav: WavInfo }[],
  sttText: "GST bill hege maadodu",
};

async function readWavInfo(blob: Blob): Promise<WavInfo> {
  const view = new DataView(await blob.arrayBuffer());
  const ascii = (offset: number, length: number) => String.fromCharCode(...Array.from({ length }, (_, index) => view.getUint8(offset + index)));
  const sampleRate = view.getUint32(24, true);
  const channels = view.getUint16(22, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataLength = view.getUint32(40, true);
  return {
    riff: ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE" && ascii(36, 4) === "data",
    sampleRate,
    channels,
    bitsPerSample,
    bytes: blob.size,
    durationMs: Math.round((dataLength / (sampleRate * channels * (bitsPerSample / 8))) * 1000),
  };
}

if (mockServer.enabled) {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
    if (url.pathname === "/api/config") {
      return Response.json({
        llm: { ready: false, provider: null, model: null, message: "mock" },
        stt: { ready: true, provider: "sarvam", message: "mock" },
        tts: { ready: true, provider: "sarvam", message: "mock" },
        version: "mock",
      });
    }
    if (url.pathname === "/api/tts") {
      const request = JSON.parse(String(init?.body ?? "{}")) as { text: string; language: string };
      mockServer.ttsRequests.push(request);
      await new Promise((resolve) => setTimeout(resolve, mockServer.ttsDelayMs));
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      if (mockServer.ttsStatus !== 200) return Response.json({ error: "tts_not_configured", message: "mock" }, { status: mockServer.ttsStatus });
      // A tone, 40 ms per character (a stand-in for real speech).
      const sampleRate = 22050;
      const samples = new Float32Array(Math.round((sampleRate * Math.max(300, request.text.length * 40)) / 1000));
      for (let index = 0; index < samples.length; index += 1) samples[index] = 0.2 * Math.sin((2 * Math.PI * 440 * index) / sampleRate);
      const { encodeWav } = await import("../src/voice/wav");
      return new Response(encodeWav(samples, sampleRate), { status: 200, headers: { "Content-Type": "audio/wav" } });
    }
    if (url.pathname === "/api/stt") {
      const body = init?.body instanceof Blob ? init.body : new Blob([]);
      mockServer.sttRequests.push({
        language: url.searchParams.get("lang") ?? "",
        contentType: new Headers(init?.headers).get("Content-Type") ?? "",
        wav: await readWavInfo(body),
      });
      return Response.json({ text: mockServer.sttText, language: "kn", provider: "sarvam", durationMs: 1000 });
    }
    return realFetch(input, init);
  };
}

// Spies: which playback path ran, and whether the mic streams were released.
const audioSpy = { bufferStarts: 0, elementPlays: 0, elementPlaysRejected: 0 };
const originalBufferStart = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, when?: number, offset?: number, duration?: number): void {
  if ((this.buffer?.length ?? 0) > 1) audioSpy.bufferStarts += 1; // the unlock's 1-sample buffer doesn't count
  originalBufferStart.call(this, when, offset, duration);
};
const originalElementPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
  audioSpy.elementPlays += 1;
  return originalElementPlay.call(this).catch((error: unknown) => {
    audioSpy.elementPlaysRejected += 1;
    throw error;
  });
};
const micSpy = { streams: [] as MediaStream[], constraints: [] as MediaStreamConstraints[] };
if (navigator.mediaDevices?.getUserMedia) {
  const originalGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    micSpy.constraints.push(constraints ?? {});
    const stream = await originalGetUserMedia(constraints);
    micSpy.streams.push(stream);
    return stream;
  };
}

// ── The modules ─────────────────────────────────────────────────────────────

const [{ createVoiceCapture }, speechModule, { createTurnPlayer }, { pickVoice }, { fetchConfig }] = await Promise.all([
  import("../src/voice/capture"),
  import("../src/voice/speech"),
  import("../src/voice/turnPlayer"),
  import("../src/voice/voices"),
  import("../src/api/client"),
]);
const { createSpeechOutput, unlockAudio, loadBrowserVoices } = speechModule;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const languageSelect = element<HTMLSelectElement>("language");
const voiceOnBox = element<HTMLInputElement>("voice-on");
const serverTtsBox = element<HTMLInputElement>("server-tts");
const serverSttBox = element<HTMLInputElement>("server-stt");
const settings = {
  language: (): LanguageCode => languageSelect.value as LanguageCode,
  voiceOn: () => voiceOnBox.checked,
  serverTts: () => serverTtsBox.checked,
  serverStt: () => serverSttBox.checked,
};

const speech = createSpeechOutput({ serverTtsReady: settings.serverTts, isVoiceOn: settings.voiceOn });
const player = createTurnPlayer(speech);
const capture = createVoiceCapture({ getLanguage: settings.language, serverSttReady: settings.serverStt });

const samples: Record<LanguageCode, string> = {
  kn: "ನಮಸ್ಕಾರ! [[show:board]] [[canvas:new board flowchart right|GST]] ಅಂಗಡಿ ಗ್ರಾಹಕನಿಗೆ ಮಾರುತ್ತದೆ. [[draw:node shop|Shop]] [[draw:node customer|Customer]] ಬೆಲೆ ರೂ. 1,000 ಮತ್ತು GST 18%. [[draw:arrow shop>customer|bill]] ಒಂದೇ ರಾಜ್ಯ ಆದರೆ CGST 9% ಮತ್ತು SGST 9%. ಈಗ [[point:dash.sales-invoice|Sales Invoice]] **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ.",
  hi: "नमस्ते! [[show:board]] [[canvas:new board flowchart right|GST]] दुकान ग्राहक को सामान बेचती है। [[draw:node shop|Shop]] [[draw:node customer|Customer]] कीमत ₹1,000 और GST 18% है। [[draw:arrow shop>customer|bill]] एक ही राज्य में CGST 9% और SGST 9% लगता है। अब [[point:dash.sales-invoice|Sales Invoice]] **Sales Invoice** पर click कीजिए।",
  en: "Hello! [[show:board]] [[canvas:new board flowchart right|GST]] A shop sells to a customer. [[draw:node shop|Shop]] [[draw:node customer|Customer]] The price is ₹1,000.00 plus 18% GST. [[draw:arrow shop>customer|bill]] In the same state that is CGST 9% and SGST 9%. Now click [[point:dash.sales-invoice|Sales Invoice]] **Sales Invoice**.",
  ta: "வணக்கம்! [[show:board]] இது GST பில். [[draw:node shop|Shop]] இப்போது **Sales Invoice** ஐ click செய்யுங்கள்.",
  te: "నమస్కారం! [[show:board]] ఇది GST బిల్లు. [[draw:node shop|Shop]] ఇప్పుడు **Sales Invoice** పై click చేయండి.",
};

// ── Manual UI ───────────────────────────────────────────────────────────────

let lastTurn: PlayingTurn | null = null;
let heldBack = "";

function describeAction(action: TurnAction): string {
  if (action.kind === "point") return `point ${action.targetId}${action.label ? ` (${action.label})` : ""}`;
  if (action.kind === "show") return `show ${action.view}`;
  return action.raw;
}

function refreshStatus(): void {
  const recognition = "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
  element("status").textContent = [
    `speech mode: ${speech.mode}`,
    `browser voice for ${settings.language()}: ${speechModule.hasBrowserVoiceFor(settings.language()) ? "yes" : "no (captions only for its script)"}`,
    `browser recognition: ${recognition ? "yes" : "no"}`,
    `mock server: ${mockServer.enabled ? "on" : "off"}`,
    `synth: ${synthMode ?? "real"}`,
  ].join("   ·   ");
}

async function playManual(text: string): Promise<void> {
  const log: string[] = [];
  const startedAt = performance.now();
  const stamp = () => `${Math.round(performance.now() - startedAt).toString().padStart(5)} ms`;
  element("turn-log").textContent = "";
  const turn = player.start({
    language: settings.language(),
    speak: true,
    handlers: {
      onAction: (action) => {
        log.push(`${stamp()}  action  ${describeAction(action)}`);
        element("turn-log").textContent = log.join("\n");
      },
      onCaption: (spokenSoFar) => {
        element("caption").textContent = spokenSoFar;
        log.push(`${stamp()}  caption`);
        element("turn-log").textContent = log.join("\n");
      },
    },
  });
  lastTurn = turn;
  turn.push(text);
  turn.end();
  const result = await turn.finished;
  if (result.interrupted) heldBack = turn.heldBack();
  log.push(`${stamp()}  ${result.interrupted ? `interrupted — held back: ${heldBack}` : "finished"}`);
  element("turn-log").textContent = log.join("\n");
}

async function renderVoices(): Promise<void> {
  const voices = await loadBrowserVoices();
  const table = element<HTMLTableElement>("voices");
  const languages: LanguageCode[] = ["kn", "hi", "en", "ta", "te"];
  const picked = new Map(languages.map((language) => [language, pickVoice(voices, language, samples[language])?.name ?? null]));
  const rows = voices.map((voice) => {
    const usedFor = languages.filter((language) => picked.get(language) === voice.name).join(", ");
    return `<tr><td>${voice.name}</td><td>${voice.lang}</td><td>${voice.localService ? "local" : "network"}</td><td class="ok">${usedFor}</td></tr>`;
  });
  const missing = languages.filter((language) => !picked.get(language));
  table.innerHTML =
    `<tr><th>Voice</th><th>Lang</th><th>Where</th><th>Picked for</th></tr>${rows.join("")}` +
    (missing.length ? `<tr><td colspan="4" class="warn">No voice for: ${missing.join(", ")} (those sentences are shown as captions)</td></tr>` : "");
  refreshStatus();
}

async function beginTalk(): Promise<void> {
  if (capture.isListening) return;
  unlockAudio();
  player.interruptCurrent();
  element("talk").classList.add("listening");
  element("partial").textContent = "";
  try {
    await capture.start();
  } catch (error) {
    element("capture-log").textContent = `start failed: ${error instanceof Error ? error.message : String(error)}`;
    element("talk").classList.remove("listening");
  }
}

async function endTalk(): Promise<void> {
  if (!capture.isListening) return;
  element("talk").classList.remove("listening");
  const startedAt = performance.now();
  const result = await capture.stop();
  element("capture-log").textContent = `${JSON.stringify(result)}  (${Math.round(performance.now() - startedAt)} ms after release)`;
  if (result.text) element("partial").textContent = result.text;
}

capture.onLevel((level) => {
  element("meter").style.width = `${Math.round(level * 100)}%`;
});
capture.onPartial((text) => {
  element("partial").textContent = text;
});

element("unlock").addEventListener("click", () => unlockAudio());
element("speak-sample").addEventListener("click", () => {
  unlockAudio();
  void playManual(samples[settings.language()]);
});
element("stop-speaking").addEventListener("click", () => lastTurn?.interrupt());
element("carry-on").addEventListener("click", () => {
  if (heldBack) void playManual(heldBack);
  heldBack = "";
});
element("talk").addEventListener("pointerdown", () => void beginTalk());
element("talk").addEventListener("pointerup", () => void endTalk());
element("talk").addEventListener("pointerleave", () => void endTalk());
window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && !event.repeat && event.target === document.body) {
    event.preventDefault();
    void beginTalk();
  }
});
window.addEventListener("keyup", (event) => {
  if (event.code === "Space" && event.target === document.body) {
    event.preventDefault();
    void endTalk();
  }
});
for (const input of [languageSelect, voiceOnBox, serverTtsBox, serverSttBox]) input.addEventListener("change", refreshStatus);

const config = await fetchConfig();
serverTtsBox.checked = config.tts.ready;
serverSttBox.checked = config.stt.ready;
refreshStatus();
void renderVoices();

// ── Headless API ────────────────────────────────────────────────────────────

type TimedCaption = { at: number; text: string };
type TimedAction = { at: number; action: string };

/** A fake SpeechRecognition that plays a script of results (Chrome's event shapes). */
function installFakeRecognition(script: { endsItselfAfterFirstRun: boolean }): { instances: number; languages: string[] } {
  const stats = { instances: 0, languages: [] as string[] };
  type Handler<T> = ((event: T) => void) | null;
  type ResultEvent = { results: { length: number; [index: number]: { isFinal: boolean; length: number; 0: { transcript: string } } } };
  const result = (transcript: string, isFinal: boolean) => ({ isFinal, length: 1, 0: { transcript } });
  class FakeRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: Handler<unknown> = null;
    onresult: Handler<ResultEvent> = null;
    onerror: Handler<{ error: string }> = null;
    onend: Handler<unknown> = null;
    private run = 0;
    private timers: number[] = [];
    start(): void {
      stats.instances += 1;
      stats.languages.push(this.lang);
      this.run = stats.instances;
      this.later(30, () => this.onstart?.({}));
      if (this.run === 1) {
        this.later(80, () => this.emit([result("GST", false)]));
        this.later(140, () => this.emit([result("GST bill", true), result(" hege", false)]));
        if (script.endsItselfAfterFirstRun) this.later(200, () => this.onend?.({})); // Chrome ending after a pause
      } else {
        this.later(80, () => this.emit([result("maadodu", false)]));
      }
    }
    stop(): void {
      // Chrome finalizes what it heard, then ends.
      this.later(40, () => {
        if (this.run === 1) this.emit([result("GST bill", true), result(" hege maadodu", true)]);
        else this.emit([result("maadodu", true)]);
        this.onend?.({});
      });
    }
    abort(): void {
      for (const timer of this.timers) clearTimeout(timer);
      this.onend?.({});
    }
    private emit(results: ReturnType<typeof result>[]): void {
      const list: ResultEvent["results"] = { length: results.length };
      results.forEach((entry, index) => {
        list[index] = entry;
      });
      this.onresult?.({ results: list });
    }
    private later(milliseconds: number, action: () => void): void {
      this.timers.push(window.setTimeout(action, milliseconds));
    }
  }
  Object.defineProperty(window, "SpeechRecognition", { value: FakeRecognition, configurable: true, writable: true });
  Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined, configurable: true, writable: true });
  return stats;
}

const harness = {
  ready: true,
  mockServer,
  info() {
    return {
      mode: speech.mode,
      hasSpeechSynthesis: typeof window.speechSynthesis !== "undefined",
      hasRecognition: "SpeechRecognition" in window || "webkitSpeechRecognition" in window,
      hasAudioWorklet: typeof AudioWorkletNode !== "undefined",
      modules: {
        capture: typeof createVoiceCapture === "function",
        speech: typeof createSpeechOutput === "function" && typeof unlockAudio === "function",
        turnPlayer: typeof createTurnPlayer === "function",
      },
    };
  },
  setSettings(next: { language?: LanguageCode; voiceOn?: boolean; serverTts?: boolean; serverStt?: boolean }) {
    if (next.language) languageSelect.value = next.language;
    if (next.voiceOn !== undefined) voiceOnBox.checked = next.voiceOn;
    if (next.serverTts !== undefined) serverTtsBox.checked = next.serverTts;
    if (next.serverStt !== undefined) serverSttBox.checked = next.serverStt;
    refreshStatus();
    return speech.mode;
  },
  async listVoices() {
    const voices = await loadBrowserVoices();
    return voices.map((voice) => ({ name: voice.name, lang: voice.lang, localService: voice.localService }));
  },
  async pickedVoices() {
    const voices = await loadBrowserVoices();
    const languages: LanguageCode[] = ["kn", "hi", "en", "ta", "te"];
    return Object.fromEntries(languages.map((language) => [language, pickVoice(voices, language, samples[language])?.name ?? null]));
  },
  /** Prepares and plays one sentence; reports how it ended and how long it took. */
  async speakSentence(text: string, language: LanguageCode, stopAfterMs?: number) {
    const startedAt = performance.now();
    const prepared = speech.prepare(text, language);
    if (stopAfterMs !== undefined) setTimeout(() => speech.stopAll(), stopAfterMs);
    const outcome = await prepared.play();
    return { outcome, ms: Math.round(performance.now() - startedAt), mode: speech.mode };
  },
  async playTurn(text: string, language: LanguageCode, speak = true, interruptAfterMs?: number) {
    const startedAt = performance.now();
    const captions: TimedCaption[] = [];
    const actions: TimedAction[] = [];
    const turn = player.start({
      language,
      speak,
      handlers: {
        onAction: (action) => actions.push({ at: Math.round(performance.now() - startedAt), action: describeAction(action) }),
        onCaption: (spokenSoFar) => captions.push({ at: Math.round(performance.now() - startedAt), text: spokenSoFar }),
      },
    });
    turn.push(text);
    turn.end();
    if (interruptAfterMs !== undefined) setTimeout(() => turn.interrupt(), interruptAfterMs);
    const result: TurnResult = await turn.finished;
    return { result, captions, actions, heldBack: turn.heldBack(), ms: Math.round(performance.now() - startedAt) };
  },
  fakeSpoken() {
    return fakeSynthesis?.spoken ?? null;
  },
  setFakeSynthBehaviour(behaviour: FakeSynthBehaviour) {
    if (fakeSynthesis) fakeSynthesis.behaviour = behaviour;
  },
  audioSpy() {
    return { ...audioSpy };
  },
  /** Mic tracks opened so far that are still live (0 after stop(): the browser's mic indicator is off). */
  liveMicTracks() {
    return micSpy.streams.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState === "live").length;
  },
  micConstraints() {
    return micSpy.constraints.map((constraints) => JSON.parse(JSON.stringify(constraints)) as unknown);
  },
  /** Holds the mic for holdMs, then stops; returns the result with the levels and partials seen. */
  async capture(holdMs: number) {
    const levels: number[] = [];
    const partials: string[] = [];
    const stopLevels = capture.onLevel((level) => levels.push(level));
    const stopPartials = capture.onPartial((text) => partials.push(text));
    let startError: string | null = null;
    const startedAt = performance.now();
    try {
      await capture.start();
    } catch (error) {
      startError = error instanceof Error ? error.message : String(error);
    }
    const startMs = Math.round(performance.now() - startedAt);
    const listening = capture.isListening;
    await new Promise((resolve) => setTimeout(resolve, holdMs));
    const stoppedAt = performance.now();
    const result: CaptureResult = await capture.stop();
    const stopMs = Math.round(performance.now() - stoppedAt);
    stopLevels();
    stopPartials();
    return { result, startError, startMs, stopMs, listening, listeningAfter: capture.isListening, levels, partials, sttRequests: mockServer.sttRequests.slice() };
  },
  denyMicrophone() {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  },
  installFakeRecognition,
  removeRecognition() {
    Object.defineProperty(window, "SpeechRecognition", { value: undefined, configurable: true, writable: true });
    Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined, configurable: true, writable: true });
  },
  unlockAudio,
};

(window as unknown as { voiceHarness: typeof harness }).voiceHarness = harness;
