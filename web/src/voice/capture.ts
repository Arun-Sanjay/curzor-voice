// The learner's voice in: hold to talk, release to get the transcript.
//
//   server STT ready → the mic is recorded through an AudioWorklet (or a
//     ScriptProcessor on old browsers), downsampled to 16 kHz mono PCM16, sent
//     as a WAV to /api/stt (Sarvam or ElevenLabs).
//   otherwise → the browser's SpeechRecognition (Chrome, Edge) in the chosen
//     language, with live words while the learner speaks. A separate mic
//     stream drives the level meter when the browser allows it.
//   neither → start() still resolves and stop() says "not_supported" (the
//     typed input box still works).
//
// The mic is released after every utterance, so the browser's mic indicator
// goes off while Curzor talks. A quick tap (under 350 ms) is "too_short".

import { transcribeAudio } from "../api/client";
import { languageInfo, type LanguageCode } from "../../../shared/languages";
import type { CaptureResult, VoiceCapture, VoiceCaptureOptions } from "../contracts";
import { encodeWav, meterLevelFromRms, mergeChunks, peakWindowRms, resample, STT_SAMPLE_RATE } from "./wav";

const MIN_AUDIO_MS = 350;
/** Keep recording a moment after release: the last syllable is still on its way through the audio pipeline. */
const RELEASE_TAIL_MS = 150;
const LEVEL_INTERVAL_MS = 50;
/** Below this the mic sent digital silence (muted input): don't upload it. */
const SILENCE_RMS = 0.001;
const BROWSER_END_TIMEOUT_MS = 2500;
/** If the recognizer neither starts nor fails by then, carry on anyway rather than hang the talk button. */
const BROWSER_START_TIMEOUT_MS = 8000;
/** Chrome ends continuous recognition on its own after a silence: restart it while the learner still holds. */
const BROWSER_MAX_RESTARTS = 6;

const microphoneConstraints: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

const nothing = (error: string, language: LanguageCode | null = null): CaptureResult => ({ text: "", language, source: "none", error });

// ── Session plumbing ────────────────────────────────────────────────────────

type Emitters = {
  level: (level: number) => void;
  partial: (text: string) => void;
};

interface CaptureSession {
  /** Opens the mic / recognizer. Rejects with Error("mic_denied") etc. */
  begin(): Promise<void>;
  /** Stops and returns the transcript. */
  finish(): Promise<CaptureResult>;
  /** Stops, throws everything away; a pending finish() resolves "cancelled". */
  cancel(): void;
}

export function createVoiceCapture(options: VoiceCaptureOptions): VoiceCapture {
  const levelListeners = new Set<(level: number) => void>();
  const partialListeners = new Set<(text: string) => void>();
  const emitters: Emitters = {
    level: (level) => {
      for (const listener of levelListeners) {
        try {
          listener(level);
        } catch (error) {
          console.error("[capture] level listener failed", error);
        }
      }
    },
    partial: (text) => {
      for (const listener of partialListeners) {
        try {
          listener(text);
        } catch (error) {
          console.error("[capture] partial listener failed", error);
        }
      }
    },
  };

  let session: CaptureSession | null = null;
  let starting: Promise<void> | null = null;
  /** Sessions stopped but still transcribing (cancel() aborts them too). */
  const finishing = new Set<CaptureSession>();

  return {
    start(): Promise<void> {
      if (session) return starting ?? Promise.resolve();
      const language = options.getLanguage();
      const created = createSession(options.serverSttReady(), language, emitters);
      session = created;
      const begun = created.begin().catch((error: unknown) => {
        if (session === created) {
          session = null;
          starting = null;
        }
        created.cancel();
        throw microphoneError(error);
      });
      starting = begun;
      return begun;
    },

    async stop(): Promise<CaptureResult> {
      const current = session;
      const pendingStart = starting;
      if (!current) return nothing("not_listening");
      session = null;
      starting = null;
      // Registered before waiting for start(), so a cancel() from here on reaches it.
      finishing.add(current);
      try {
        try {
          await pendingStart;
        } catch (error) {
          return nothing(error instanceof Error ? error.message : "mic_failed");
        }
        return await current.finish();
      } catch (error) {
        console.error("[capture] stopping failed", error);
        return nothing("stt_failed");
      } finally {
        finishing.delete(current);
      }
    },

    cancel(): void {
      const current = session;
      session = null;
      starting = null;
      current?.cancel();
      for (const stopped of finishing) stopped.cancel();
      finishing.clear();
    },

    onLevel(listener: (level: number) => void): () => void {
      levelListeners.add(listener);
      return () => {
        levelListeners.delete(listener);
      };
    },

    onPartial(listener: (text: string) => void): () => void {
      partialListeners.add(listener);
      return () => {
        partialListeners.delete(listener);
      };
    },

    get isListening(): boolean {
      return session !== null;
    },
  };
}

