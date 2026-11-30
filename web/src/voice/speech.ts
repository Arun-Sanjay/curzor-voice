// Curzor's voice: speaks one sentence at a time from the best source there is.
//
//   server  – /api/tts (Sarvam or ElevenLabs). prepare() starts the fetch at
//             once, so the turn player gets the next sentences while one plays.
//   browser – speechSynthesis with the best voice for the sentence's script
//             (voices.ts). A Kannada, Tamil or Telugu sentence is never read by
//             another language's voice: with no voice for it, it is silent.
//   silent  – captions only, held about 65 ms per character (at least 900 ms).
// A sentence whose server audio fails falls back to the browser voice, then
// to silent pacing, so the captions (and the board) always keep moving.
//
// Browsers block audio until the page has had a user gesture, so the shell
// calls unlockAudio() on the first click or key press.

import { synthesizeSpeech } from "../api/client";
import type { LanguageCode } from "../../../shared/languages";
import type { PreparedSpeech, SpeechOutput, SpeechOutputOptions } from "../contracts";
import { pickVoice, voicesForLanguage } from "./voices";

const SILENT_MS_PER_CHARACTER = 65;
const SILENT_MIN_MS = 900;
/** Voices load asynchronously (voiceschanged); wait this long at most. */
const VOICES_WAIT_MS = 1000;
/** Chrome sometimes drops an utterance without any event; give up waiting for it to start after this. */
const SPEECH_START_TIMEOUT_MS = 3000;
/** Chrome's network voices stop after ~15 s unless paused and resumed now and then. */
const NETWORK_VOICE_KEEPALIVE_MS = 10000;
/** Chrome drops an utterance spoken right after cancel(); wait this long between them. */
const AFTER_CANCEL_DELAY_MS = 80;

type SpeechMode = "server" | "browser" | "silent";
type PlayOutcome = "ended" | "interrupted" | "failed";

/** How long a sentence is held with no voice. */
export function silentPaceMs(text: string): number {
  return Math.max(SILENT_MIN_MS, text.length * SILENT_MS_PER_CHARACTER);
}

// ── Shared audio context and autoplay unlock ────────────────────────────────

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

let sharedAudioContext: AudioContext | null = null;
let speechSynthesisPrimed = false;

function audioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  return candidate.AudioContext ?? candidate.webkitAudioContext ?? null;
}

function sharedContext(create: boolean): AudioContext | null {
  if (sharedAudioContext && sharedAudioContext.state !== "closed") return sharedAudioContext;
  if (!create) return null;
  const Constructor = audioContextConstructor();
  if (!Constructor) return null;
  try {
    sharedAudioContext = new Constructor({ latencyHint: "interactive" });
  } catch {
    sharedAudioContext = null;
  }
  return sharedAudioContext;
}

/**
 * Call on the first user gesture (and freely on later ones): resumes the
 * shared AudioContext with a silent buffer and primes speechSynthesis, so
 * Curzor can speak later without being blocked as autoplay.
 */
export function unlockAudio(): void {
  const context = sharedContext(true);
  if (context) {
    if (context.state !== "running") void context.resume().catch(() => undefined);
    try {
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 1, context.sampleRate);
      source.connect(context.destination);
      source.start(0);
    } catch {
      // Nothing to unlock with; playback falls back to an audio element.
    }
  }
  const synthesis = speechSynthesisOrNull();
  if (!synthesis) return;
  void loadBrowserVoices();
  if (speechSynthesisPrimed) return;
  speechSynthesisPrimed = true;
  try {
    const primer = new SpeechSynthesisUtterance(" ");
    primer.volume = 0;
    synthesis.speak(primer);
  } catch {
    // Priming is best effort.
  }
}

// ── Browser voices ──────────────────────────────────────────────────────────

let voicesCache: SpeechSynthesisVoice[] = [];
/** getVoices() was given its chance to load (an empty list now means "no voices"). */
let voicesSettled = false;
let voicesLoading: Promise<SpeechSynthesisVoice[]> | null = null;
let voicesListenerAttached = false;
/** Chrome loses track of utterances that get garbage-collected (onend never fires): keep them referenced. */
const liveUtterances = new Set<SpeechSynthesisUtterance>();

