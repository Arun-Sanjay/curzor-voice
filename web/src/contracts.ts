// Module contracts for the web app. Every module implements exactly these
// types and exports the factory/component named in its comment, so modules
// built in parallel fit together. Change a contract only with the owner of
// every module that uses it.
//
//   web/src/api/client.ts            fetchConfig, fetchPacks, fetchPack, transcribeAudio, synthesizeSpeech, streamTutor
//   web/src/voice/capture.ts         createVoiceCapture(options): VoiceCapture
//   web/src/voice/speech.ts          createSpeechOutput(options): SpeechOutput
//   web/src/voice/turnPlayer.ts      createTurnPlayer(speech): TurnPlayer
//   web/src/board/boardController.ts createBoardController(): BoardController
//   web/src/board/BoardView.tsx      <BoardView controller={…} />
//   web/src/practice/hisaab/controller.ts createHisaabController(): HisaabController
//   web/src/practice/hisaab/HisaabApp.tsx <HisaabApp controller={…} />
//   web/src/engine/stepEngine.ts     createStepEngine(options): StepEngine
//   web/src/overlay/PointerOverlay.tsx <PointerOverlay container={ref} targetId={…} label={…} tone={…} />
//   web/src/demo/intents.ts          detectIntent, matchFaq, gradeAnswerOffline
//   web/src/app/**                   the app shell and the session controller that drives a lesson

import type { HisaabState } from "../../shared/hisaab";
import type { LanguageCode } from "../../shared/languages";
import type { FaqEntry, PracticeMistake, PracticeStep, QuizQuestion, SkillPack } from "../../shared/pack";

// ── Voice in ────────────────────────────────────────────────────────────────

export type CaptureResult = {
  text: string;
  language: LanguageCode | null;
  /** server = /api/stt (Sarvam or ElevenLabs); browser = Web Speech API; none = nothing heard or no recognizer. */
  source: "server" | "browser" | "none";
  /** A short reason when nothing was transcribed ("mic_denied", "no_speech", "not_supported", "stt_failed"). */
  error?: string;
};

export interface VoiceCapture {
  /** Opens the mic and starts listening. Rejects with Error("mic_denied") if permission is refused. */
  start(): Promise<void>;
  /** Stops listening and returns the transcript. */
  stop(): Promise<CaptureResult>;
  /** Stops listening and throws the audio away. */
  cancel(): void;
  /** Input level 0…1 for the mic meter, about 20 times a second while listening. */
  onLevel(listener: (level: number) => void): () => void;
  /** Live words while listening (browser recognition only; server STT has none). */
  onPartial(listener: (text: string) => void): () => void;
  readonly isListening: boolean;
}

export type VoiceCaptureOptions = {
  getLanguage: () => LanguageCode;
  /** True when /api/stt has a provider (from ServerConfig.stt.ready). */
  serverSttReady: () => boolean;
};

// ── Voice out ───────────────────────────────────────────────────────────────

export interface PreparedSpeech {
  /** Plays the sentence; resolves when it ends. Never rejects. */
  play(): Promise<"ended" | "interrupted" | "failed">;
  /** Stops it (if playing) and frees it. */
  cancel(): void;
}

export interface SpeechOutput {
  /** Starts fetching audio for one sentence now, so it is ready when its turn comes. */
  prepare(text: string, language: LanguageCode): PreparedSpeech;
  /** Stops everything that is playing or waiting, at once. */
  stopAll(): void;
  /** Which voice is used: server TTS, the browser's voice, or none (captions only). */
  readonly mode: "server" | "browser" | "silent";
}

export type SpeechOutputOptions = {
  /** True when /api/tts has a provider (from ServerConfig.tts.ready). */
  serverTtsReady: () => boolean;
  /** False when the learner muted Curzor (captions only). */
  isVoiceOn: () => boolean;
};

// ── Turns: streamed text with markers → speech, captions and actions in step ─

export type TurnAction =
  | { kind: "point"; targetId: string; label: string | null }
  | { kind: "show"; view: "board" | "practice" }
  /** A [[canvas:…]] or [[draw:…]] marker, raw; hand it to BoardController.apply. */
  | { kind: "board"; raw: string }
  /** A [[lesson:passed|retry|struggle|…]] marker, raw (quiz grading by the tutor). */
  | { kind: "lesson"; raw: string }
  /** A [[guide:…]] or [[step:…]] marker, raw (a free-form step list from the tutor). */
  | { kind: "guide"; raw: string };

export type TurnHandlers = {
  /** Runs when the voice reaches the action's place in the text (at once for actions before the first sentence). */
  onAction(action: TurnAction): void;
  /** The marker-free text spoken so far in this turn (for captions); called as each sentence starts. */
  onCaption(spokenSoFar: string): void;
  onSpeakingChange?(speaking: boolean): void;
};