function createSession(serverSttReady: boolean, language: LanguageCode, emitters: Emitters): CaptureSession {
  if (serverSttReady && canRecordAudio()) return new RecordingSession(language, emitters);
  const Recognition = recognitionConstructor();
  if (Recognition) return new RecognitionSession(Recognition, language, emitters);
  return new UnsupportedSession();
}

// ── Mic and level meter ─────────────────────────────────────────────────────

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

function audioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  return candidate.AudioContext ?? candidate.webkitAudioContext ?? null;
}

function canRecordAudio(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && audioContextConstructor() !== null;
}

/** Opens the mic; refusals become Error("mic_denied"), a missing mic Error("no_microphone"). */
async function openMicrophone(): Promise<MediaStream> {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") throw new Error("not_supported");
  try {
    return await navigator.mediaDevices.getUserMedia(microphoneConstraints);
  } catch (error) {
    throw microphoneError(error);
  }
}

function microphoneError(error: unknown): Error {
  const name = typeof error === "object" && error !== null ? String((error as { name?: unknown }).name ?? "") : "";
  const message = error instanceof Error ? error.message : String(error);
  if (["mic_denied", "no_microphone", "mic_busy", "mic_failed", "not_supported", "stt_failed"].includes(message)) return new Error(message);
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return new Error("mic_denied");
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return new Error("no_microphone");
  if (name === "NotReadableError" || name === "TrackStartError") return new Error("mic_busy");
  return new Error("mic_failed");
}

function stopTracks(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/** A muted node into the destination: some browsers only process nodes connected to the output. */
function mutedSink(context: AudioContext): GainNode {
  const sink = context.createGain();
  sink.gain.value = 0;
  sink.connect(context.destination);
  return sink;
}

/** Calls `emit` about 20 times a second with the speech band's loudness, 0…1. Returns a stop function. */
function startLevelMeter(context: AudioContext, source: AudioNode, sink: AudioNode, emit: (level: number) => void): () => void {
  const highPass = context.createBiquadFilter();
  highPass.type = "highpass";
  highPass.frequency.value = 150;
  const lowPass = context.createBiquadFilter();
  lowPass.type = "lowpass";
  lowPass.frequency.value = 4000;
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0;
  source.connect(highPass);
  highPass.connect(lowPass);
  lowPass.connect(analyser);
  analyser.connect(sink);
  const samples = new Float32Array(analyser.fftSize);
  let shown = 0;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
    const level = meterLevelFromRms(Math.sqrt(sum / samples.length));
    // Rises at once, falls gently: easier to read than the raw value.
    shown = level >= shown ? level : shown * 0.7 + level * 0.3;
    emit(shown);
  }, LEVEL_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    for (const node of [highPass, lowPass, analyser]) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
    emit(0);
  };
}

// ── Server STT: record, then upload a WAV ───────────────────────────────────