function speechSynthesisOrNull(): SpeechSynthesis | null {
  if (typeof window === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return null;
  return window.speechSynthesis ?? null;
}

/** The browser's voices, waiting up to `timeoutMs` for them to load. Resolves [] without speechSynthesis. */
export function loadBrowserVoices(timeoutMs = VOICES_WAIT_MS): Promise<SpeechSynthesisVoice[]> {
  const synthesis = speechSynthesisOrNull();
  if (!synthesis) return Promise.resolve([]);
  if (!voicesListenerAttached) {
    voicesListenerAttached = true;
    synthesis.addEventListener("voiceschanged", () => {
      voicesCache = synthesis.getVoices();
    });
  }
  const voicesNow = synthesis.getVoices();
  if (voicesNow.length > 0) {
    voicesCache = voicesNow;
    voicesSettled = true;
    return Promise.resolve(voicesNow);
  }
  if (voicesSettled) return Promise.resolve(voicesCache);
  voicesLoading ??= new Promise<SpeechSynthesisVoice[]>((resolve) => {
    const finish = () => {
      synthesis.removeEventListener("voiceschanged", finish);
      clearTimeout(timer);
      voicesCache = synthesis.getVoices();
      voicesSettled = true;
      voicesLoading = null;
      resolve(voicesCache);
    };
    const timer = setTimeout(finish, timeoutMs);
    synthesis.addEventListener("voiceschanged", finish);
  });
  return voicesLoading;
}

/** Whether this browser has a voice that can read `language` in its own script (for a "captions only" hint). */
export function hasBrowserVoiceFor(language: LanguageCode): boolean {
  return voicesForLanguage(voicesCache, language).length > 0;
}

/** The voices loaded so far that speak `language`, best first. */
export function browserVoicesFor(language: LanguageCode): SpeechSynthesisVoice[] {
  return voicesForLanguage(voicesCache, language);
}

// ── One sentence ────────────────────────────────────────────────────────────

type ServerAudio = { blob: Blob; buffer: AudioBuffer | null };

type OutputState = {
  mode(): SpeechMode;
  forget(speech: SentenceSpeech): void;
};

class SentenceSpeech implements PreparedSpeech {
  /**
   * Resolves once the sentence can start without delay (server audio fetched,
   * or browser voices loaded). Not in the contract: the turn player uses it to
   * start a sentence's caption and actions together with its audio.
   */
  readonly ready: Promise<void>;

  private cancelled = false;
  private started = false;
  private readonly abort = new AbortController();
  private audio: Promise<ServerAudio | null> | null = null;
  private stopPlayback: (() => void) | null = null;
  private resolveCancelled: () => void = () => {};
  private readonly cancelledSignal: Promise<"interrupted">;

  constructor(
    private readonly text: string,
    private readonly language: LanguageCode,
    private readonly output: OutputState,
  ) {
    this.cancelledSignal = new Promise<"interrupted">((resolve) => {
      this.resolveCancelled = () => resolve("interrupted");
    });
    const mode = output.mode();
    if (mode === "server") this.audio = this.fetchAudio();
    this.ready = this.audio
      ? this.audio.then(() => undefined)
      : mode === "browser"
        ? loadBrowserVoices().then(() => undefined)
        : Promise.resolve();
  }

  play(): Promise<PlayOutcome> {
    if (this.cancelled) return Promise.resolve("interrupted");
    if (this.started) return Promise.resolve("failed");
    this.started = true;
    const playing = this.run().catch((error: unknown) => {
      console.error("[speech] playback failed", error);
      return "failed" as const;
    });
    return Promise.race([playing, this.cancelledSignal]).finally(() => this.free());
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.abort.abort();
    const stop = this.stopPlayback;
    this.stopPlayback = null;
    stop?.();
    this.resolveCancelled();
    this.free();
  }

  private async run(): Promise<PlayOutcome> {
    const startedAt = Date.now();
    const mode = this.output.mode();
    if (mode === "server") {
      this.audio ??= this.fetchAudio();
      const audio = await this.audio;
      if (this.cancelled) return "interrupted";
      if (audio) {
        const outcome = await this.playServerAudio(audio);
        if (outcome !== "failed") return outcome;
      }
    }
    if (mode !== "silent") {
      const outcome = await this.speakWithBrowserVoice();
      if (outcome === "ended" || outcome === "interrupted") return outcome;
    }
    if (this.cancelled) return "interrupted";
    // No voice for this sentence: hold it as long as it would take to say.
    return this.paceSilently(silentPaceMs(this.text) - (Date.now() - startedAt));
  }

  private async fetchAudio(): Promise<ServerAudio | null> {
    try {
      const blob = await synthesizeSpeech(this.text, this.language, this.abort.signal);
      if (!blob || this.cancelled) return null;
      let buffer: AudioBuffer | null = null;
      const context = sharedContext(true);
      if (context) {
        try {
          buffer = await context.decodeAudioData(await blob.arrayBuffer());
        } catch {
          buffer = null; // an audio element may still play it
        }
      }
      return { blob, buffer };
    } catch {
      return null;
    }
  }

  private async playServerAudio(audio: ServerAudio): Promise<PlayOutcome> {
    const context = sharedContext(false);
    if (context && audio.buffer) {
      if (context.state !== "running") await Promise.race([context.resume().catch(() => undefined), delay(300)]);
      if (this.cancelled) return "interrupted";
      if (context.state === "running") return this.playBuffer(context, audio.buffer);
    }
    return this.playElement(audio.blob);
  }

  private playBuffer(context: AudioContext, buffer: AudioBuffer): Promise<PlayOutcome> {
    return new Promise<PlayOutcome>((resolve) => {
      let settled = false;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const finish = (outcome: PlayOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        source.onended = null;
        this.stopPlayback = null;
        try {
          source.disconnect();
        } catch {
          // already disconnected
        }
        resolve(outcome);
      };
      // If "ended" never comes (a suspended context), don't hang the turn.
      const watchdog = setTimeout(() => finish("ended"), buffer.duration * 1000 + 1500);
      source.onended = () => finish("ended");
      this.stopPlayback = () => {
        try {
          source.stop();
        } catch {
          // not started
        }
        finish("interrupted");
      };
      try {
        source.start();
      } catch {
        finish("failed");
      }
    });
  }

  private playElement(blob: Blob): Promise<PlayOutcome> {
    if (typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") return Promise.resolve("failed");
    return new Promise<PlayOutcome>((resolve) => {
      const url = URL.createObjectURL(blob);
      const element = new Audio();
      element.preload = "auto";
      let settled = false;
      const finish = (outcome: PlayOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        element.onended = null;
        element.onerror = null;
        element.onloadedmetadata = null;
        element.pause();
        element.removeAttribute("src");
        URL.revokeObjectURL(url);
        this.stopPlayback = null;
        resolve(outcome);
      };
      let watchdog = setTimeout(() => finish("ended"), Math.max(4000, this.text.length * 150 + 4000));
      element.onloadedmetadata = () => {
        if (!Number.isFinite(element.duration)) return;
        clearTimeout(watchdog);
        watchdog = setTimeout(() => finish("ended"), element.duration * 1000 + 1500);
      };
      element.onended = () => finish("ended");
      element.onerror = () => finish("failed");
      this.stopPlayback = () => finish("interrupted");
      element.src = url;
      element.play().catch(() => finish("failed"));
    });
  }

  private async speakWithBrowserVoice(): Promise<PlayOutcome | "no-voice"> {
    const synthesis = speechSynthesisOrNull();
    if (!synthesis) return "no-voice";
    const voices = await Promise.race([loadBrowserVoices(), this.cancelledSignal.then((): SpeechSynthesisVoice[] => [])]);
    if (this.cancelled) return "interrupted";
    const voice = pickVoice(voices, this.language, this.text);
    if (!voice) return "no-voice";
    if (synthesis.speaking || synthesis.pending) {
      synthesis.cancel();
      await delay(AFTER_CANCEL_DELAY_MS);
      if (this.cancelled) return "interrupted";
    }
    if (synthesis.paused) synthesis.resume();
    return this.speakUtterance(synthesis, voice);
  }

  private speakUtterance(synthesis: SpeechSynthesis, voice: SpeechSynthesisVoice): Promise<PlayOutcome> {
    return new Promise<PlayOutcome>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(this.text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.volume = 1;
      let settled = false;
      let watchdogsArmed = false;
      let endTimer: ReturnType<typeof setTimeout> | undefined;
      let keepAlive: ReturnType<typeof setInterval> | undefined;
      const finish = (outcome: PlayOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(startTimer);
        clearTimeout(endTimer);
        clearInterval(keepAlive);
        utterance.onstart = null;
        utterance.onend = null;
        utterance.onerror = null;
        liveUtterances.delete(utterance);
        this.stopPlayback = null;
        resolve(outcome);
      };
      const armWatchdogs = () => {
        if (watchdogsArmed) return;
        watchdogsArmed = true;
        clearTimeout(startTimer);
        // Some voices never fire "end": move on after a generous length-based time.
        endTimer = setTimeout(() => {
          finish("ended"); // first, so the cancel's error event isn't taken as a failure
          synthesis.cancel();
        }, Math.max(4000, this.text.length * 160 + 3000));
        if (!voice.localService) {
          keepAlive = setInterval(() => {
            if (synthesis.speaking && !synthesis.paused) {
              synthesis.pause();
              synthesis.resume();
            }
          }, NETWORK_VOICE_KEEPALIVE_MS);
        }
      };
      const startTimer = setTimeout(() => {
        // No "start" event: if it's audibly speaking anyway, carry on; otherwise it was dropped.
        if (synthesis.speaking) {
          armWatchdogs();
          return;
        }
        finish("failed");
        synthesis.cancel();
      }, SPEECH_START_TIMEOUT_MS);
      utterance.onstart = () => armWatchdogs();
      utterance.onend = () => finish("ended");
      utterance.onerror = () => finish(this.cancelled ? "interrupted" : "failed");
      this.stopPlayback = () => {
        finish("interrupted");
        synthesis.cancel();
      };
      liveUtterances.add(utterance);
      try {
        synthesis.speak(utterance);
      } catch {
        finish("failed");
      }
    });
  }

  private paceSilently(milliseconds: number): Promise<PlayOutcome> {
    if (milliseconds <= 0) return Promise.resolve("ended");
    return new Promise<PlayOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.stopPlayback = null;
        resolve("ended");
      }, milliseconds);
      this.stopPlayback = () => {
        clearTimeout(timer);
        resolve("interrupted");
      };
    });
  }

  private free(): void {
    this.audio = null;
    this.output.forget(this);
  }
}

// ── The output ──────────────────────────────────────────────────────────────

export function createSpeechOutput(options: SpeechOutputOptions): SpeechOutput {
  const live = new Set<SentenceSpeech>();

  const currentMode = (): SpeechMode => {
    if (!options.isVoiceOn()) return "silent";
    if (options.serverTtsReady()) return "server";
    if (!speechSynthesisOrNull()) return "silent";
    // Voices finished loading and there are none (some Linux and headless browsers).
    if (voicesSettled && voicesCache.length === 0) return "silent";
    return "browser";
  };

  const state: OutputState = {
    mode: currentMode,
    forget: (speech) => {
      live.delete(speech);
    },
  };

  // Start loading voices now so the first sentence doesn't wait for them.
  void loadBrowserVoices();

  return {
    prepare(text: string, language: LanguageCode): PreparedSpeech {
      const speech = new SentenceSpeech(text, language, state);
      live.add(speech);
      return speech;
    },
    stopAll(): void {
      for (const speech of [...live]) speech.cancel();
      live.clear();
      try {
        speechSynthesisOrNull()?.cancel();
      } catch {
        // nothing was speaking
      }
    },
    get mode(): SpeechMode {
      return currentMode();
    },
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