export type TurnResult = {
  interrupted: boolean;
  /** Everything pushed, with markers. */
  fullText: string;
  /** Marker-free text that was spoken (or shown, when silent). */
  spokenText: string;
};

export interface PlayingTurn {
  readonly id: string;
  /** Feed text as it streams in (markers may be split across deltas). */
  push(textDelta: string): void;
  /** No more text is coming. */
  end(): void;
  /** Resolves after every sentence is spoken and every action run, or on interrupt. Never rejects. */
  readonly finished: Promise<TurnResult>;
  /** Stops speaking at once; actions not yet reached are not run. */
  interrupt(): void;
  /** The raw text (with markers) that wasn't spoken because of an interrupt: replay it to carry on. */
  heldBack(): string;
}

export type TurnOptions = {
  language: LanguageCode;
  handlers: TurnHandlers;
  /** False: captions and actions only, each sentence held for reading (about 65 ms a character, at least 900 ms); automated checks set window.__curzorFastCaptions = true for the old ~14 characters per 100 ms. */
  speak: boolean;
};

export interface TurnPlayer {
  /** Starts a turn, interrupting the one playing. */
  start(options: TurnOptions): PlayingTurn;
  /** Plays finished text in one go (prepared lines). */
  play(text: string, options: TurnOptions): Promise<TurnResult>;
  interruptCurrent(): void;
  readonly current: PlayingTurn | null;
}

// ── Board ──────────────────────────────────────────────────────────────────

export type BoardSummary = { open: boolean; title: string | null; nodeNames: string[] };

export interface BoardController {
  /** Applies one raw [[canvas:…]] or [[draw:…]] marker. False if it didn't parse or couldn't apply. */
  apply(rawMarker: string): boolean;
  /** Removes everything (a fresh board). */
  clear(): void;
  summary(): BoardSummary;
  /** Called after every change (BoardView re-renders the scene). */
  subscribe(listener: () => void): () => void;
  /** Excalidraw element skeletons for the current scene (from canvasLayout's layoutCanvas). */
  skeletons(): Record<string, unknown>[];
  /** Increments on every change. */
  readonly revision: number;
}

// ── Practice app ───────────────────────────────────────────────────────────

export type PracticeEvent =
  | { kind: "click"; targetId: string; label: string }
  | { kind: "change"; targetId: string; value: string };

export interface HisaabController {
  getState(): HisaabState;
  /** Called after every state change, with the event that caused it (null for resets). */
  subscribe(listener: (state: HisaabState, event: PracticeEvent | null) => void): () => void;
  reset(): void;
  /** The pointable elements rendered right now (id + on-screen label). */
  visibleTargets(): { id: string; label: string }[];
}

// ── Step engine ────────────────────────────────────────────────────────────

export type StepStatus = "todo" | "current" | "done";

export type StepEngineEvent =
  | { kind: "step-started"; step: PracticeStep; index: number }
  | { kind: "step-done"; step: PracticeStep; index: number; withoutHelp: boolean }
  | {
      kind: "mistake";
      step: PracticeStep;
      /** The pack's matching mistake, or null for a generic wrong click. */
      mistake: PracticeMistake | null;
      clickedId: string | null;
      clickedLabel: string | null;
      /** Ready-to-speak correction in the learner's language (may contain [[point:…]]). */
      say: string;
    }
  | { kind: "pointer-changed"; targetId: string | null; tone: "guide" | "mistake" }
  | { kind: "all-done" };

export type StepStats = {
  stepsTotal: number;
  stepsDone: number;
  stepsWithoutHelp: number;
  mistakesCaught: number;
  hintsUsed: number;
  startedAt: number;
  finishedAt: number | null;
};

export interface StepEngine {
  /** Starts at step 1 (emits step-started and pointer-changed). */
  start(): void;
  stop(): void;
  readonly currentIndex: number;
  currentStep(): PracticeStep | null;
  statuses(): StepStatus[];
  /** Where the pointer should be now: the step's target, or a mistake's recoverTarget until the learner recovers. */
  pointerTarget(): { targetId: string | null; tone: "guide" | "mistake" };
  /** The learner asked for help: counts it and returns the hint to say (localized). */
  hint(): string;
  subscribe(listener: (event: StepEngineEvent) => void): () => void;
  stats(): StepStats;
}

export type StepEngineOptions = {
  pack: SkillPack;
  practice: HisaabController;
  getLanguage: () => LanguageCode;
};

// ── Keyless helpers ────────────────────────────────────────────────────────

export type Intent = "next" | "repeat" | "help" | "back" | "stop" | "yes" | "no" | "carry-on" | "question";

export type OfflineGrade = "correct" | "wrong";

export type { FaqEntry, QuizQuestion };