const workletProcessorName = "curzor-capture";
// Runs on the audio thread: averages the input channels to mono and posts
// 2048-sample chunks (about 43 ms at 48 kHz) to the page.
const workletSource = `
class CurzorCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(2048);
    this.filled = 0;
    this.active = true;
    this.port.onmessage = (event) => {
      if (event.data === "flush") {
        this.port.postMessage({ samples: this.chunk.slice(0, this.filled), flushed: true });
        this.filled = 0;
      } else if (event.data === "stop") {
        this.active = false;
      }
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (this.active && input && input.length > 0 && input[0]) {
      const channels = input.length;
      const frames = input[0].length;
      for (let frame = 0; frame < frames; frame += 1) {
        let sum = 0;
        for (let channel = 0; channel < channels; channel += 1) sum += input[channel][frame];
        this.chunk[this.filled] = sum / channels;
        this.filled += 1;
        if (this.filled === this.chunk.length) {
          this.port.postMessage({ samples: this.chunk, flushed: false }, [this.chunk.buffer]);
          this.chunk = new Float32Array(2048);
          this.filled = 0;
        }
      }
    }
    return this.active;
  }
}
registerProcessor("${workletProcessorName}", CurzorCaptureProcessor);
`;

let workletModuleUrl: string | null = null;

function workletUrl(): string {
  workletModuleUrl ??= URL.createObjectURL(new Blob([workletSource], { type: "application/javascript" }));
  return workletModuleUrl;
}

type WorkletMessage = { samples: Float32Array; flushed: boolean };

class RecordingSession implements CaptureSession {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stopMeter: (() => void) | null = null;
  private chunks: Float32Array[] = [];
  private onFlushed: (() => void) | null = null;
  private cancelled = false;
  private released = false;
  private readonly transcription = new AbortController();

  constructor(
    private readonly language: LanguageCode,
    private readonly emitters: Emitters,
  ) {}

  async begin(): Promise<void> {
    const stream = await openMicrophone();
    if (this.cancelled) {
      // Cancelled while the mic was opening: release() has already run (with
      // no stream yet), so stop this one here or the mic stays on.
      stopTracks(stream);
      return;
    }
    this.stream = stream;
    const Constructor = audioContextConstructor();
    if (!Constructor) throw new Error("not_supported");
    let context = new Constructor({ latencyHint: "interactive" });
    let source: MediaStreamAudioSourceNode;
    try {
      source = context.createMediaStreamSource(stream);
    } catch {
      // Firefox can't mix sample rates: match the mic's.
      void context.close().catch(() => undefined);
      const micRate = stream.getAudioTracks()[0]?.getSettings().sampleRate;
      context = new Constructor(micRate ? { sampleRate: micRate } : undefined);
      source = context.createMediaStreamSource(stream);
    }
    this.context = context;
    this.source = source;
    if (context.state !== "running") await Promise.race([context.resume().catch(() => undefined), delay(500)]);
    if (this.cancelled) {
      this.release();
      return;
    }

    const sink = mutedSink(context);
    const usesWorklet = await this.connectWorklet(context, source, sink);
    if (this.cancelled) {
      this.release();
      return;
    }
    if (!usesWorklet) {
      // Old browsers: ScriptProcessorNode (deprecated, but still everywhere).
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (!this.released) this.chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(sink);
      this.processor = processor;
    }
    this.stopMeter = startLevelMeter(context, source, sink, this.emitters.level);
    if (this.cancelled) this.release();
  }

  private async connectWorklet(context: AudioContext, source: MediaStreamAudioSourceNode, sink: AudioNode): Promise<boolean> {
    if (!context.audioWorklet || typeof AudioWorkletNode === "undefined") return false;
    try {
      await context.audioWorklet.addModule(workletUrl());
      const worklet = new AudioWorkletNode(context, workletProcessorName, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      worklet.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
        if (event.data.samples.length > 0 && !this.released) this.chunks.push(event.data.samples);
        if (event.data.flushed) this.onFlushed?.();
      };
      source.connect(worklet);
      worklet.connect(sink);
      this.worklet = worklet;
      return true;
    } catch (error) {
      console.warn("[capture] AudioWorklet unavailable, using ScriptProcessor", error);
      return false;
    }
  }

  async finish(): Promise<CaptureResult> {
    if (this.cancelled) return nothing("cancelled");
    await delay(RELEASE_TAIL_MS);
    await this.flushWorklet();
    const sampleRate = this.context?.sampleRate ?? 48000;
    this.release();
    if (this.cancelled) return nothing("cancelled");

    const samples = mergeChunks(this.chunks);
    this.chunks = [];
    const durationMs = (samples.length / sampleRate) * 1000;
    if (durationMs < MIN_AUDIO_MS) return nothing("too_short");
    if (peakWindowRms(samples, sampleRate * 0.02) < SILENCE_RMS) return nothing("no_speech");

    const wav = new Blob([encodeWav(resample(samples, sampleRate, STT_SAMPLE_RATE), STT_SAMPLE_RATE)], { type: "audio/wav" });
    const response = await transcribeAudio(wav, this.language, this.transcription.signal);
    if (this.cancelled) return nothing("cancelled");
    if ("error" in response) {
      console.warn(`[capture] speech to text failed: ${response.error}`);
      return nothing(response.error === "aborted" ? "cancelled" : "stt_failed");
    }
    const text = response.text.replace(/\s+/g, " ").trim();
    if (!text) return nothing("no_speech", response.language);
    return { text, language: response.language, source: "server" };
  }

  cancel(): void {
    this.cancelled = true;
    this.transcription.abort();
    this.onFlushed?.();
    this.release();
    this.chunks = [];
  }

  /** Asks the worklet for its last partial chunk (waits at most 150 ms). */
  private flushWorklet(): Promise<void> {
    const worklet = this.worklet;
    if (!worklet || this.released) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, 150);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.onFlushed = () => {
        this.onFlushed = null;
        done();
      };
      worklet.port.postMessage("flush");
    });
  }

  private release(): void {
    if (this.released) return;
    this.released = true;
    this.stopMeter?.();
    this.stopMeter = null;
    if (this.worklet) {
      this.worklet.port.postMessage("stop");
      this.worklet.port.onmessage = null;
    }
    if (this.processor) this.processor.onaudioprocess = null;
    for (const node of [this.source, this.worklet, this.processor]) {
      try {
        node?.disconnect();
      } catch {
        // already disconnected
      }
    }
    stopTracks(this.stream);
    this.stream = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }
}

// ── Browser SpeechRecognition (keyless) ─────────────────────────────────────

// The Web Speech API's recognizer isn't in TypeScript's DOM types; this is the part used.
type RecognitionAlternative = { transcript: string };
type RecognitionResult = { readonly isFinal: boolean; readonly length: number; [index: number]: RecognitionAlternative };
type RecognitionResultEvent = { readonly results: { readonly length: number; [index: number]: RecognitionResult } };
type RecognitionErrorEvent = { readonly error: string; readonly message?: string };
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null;
}

/** Recognizer errors that end the session, as CaptureResult errors. */
function fatalRecognitionError(error: string): string | null {
  switch (error) {
    case "not-allowed":
    case "service-not-allowed":
      return "mic_denied";
    case "audio-capture":
      return "no_microphone";
    case "network":
      return "stt_failed";
    case "language-not-supported":
      return "not_supported";
    default:
      return null; // "no-speech", "aborted": not fatal
  }
}

class RecognitionSession implements CaptureSession {
  private recognition: Recognition | null = null;
  /** Words from earlier runs (Chrome ends a run after a silence; it is restarted). */
  private committedText = "";
  private finalText = "";
  private interimText = "";
  private fatalError: string | null = null;
  private stopping = false;
  private cancelled = false;
  private ended = false;
  private restarts = 0;
  private endWaiters: (() => void)[] = [];
  private onStarted: (() => void) | null = null;
  private onStartFailed: ((error: Error) => void) | null = null;
  private meterStream: MediaStream | null = null;
  private meterContext: AudioContext | null = null;
  private stopMeter: (() => void) | null = null;
  private meterReleased = false;

  constructor(
    private readonly Recognition: RecognitionConstructor,
    private readonly language: LanguageCode,
    private readonly emitters: Emitters,
  ) {}

  begin(): Promise<void> {
    void this.openMeter();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (error: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.onStarted = null;
        this.onStartFailed = null;
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => settle(null), BROWSER_START_TIMEOUT_MS);
      this.onStarted = () => settle(null);
      this.onStartFailed = (error) => settle(error);
      try {
        this.startRun();
      } catch (error) {
        console.error("[capture] speech recognition didn't start", error);
        settle(new Error("not_supported"));
      }
    });
  }

  private startRun(): void {
    const recognition = new this.Recognition();
    recognition.lang = languageInfo(this.language).bcp47;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => this.onStarted?.();
    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += ` ${transcript}`;
        else interimText += ` ${transcript}`;
      }
      this.finalText = finalText;
      this.interimText = interimText;
      if (!this.cancelled) this.emitters.partial(this.transcript());
    };
    recognition.onerror = (event) => {
      const fatal = fatalRecognitionError(event.error);
      if (!fatal) return;
      this.fatalError ??= fatal;
      this.onStartFailed?.(new Error(fatal));
    };
    recognition.onend = () => {
      // A run's words are kept; a run that ended mid-word keeps its last guess too.
      this.committedText = joinWords(this.committedText, this.finalText, this.interimText);
      this.finalText = "";
      this.interimText = "";
      if (!this.stopping && !this.cancelled && !this.fatalError && this.restarts < BROWSER_MAX_RESTARTS) {
        this.restarts += 1;
        try {
          this.startRun();
          return;
        } catch (error) {
          console.warn("[capture] couldn't restart speech recognition", error);
        }
      }
      this.markEnded();
    };
    this.recognition = recognition;
    recognition.start();
  }

  async finish(): Promise<CaptureResult> {
    if (this.cancelled) return nothing("cancelled");
    this.stopping = true;
    if (!this.ended) {
      try {
        this.recognition?.stop();
      } catch {
        // already stopped
      }
      await this.waitForEnd(BROWSER_END_TIMEOUT_MS);
    }
    this.releaseMeter();
    if (this.cancelled) return nothing("cancelled");
    const text = this.transcript();
    if (text) return { text, language: this.language, source: "browser" };
    return nothing(this.fatalError ?? "no_speech");
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    try {
      this.recognition?.abort();
    } catch {
      // already stopped
    }
    this.releaseMeter();
    this.markEnded();
  }

  private transcript(): string {
    return joinWords(this.committedText, this.finalText, this.interimText);
  }

  private waitForEnd(timeoutMs: number): Promise<void> {
    if (this.ended) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.endWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private markEnded(): void {
    this.ended = true;
    const waiters = this.endWaiters;
    this.endWaiters = [];
    for (const waiter of waiters) waiter();
  }

  /** A separate mic stream just for the level meter; any failure is ignored (recognition doesn't need it). */
  private async openMeter(): Promise<void> {
    const Constructor = audioContextConstructor();
    if (!Constructor || typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(microphoneConstraints);
      if (this.meterReleased) {
        stopTracks(stream);
        return;
      }
      this.meterStream = stream;
      const context = new Constructor({ latencyHint: "interactive" });
      this.meterContext = context;
      if (context.state !== "running") void context.resume().catch(() => undefined);
      const source = context.createMediaStreamSource(stream);
      this.stopMeter = startLevelMeter(context, source, mutedSink(context), this.emitters.level);
    } catch {
      this.closeMeter();
    }
  }

  private releaseMeter(): void {
    this.meterReleased = true;
    this.closeMeter();
  }

  private closeMeter(): void {
    this.stopMeter?.();
    this.stopMeter = null;
    stopTracks(this.meterStream);
    this.meterStream = null;
    void this.meterContext?.close().catch(() => undefined);
    this.meterContext = null;
  }
}

function joinWords(...parts: string[]): string {
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

// ── Neither available ───────────────────────────────────────────────────────

class UnsupportedSession implements CaptureSession {
  begin(): Promise<void> {
    return Promise.resolve();
  }
  finish(): Promise<CaptureResult> {
    return Promise.resolve(nothing("not_supported"));
  }
  cancel(): void {}
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
