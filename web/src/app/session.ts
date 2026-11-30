// The session controller: one plain object that drives a whole lesson.
//
//   Home ─ startPack ─▶ intro ─▶ concept (board, drawn in step with the voice)
//        ─ "next" ─▶ practice (Hisaab, steps checked from the app's state)
//        ─▶ quiz (spoken answers, graded) ─▶ done (skill card)
//
// A board-only pack (app "none", no practice; packPractice() is null) skips
// practice: "next" after the concept goes to the quiz, the view stays on the
// board (the tutor's point and show:practice markers are ignored), and no
// step engine is created, so its steps list is empty and the skill card
// counts 0 steps.
//
// It owns the voice (capture, speech, turn player), the board, the practice
// app and, per lesson, a step engine. React reads it through subscribe /
// getSnapshot (useSyncExternalStore); the mic level has its own tiny store so
// the orb can animate at 20 Hz without re-rendering the app.
//
// Every line Curzor says goes through speak(): a "lesson" line remembers what
// should happen after it (its continuation). When the learner presses talk in
// the middle of one, the unspoken rest and the continuation are held back, so
// "carry on" picks up exactly where the voice stopped.

import { hisaabTargetLabel } from "../../../shared/hisaab";
import { isLanguageCode, languageInfo, pickLocalized, type LanguageCode, type Localized } from "../../../shared/languages";
import { parseGuideMarker } from "../../../shared/markers/guideMarkers";
import { packPractice, type PackSummary, type PracticeStep, type QuizQuestion, type SkillPack } from "../../../shared/pack";
import type { ServerConfig, TutorHistoryEntry, TutorMode, TutorRequest } from "../../../shared/protocol";
import { createBoardController } from "../board/boardController";
import type {
  BoardController,
  CaptureResult,
  HisaabController,
  Intent,
  SpeechOutput,
  StepEngine,
  StepEngineEvent,
  StepStatus,
  TurnAction,
  TurnOptions,
  TurnPlayer,
  TurnResult,
  VoiceCapture,
} from "../contracts";
import { createStepEngine } from "../engine/stepEngine";
import { createHisaabController } from "../practice/hisaab/controller";
import { createVoiceCapture } from "../voice/capture";
import { createSpeechOutput, unlockAudio } from "../voice/speech";
import { createTurnPlayer } from "../voice/turnPlayer";
import { faqAnswer, gradeOffline, intentOf, packForRequest, quizCommandOf, tutorEvents, type SessionDataSource } from "./modules";
import { line, t } from "./strings";

// ── Snapshot ────────────────────────────────────────────────────────────────

export type Screen = "home" | "learn";
export type Phase = "intro" | "concept" | "practice" | "quiz" | "done" | "ask";
export type WorkspaceView = "board" | "practice";
export type TalkState = "idle" | "listening" | "transcribing" | "thinking" | "speaking";
export type PointerTone = "guide" | "mistake";
export type PointerState = { targetId: string | null; label: string | null; tone: PointerTone };
export type StepItem = { id: string; title: Localized; status: StepStatus };
export type QuizProgress = {
  index: number;
  total: number;
  /** Wrong answers to the current question so far. */
  attempts: number;
  correct: number;
  /** The question has been asked and Curzor is waiting for the answer. */
  awaiting: boolean;
  /** How the last answer went (for the quiz card). */
  lastResult: "correct" | "wrong" | null;
};
export type LessonStats = {
  stepsTotal: number;
  stepsDone: number;
  stepsWithoutHelp: number;
  mistakesCaught: number;
  hintsUsed: number;
  quizCorrect: number;
  quizTotal: number;
  durationMs: number;
  /** Concepts to revise (quiz questions answered wrong twice, or the tutor's struggle notes). */
  struggles: string[];
};
export type Toast = { id: number; text: string; tone: "error" | "info" };
export type GuideList = { title: string; steps: { id: string; text: string; target: string | null }[] };

export type SessionSnapshot = {
  screen: Screen;
  phase: Phase;
  view: WorkspaceView;
  language: LanguageCode;
  voiceOn: boolean;
  config: ServerConfig;
  configLoaded: boolean;
  packs: PackSummary[];
  packsStatus: "loading" | "ready" | "error";
  pack: SkillPack | null;
  /** The pack being fetched after Start (for the button's spinner). */
  openingPackId: string | null;
  talk: TalkState;
  /** Live words while listening (browser recognition only). */
  partial: string;
  /** What the learner said or typed last. */
  lastHeard: string | null;
  /** The sentence Curzor is saying now (or said last). */
  caption: string;
  steps: StepItem[];
  currentStepIndex: number;
  pointer: PointerState;
  quiz: QuizProgress | null;
  stats: LessonStats | null;
  skillCardOpen: boolean;
  toast: Toast | null;
  /** Something was held back by an interrupt: the Carry on chip is shown. */
  canCarryOn: boolean;
  /** The concept is over; Curzor waits for "next" before practice (or the quiz, in a board-only pack). */
  waitingForNext: boolean;
  speechMode: "server" | "browser" | "silent";
  browserSttAvailable: boolean;
  /** A free-form step list the tutor wrote in Ask mode ([[guide:…]] / [[step:…]]). */
  guide: GuideList | null;
};

const NO_POINTER: PointerState = { targetId: null, label: null, tone: "guide" };

/** What /api/config says when the server can't be reached: nothing is ready. */
export const OFFLINE_CONFIG: ServerConfig = {
  llm: { ready: false, provider: null, model: null, message: "Server not reachable" },
  stt: { ready: false, provider: null, message: "Server not reachable" },
  tts: { ready: false, provider: null, message: "Server not reachable" },
  version: "offline",
};

// ── Internal types ──────────────────────────────────────────────────────────

type Continuation = () => void;
/** lesson: a prepared line (held back on interrupt); reply: an answer; correction: a mistake or hint; system: small talk. */
type LineKind = "lesson" | "reply" | "correction" | "system";
/** language: what the text is written in, so it is always spoken with that language's voice. */
/** live: streamed from the tutor (not a prepared pack line). */
type ActiveLine = { id: number; kind: LineKind; then: Continuation | null; language: LanguageCode; live?: boolean };
type HeldBack = { text: string; then: Continuation | null; language: LanguageCode };
type Deferred = { text: string; then: Continuation | null; language: LanguageCode };
type LessonVerdict = { action: "passed" | "retry" | "struggle" | "resume" | "skip"; concept: string | null };
type StreamOutcome = { status: "ok" | "interrupted" | "aborted" | "failed"; verdicts: LessonVerdict[] };

const HISTORY_LIMIT = 16;
const TUTOR_POINTER_MS = 4000;
/** Engine events from one state change arrive together: speak once, for the latest step. */
const STEP_SPEECH_DEBOUNCE_MS = 140;
const LANGUAGE_STORAGE_KEY = "curzor.language";
const VOICE_STORAGE_KEY = "curzor.voiceOn";

// ── Helpers ─────────────────────────────────────────────────────────────────

function readStoredLanguage(): LanguageCode {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("lang");
    if (isLanguageCode(fromUrl)) return fromUrl;
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguageCode(stored)) return stored;
    const browserBase = (navigator.language || "en").toLowerCase().split("-")[0];
    if (isLanguageCode(browserBase)) return browserBase;
  } catch {
    // Storage can be blocked (private mode); English is fine.
  }
  return "en";
}

function readStoredVoiceOn(): boolean {
  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not fatal: the choice just isn't remembered.
  }
}

function hasBrowserRecognition(): boolean {
  if (typeof window === "undefined") return false;
  return "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
}

function parseLessonVerdict(raw: string): LessonVerdict | null {
  const match = /^\[\[\s*lesson\s*:\s*([a-z]+)\s*(?:\|\s*([^|\]]*))?/i.exec(raw);
  if (!match) return null;
  const action = match[1].toLowerCase();
  if (action !== "passed" && action !== "retry" && action !== "struggle" && action !== "resume" && action !== "skip") return null;
  const concept = match[2]?.trim() || null;
  return { action, concept };
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "unknown";
}

// ── The controller ──────────────────────────────────────────────────────────

export class SessionController {
  readonly board: BoardController;
  readonly hisaab: HisaabController;

  private readonly source: SessionDataSource;
  private readonly speech: SpeechOutput;
  private readonly turnPlayer: TurnPlayer;
  private readonly capture: VoiceCapture;

  private state: SessionSnapshot;
  private readonly listeners = new Set<() => void>();
  private level = 0;
  private readonly levelListeners = new Set<() => void>();

  private engine: StepEngine | null = null;
  private engineUnsubscribe: (() => void) | null = null;
  /** Bumped whenever the lesson is replaced (Home, a new pack): stale continuations stop. */
  private epoch = 0;
  private lineSeq = 0;
  private activeLine: ActiveLine | null = null;
  private held: HeldBack | null = null;
  /** Engine speech that waits while the learner talks or a reply plays. */
  private deferred: Deferred | null = null;
  /** The last prepared line started, for "repeat". */
  private lastLesson: { text: string; then: Continuation | null; language: LanguageCode } | null = null;
  private streamAbort: AbortController | null = null;
  private verdictSink: LessonVerdict[] | null = null;
  private history: TutorHistoryEntry[] = [];
  private recentMistakes: string[] = [];
  private struggles: string[] = [];
  private lessonStartedAt = 0;

  private pendingPraise: Localized | null = null;
  private pendingStep: PracticeStep | null = null;
  private pendingAllDone = false;
  /** engine.start() is running: its first step is spoken with the practice intro instead. */
  private muteEngineSpeech = false;

  private tutorPointerTimer: ReturnType<typeof setTimeout> | null = null;
  private stepSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  private speakingIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private talkGeneration = 0;
  private captureStarting: Promise<boolean> | null = null;
  private initialized = false;

  constructor(source: SessionDataSource) {
    this.source = source;
    this.state = {
      screen: "home",
      phase: "intro",
      view: "board",
      language: readStoredLanguage(),
      voiceOn: readStoredVoiceOn(),
      config: OFFLINE_CONFIG,
      configLoaded: false,
      packs: [],
      packsStatus: "loading",
      pack: null,
      openingPackId: null,
      talk: "idle",
      partial: "",
      lastHeard: null,
      caption: "",
      steps: [],
      currentStepIndex: -1,
      pointer: NO_POINTER,
      quiz: null,
      stats: null,
      skillCardOpen: false,
      toast: null,
      canCarryOn: false,
      waitingForNext: false,
      speechMode: "browser",
      browserSttAvailable: hasBrowserRecognition(),
      guide: null,
    };

    this.speech = createSpeechOutput({
      serverTtsReady: () => this.state.config.tts.ready,
      isVoiceOn: () => this.state.voiceOn,
    });
    this.turnPlayer = createTurnPlayer(this.speech);
    this.capture = createVoiceCapture({
      getLanguage: () => this.state.language,
      serverSttReady: () => this.state.config.stt.ready,
    });
    this.capture.onLevel((level) => this.setLevel(level));
    this.capture.onPartial((text) => {
      if (this.state.talk === "listening") this.set({ partial: text });
    });
    this.board = createBoardController();
    this.hisaab = createHisaabController();
    // The learner did something in Hisaab: the step engine's arrow (which follows what they do)
    // takes over at once from a pointer the live tutor is still showing.
    this.hisaab.subscribe((_state, event) => {
      if (event && this.tutorPointerTimer && this.state.phase === "practice") {
        this.clearTutorPointer();
        this.restoreEnginePointer();
      }
    });
    this.state = { ...this.state, speechMode: this.readSpeechMode() };
  }

  // ── Store (useSyncExternalStore) ──────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SessionSnapshot => this.state;

  subscribeLevel = (listener: () => void): (() => void) => {
    this.levelListeners.add(listener);
    return () => this.levelListeners.delete(listener);
  };

  getLevel = (): number => this.level;

  private set(patch: Partial<SessionSnapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private setLevel(level: number): void {
    const next = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    if (Math.abs(next - this.level) < 0.004) return;
    this.level = next;
    for (const listener of this.levelListeners) listener();
  }

  // ── Start-up ──────────────────────────────────────────────────────────────

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    await Promise.all([this.loadConfig(), this.loadPacks()]);
  }

  private async loadConfig(): Promise<void> {
    try {
      const config = await this.source.fetchConfig();
      this.set({ config, configLoaded: true });
    } catch (error) {
      console.warn("[session] config failed", error);
      this.set({ config: OFFLINE_CONFIG, configLoaded: true });
    }
    this.set({ speechMode: this.readSpeechMode() });
  }

  /** Home's "Try again": the server may have come up since (config and packs both). */
  async reconnect(): Promise<void> {
    await Promise.all([this.loadConfig(), this.loadPacks()]);
  }

  async loadPacks(): Promise<void> {
    this.set({ packsStatus: "loading" });
    try {
      const packs = await this.source.fetchPacks();
      this.set({ packs, packsStatus: packs.length > 0 ? "ready" : "error" });
    } catch (error) {
      console.warn("[session] packs failed", error);
      this.set({ packs: [], packsStatus: "error" });
    }
  }

  /** Browsers only allow audio after a gesture: the app calls this on the first pointerdown / keydown. */
  unlock(): void {
    try {
      unlockAudio();
    } catch (error) {
      console.warn("[session] unlockAudio failed", error);
    }
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  setLanguage(language: LanguageCode): void {
    if (language === this.state.language) return;
    store(LANGUAGE_STORAGE_KEY, language);
    this.set({ language });
  }

  toggleVoice(): void {
    const voiceOn = !this.state.voiceOn;
    store(VOICE_STORAGE_KEY, voiceOn ? "1" : "0");
    // A prepared line switches at once: stop it and carry on in the new mode.
    const wasLesson = this.activeLine?.kind === "lesson";
    if (wasLesson) this.holdBackCurrent();
    this.set({ voiceOn, speechMode: this.readSpeechMode() });
    if (wasLesson && this.held) this.carryOn();
  }

  /** The learner switched Board | Hisaab. A board-only lesson has no Hisaab to switch to. */
  setView(view: WorkspaceView): void {
    if (view === "practice" && this.isBoardOnlyLesson()) return;
    if (view !== this.state.view) this.set({ view });
  }

  dismissToast(): void {
    if (this.state.toast) this.set({ toast: null });
  }

  closeSkillCard(): void {
    this.set({ skillCardOpen: false });
  }

  openSkillCard(): void {
    if (this.state.stats) this.set({ skillCardOpen: true });
  }

  // ── Navigation ────────────────────────────────────────────────────────────

  goHome(): void {
    this.resetLesson();
    this.board.clear();
    this.set({
      screen: "home",
      phase: "intro",
      view: "board",
      pack: null,
      steps: [],
      currentStepIndex: -1,
      pointer: NO_POINTER,
      quiz: null,
      stats: null,
      skillCardOpen: false,
      canCarryOn: false,
      waitingForNext: false,
      caption: "",
      guide: null,
      talk: this.isListening() ? this.state.talk : "idle",
    });
  }

  async startPack(packId: string): Promise<void> {
    if (this.state.openingPackId) return;
    this.set({ openingPackId: packId });
    let pack: SkillPack;
    try {
      pack = await this.source.fetchPack(packId);
    } catch (error) {
      console.warn("[session] pack failed", error);
      this.set({ openingPackId: null });
      this.showToast(t("packFailed", this.state.language));
      return;
    }
    try {
      this.resetLesson();
      this.board.clear();
      this.hisaab.reset();
      this.history = [];
      this.lessonStartedAt = Date.now();
      this.set({
        openingPackId: null,
        screen: "learn",
        pack,
        phase: "intro",
        view: "board",
        steps: this.stepItems(null, pack),
        currentStepIndex: -1,
        pointer: NO_POINTER,
        quiz: null,
        stats: null,
        skillCardOpen: false,
        canCarryOn: false,
        waitingForNext: false,
        caption: "",
        guide: null,
      });
      const epoch = this.epoch;
      void this.speak(this.pick(pack.intro), "lesson", () => {
        if (epoch === this.epoch) this.runConcept();
      });
    } catch (error) {
      this.set({ openingPackId: null });
      this.reportError(error);
    }
  }

  /** Home's "Ask anything on the board": a free session with the live tutor. */
  openAsk(initialText?: string): void {
    if (!this.state.config.llm.ready) {
      this.showToast(t("needsAiKey", this.state.language), "info");
      return;
    }
    this.resetLesson();
    this.board.clear();
    this.history = [];
    this.lessonStartedAt = Date.now();
    this.set({
      screen: "learn",
      phase: "ask",
      view: "board",
      pack: null,
      steps: [],
      currentStepIndex: -1,
      pointer: NO_POINTER,
      quiz: null,
      stats: null,
      skillCardOpen: false,
      canCarryOn: false,
      waitingForNext: false,
      caption: "",
      guide: null,
    });
    if (initialText) void this.answerQuestion(initialText);
    else void this.speak(line("askIntro", this.state.language), "system");
  }

  /** Skill card's "Practice again": the practice and quiz once more, without the concept (a board-only pack: the quiz once more). */
  practiceAgain(): void {
    const pack = this.state.pack;
    if (!pack) return;
    this.resetLesson();
    this.lessonStartedAt = Date.now();
    this.set({ skillCardOpen: false, stats: null, quiz: null, canCarryOn: false });
    if (packPractice(pack)) this.startPractice();
    else this.startQuiz();
  }

  // ── Talking ───────────────────────────────────────────────────────────────

  /** Push to talk pressed: Curzor stops at once and listens. */
  async talkStart(): Promise<void> {
    this.unlock();
    if (this.isListening()) return;
    const generation = ++this.talkGeneration;
    this.holdBackCurrent();
    this.cancelReply();
    this.set({ talk: "listening", partial: "", canCarryOn: false });
    // Promise.resolve().then: a synchronous throw from start() becomes a rejection too.
    const starting = Promise.resolve()
      .then(() => this.capture.start())
      .then(
      () => true,
      (error: unknown) => {
        if (generation !== this.talkGeneration) return false;
        const reason = errorMessage(error);
        this.setLevel(0);
        this.set({ talk: "idle", partial: "" });
        this.showToast(this.captureErrorText(reason));
        this.afterNothingHeard();
        return false;
      },
    );
    this.captureStarting = starting;
    await starting;
  }

  /** Push to talk released: transcribe and act on what was said. */
  async talkEnd(): Promise<void> {
    if (this.state.talk !== "listening") return;
    const generation = this.talkGeneration;
    const partial = this.state.partial;
    this.set({ talk: "transcribing" });
    const started = (await this.captureStarting) ?? true;
    if (!started || generation !== this.talkGeneration) return;
    let result: CaptureResult;
    try {
      result = await this.capture.stop();
    } catch (error) {
      console.warn("[session] capture.stop failed", error);
      result = { text: "", language: null, source: "none", error: "stt_failed" };
    }
    this.setLevel(0);
    if (generation !== this.talkGeneration) return;
    // Browser recognition sometimes drops its final words; the live partial is a good fallback.
    const text = (result.text ?? "").trim() || partial.trim();
    this.set({ partial: "", talk: "idle" });
    if (!text) {
      const reason = result.error ?? "no_speech";
      // A cancelled capture was the learner's own doing: nothing to say.
      if (reason !== "cancelled" && reason !== "not_listening") this.showToast(this.captureErrorText(reason), reason === "too_short" ? "info" : "error");
      this.afterNothingHeard();
      return;
    }
    await this.handleUtterance(text, result.language);
  }

  /** Listening was abandoned (Escape while holding, the pointer left the page). */
  talkCancel(): void {
    if (!this.isListening()) return;
    this.talkGeneration += 1;
    try {
      this.capture.cancel();
    } catch (error) {
      console.warn("[session] capture.cancel failed", error);
    }
    this.setLevel(0);
    this.set({ talk: "idle", partial: "" });
    this.afterNothingHeard();
  }

  /** Typed input: exactly like speech. */
  submitText(rawText: string): void {
    const text = rawText.trim();
    if (!text) return;
    this.unlock();
    if (this.isListening()) this.talkCancel();
    this.holdBackCurrent();
    this.cancelReply();
    this.set({ canCarryOn: false });
    void this.handleUtterance(text, null);
  }

  /** Escape: stop talking (what wasn't said can be carried on). */
  stopSpeaking(): void {
    if (this.isListening()) {
      this.talkCancel();
      return;
    }
    this.holdBackCurrent();
    this.cancelReply();
    this.set({ canCarryOn: this.hasHeld(), talk: "idle" });
  }

  // ── Quick chips (also reached by voice intents) ───────────────────────────

  next(): void {
    this.guard(() => {
      const { phase, waitingForNext } = this.state;
      // "next" carries on with what an interrupt cut off, except while the concept's outro
      // asks for "next" (it may still be playing): then it goes to practice (or the quiz).
      if (this.hasHeld() && phase !== "quiz" && !(phase === "concept" && waitingForNext)) {
        this.carryOn();
        return;
      }
      this.cancelReply();
      switch (phase) {
        case "intro":
          this.runConcept();
          return;
        case "concept":
          this.afterConcept();
          return;
        case "practice": {
          if (this.engine && this.engine.currentStep() === null) {
            this.startQuiz();
            return;
          }
          const step = this.engine?.currentStep();
          if (step) void this.speak(`${line("finishStepFirst", this.state.language)}\n${this.pick(step.say)}`, "correction");
          return;
        }
        case "quiz":
          this.nextQuestion();
          return;
        case "done":
          this.openSkillCard();
          return;
        case "ask":
          if (waitingForNext) this.set({ waitingForNext: false });
          return;
      }
    });
  }

  repeat(): void {
    this.guard(() => {
      this.cancelReply();
      const { phase, pack, quiz } = this.state;
      if (phase === "practice") {
        const step = this.engine?.currentStep();
        if (step) {
          this.held = null;
          void this.speak(this.pick(step.say), "lesson");
          return;
        }
      }
      if (phase === "quiz" && pack && quiz) {
        const question = pack.quiz.questions[quiz.index];
        if (question) {
          this.held = null;
          this.set({ quiz: { ...quiz, awaiting: false } });
          void this.speak(this.pick(question.ask), "lesson", () => this.awaitAnswer());
          return;
        }
      }
      if (this.lastLesson) {
        const { text, then, language } = this.lastLesson;
        this.held = null;
        this.set({ canCarryOn: false });
        if (language !== this.state.language) {
          this.sayPartAgain(then);
          return;
        }
        // Replaying a concept redraws its board from the start, in step again.
        if (/\[\[canvas:\s*new\b/i.test(text)) this.board.clear();
        void this.speak(text, "lesson", then, language);
      }
    });
  }

  help(): void {
    this.guard(() => {
      this.cancelReply();
      const { phase, pack, quiz } = this.state;
      if (phase === "practice" && this.engine?.currentStep()) {
        this.held = null;
        void this.speak(this.engine.hint(), "correction");
        return;
      }
      if (phase === "quiz" && pack && quiz) {
        const question = pack.quiz.questions[quiz.index];
        if (question) {
          this.held = null;
          void this.speak(`${this.pick(question.hint)}\n${this.pick(question.ask)}`, "correction", () => this.awaitAnswer());
          return;
        }
      }
      this.repeat();
    });
  }

  /** Replays what an interrupt held back, then goes on with the lesson. */
  carryOn(): void {
    this.guard(() => {
      const held = this.held;
      this.held = null;
      this.set({ canCarryOn: false });
      if (!held) {
        if (this.deferred) this.flushDeferred();
        return;
      }
      this.cancelReply();
      // The learner switched language since it was cut off: never the old text in the new voice.
      if (held.language !== this.state.language) {
        this.sayPartAgain(held.then);
        return;
      }
      if (held.text.trim()) void this.speak(held.text, "lesson", held.then, held.language);
      else held.then?.();
    });
  }

  /**
   * After a language switch: the part of the lesson that was cut off (or is
   * being repeated), said again from the pack in the new language.
   */
  private sayPartAgain(then: Continuation | null): void {
    const { phase, pack, quiz, waitingForNext, language } = this.state;
    if (pack) {
      switch (phase) {
        case "intro":
          void this.speak(this.pick(pack.intro), "lesson", then);
          return;
        case "concept":
          // The board is drawn in step with the narration, so it starts again (runConcept clears it).
          if (waitingForNext) void this.speak(this.pick(pack.concept.outro), "lesson");
          else this.runConcept();
          return;
        case "practice": {
          const step = this.engine?.currentStep();
          if (step) void this.speak(this.pick(step.say), "lesson");
          else void this.speak(this.pick(packPractice(pack)?.outro) || line("allStepsDone", language), "lesson", then);
          return;
        }
        case "quiz": {
          const question = quiz ? pack.quiz.questions[quiz.index] : undefined;
          if (quiz && question) {
            this.set({ quiz: { ...quiz, awaiting: false } });
            void this.speak(this.pick(question.ask), "lesson", () => this.awaitAnswer());
            return;
          }
          break;
        }
        case "done":
          void this.speak(this.pick(pack.quiz.outro), "lesson");
          return;
      }
    }
    then?.();
  }

  // ── What the learner said ─────────────────────────────────────────────────

  private async handleUtterance(text: string, detected: LanguageCode | null): Promise<void> {
    try {
      this.set({ lastHeard: text });
      this.maybeSwitchLanguage(detected);
      if (this.state.screen === "home") {
        await this.handleHomeRequest(text);
        return;
      }
      if (this.state.phase === "quiz" && this.state.quiz) {
        // In the quiz, speech is the answer unless it is clearly a command. The question's accepted
        // keywords come first: "ಒಂದು ನಿಮಿಷ ಸಾಕು" or "बस एक मिनट" is an answer, though ಸಾಕು and बस
        // also mean stop; "ಸಾಕು" said on its own still stops.
        const command = this.safeQuizCommand(text);
        if (command && wordCount(text) <= 4) this.runIntent(command, text);
        else await this.gradeAnswer(text);
        return;
      }
      this.runIntent(this.safeIntent(text), text);
    } catch (error) {
      this.reportError(error);
    }
  }

  private runIntent(intent: Intent, text: string): void {
    switch (intent) {
      case "next":
        this.next();
        return;
      case "repeat":
      case "back":
        this.repeat();
        return;
      case "help":
        this.help();
        return;
      case "stop":
        // Pause: what was cut off stays available to carry on.
        this.set({ canCarryOn: this.hasHeld() });
        return;
      case "yes":
      case "carry-on":
        if (this.hasHeld()) this.carryOn();
        else this.next();
        return;
      case "no":
        if (this.hasHeld()) {
          this.set({ canCarryOn: true });
          return;
        }
        void this.answerQuestion(text);
        return;
      case "question":
        void this.answerQuestion(text);
        return;
    }
  }

  private async handleHomeRequest(text: string): Promise<void> {
    const language = this.state.language;
    const packId = this.safePackForRequest(text);
    if (packId) {
      await this.startPack(packId);
      return;
    }
    if (this.state.config.llm.ready) {
      this.openAsk(text);
      return;
    }
    // No key and no matching lesson: name the job areas that have ready lessons (not just the first lesson).
    const areas = [...new Set(this.state.packs.map((pack) => this.pick(pack.category)))];
    const reply = areas.length > 0 ? line("homeSuggest", language, { areas: areas.join(", "), start: t("start", language) }) : line("homeNoLessons", language);
    void this.speak(reply, "system");
  }

  /** A question in a lesson: the live tutor when it's ready, else the pack's prepared answers. */
  private async answerQuestion(text: string): Promise<void> {
    const language = this.state.language;
    if (this.state.config.llm.ready) {
      const outcome = await this.streamReply(text, this.tutorMode());
      if (outcome.status === "ok") {
        // The tutor offers to carry on in its own words; the chip is enough here.
        this.afterReply(false);
        return;
      }
      if (outcome.status !== "failed") return;
    }
    const prepared = this.safeFaq(text);
    const fallback = this.state.phase === "ask" || !this.state.pack ? line("askNoKey", language, { start: t("start", language) }) : line("noKeyAnswer", language);
    const reply = prepared ?? fallback;
    this.pushHistory("user", text);
    const result = await this.speak(reply, "reply");
    if (result && !result.interrupted) this.afterReply(prepared !== null);
  }

  /** After an answer: offer to carry on with what was cut off, or say the step that came up meanwhile. */
  private afterReply(offerAloud: boolean): void {
    if (this.state.phase === "practice" && this.deferred) {
      this.held = null;
      this.flushDeferred();
      return;
    }
    if (this.hasHeld()) {
      this.set({ canCarryOn: true });
      if (offerAloud) void this.speak(line("carryOnOffer", this.state.language), "system");
      return;
    }
    if (this.deferred) this.flushDeferred();
  }

  /** The learner let go without anything heard: keep the lesson resumable. */
  private afterNothingHeard(): void {
    if (this.deferred && this.state.phase === "practice") {
      this.held = null;
      this.flushDeferred();
      return;
    }
    if (this.hasHeld()) this.set({ canCarryOn: true });
  }

  // ── The lesson flow ───────────────────────────────────────────────────────

  private runConcept(): void {
    const pack = this.state.pack;
    if (!pack) return;
    this.held = null;
    this.board.clear();
    this.set({ phase: "concept", view: "board", waitingForNext: false, canCarryOn: false });
    const epoch = this.epoch;
    void this.speak(this.pick(pack.concept.narration), "lesson", () => {
      if (epoch !== this.epoch) return;
      // The outro asks for "next": from its first word, "next" goes to practice (or the quiz),
      // even when the learner cuts the outro (or its trailing silence) off to say it.
      this.set({ waitingForNext: true });
      void this.speak(this.pick(pack.concept.outro), "lesson");
    });
  }

  /** After the concept: practice in the app, or straight to the quiz in a board-only pack. */
  private afterConcept(): void {
    const pack = this.state.pack;
    if (!pack) return;
    if (packPractice(pack)) this.startPractice();
    else this.startQuiz();
  }

  private startPractice(): void {
    const pack = this.state.pack;
    if (!pack) return;
    const practice = packPractice(pack);
    if (!practice) {
      // A board-only pack has no practice: never a step engine, never the Hisaab view.
      this.startQuiz();
      return;
    }
    this.stopEngine();
    this.clearStepSpeech();
    this.clearTutorPointer();
    this.held = null;
    this.deferred = null;
    this.recentMistakes = [];
    this.struggles = [];
    try {
      this.hisaab.reset();
    } catch (error) {
      console.warn("[session] hisaab.reset failed", error);
    }
    const engine = createStepEngine({ pack, practice: this.hisaab, getLanguage: () => this.state.language });
    this.engine = engine;
    this.engineUnsubscribe = engine.subscribe((event) => this.onEngineEvent(engine, event));
    this.set({
      phase: "practice",
      view: "practice",
      waitingForNext: false,
      canCarryOn: false,
      quiz: null,
      steps: this.stepItems(engine, pack),
      pointer: NO_POINTER,
    });
    // The first step is said together with the practice intro, as one line.
    this.muteEngineSpeech = true;
    try {
      engine.start();
    } catch (error) {
      console.error("[session] engine.start failed", error);
    } finally {
      this.muteEngineSpeech = false;
    }
    this.pendingPraise = null;
    this.pendingStep = null;
    this.applyEnginePointer(engine.pointerTarget().targetId, engine.pointerTarget().tone);
    const first = engine.currentStep();
    const text = [this.pick(practice.intro), first ? this.pick(first.say) : ""].filter(Boolean).join("\n");
    void this.speak(text, "lesson");
  }

  private onEngineEvent(engine: StepEngine, event: StepEngineEvent): void {
    if (engine !== this.engine) return;
    try {
      switch (event.kind) {
        case "step-started":
          this.pendingStep = event.step;
          this.set({ steps: this.stepItems(engine), currentStepIndex: event.index });
          if (!this.muteEngineSpeech) this.scheduleStepSpeech();
          return;
        case "step-done":
          // The app moved on: what was held back about the old step is stale.
          this.pendingPraise = event.step.praise ?? null;
          this.held = null;
          this.set({ steps: this.stepItems(engine), canCarryOn: false });
          if (!this.muteEngineSpeech) this.scheduleStepSpeech();
          return;
        case "mistake":
          this.recentMistakes = [...this.recentMistakes, event.mistake?.id ?? `clicked ${event.clickedLabel ?? event.clickedId ?? "something else"}`].slice(-5);
          this.set({ steps: this.stepItems(engine) });
          this.speakCorrection(event.say);
          return;
        case "pointer-changed":
          this.applyEnginePointer(event.targetId, event.tone);
          return;
        case "all-done":
          this.pendingAllDone = true;
          this.set({ steps: this.stepItems(engine), currentStepIndex: -1 });
          this.scheduleStepSpeech();
          return;
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  private scheduleStepSpeech(): void {
    if (this.stepSpeechTimer) clearTimeout(this.stepSpeechTimer);
    this.stepSpeechTimer = setTimeout(() => {
      this.stepSpeechTimer = null;
      this.flushStepSpeech();
    }, STEP_SPEECH_DEBOUNCE_MS);
  }

  private flushStepSpeech(): void {
    const pack = this.state.pack;
    if (!pack || this.state.phase !== "practice") {
      this.clearStepSpeech();
      return;
    }
    const parts: string[] = [];
    let then: Continuation | null = null;
    if (this.pendingPraise) parts.push(this.pick(this.pendingPraise));
    if (this.pendingAllDone) {
      parts.push(this.pick(packPractice(pack)?.outro) || line("allStepsDone", this.state.language));
      then = () => this.startQuiz();
    } else if (this.pendingStep) {
      parts.push(this.pick(this.pendingStep.say));
    }
    this.pendingPraise = null;
    this.pendingStep = null;
    this.pendingAllDone = false;
    const text = parts.filter((part) => part.trim()).join("\n");
    if (!text) {
      then?.();
      return;
    }
    if (this.learnerBusy()) {
      this.deferred = { text, then, language: this.state.language };
      return;
    }
    this.held = null;
    this.set({ view: "practice", canCarryOn: false });
    void this.speak(text, "lesson", then);
  }

  /** A wrong click: stop whatever is playing and correct it at once (unless the learner is talking). */
  private speakCorrection(say: string): void {
    this.pendingPraise = null;
    this.pendingStep = null;
    if (this.stepSpeechTimer) {
      clearTimeout(this.stepSpeechTimer);
      this.stepSpeechTimer = null;
    }
    if (this.isListening() || this.state.talk === "thinking") {
      // The engine wrote the correction in the language of the moment.
      this.deferred = { text: say, then: null, language: this.state.language };
      return;
    }
    this.held = null;
    this.deferred = null;
    this.cancelReply();
    this.set({ view: "practice", canCarryOn: false });
    void this.speak(say, "correction");
  }

  private startQuiz(): void {
    const pack = this.state.pack;
    if (!pack) return;
    this.engineUnsubscribe?.();
    this.engineUnsubscribe = null;
    try {
      this.engine?.stop();
    } catch (error) {
      console.warn("[session] engine.stop failed", error);
    }
    this.clearStepSpeech();
    this.clearTutorPointer();
    this.held = null;
    this.deferred = null;
    const questions = pack.quiz.questions;
    if (questions.length === 0) {
      this.finishLesson();
      return;
    }
    this.set({
      phase: "quiz",
      view: "board",
      pointer: NO_POINTER,
      canCarryOn: false,
      // A board-only pack comes here straight from the concept's "say next".
      waitingForNext: false,
      steps: this.stepItems(this.engine),
      quiz: { index: 0, total: questions.length, attempts: 0, correct: 0, awaiting: false, lastResult: null },
    });
    void this.speak(`${this.pick(pack.quiz.intro)}\n${this.pick(questions[0].ask)}`, "lesson", () => this.awaitAnswer());
  }

  private awaitAnswer(): void {
    const quiz = this.state.quiz;
    if (this.state.phase === "quiz" && quiz) this.set({ quiz: { ...quiz, awaiting: true } });
  }

  private askQuestion(index: number, lead?: string): void {
    const pack = this.state.pack;
    const quiz = this.state.quiz;
    if (!pack || !quiz) return;
    const question = pack.quiz.questions[index];
    if (!question) {
      this.finishLesson();
      return;
    }
    this.set({ quiz: { ...quiz, index, attempts: 0, awaiting: false } });
    void this.speak([lead ?? "", this.pick(question.ask)].filter((part) => part.trim()).join("\n"), "lesson", () => this.awaitAnswer());
  }

  /** transition ("Let's go to the next one") is said only when there is a next question. */
  private nextQuestion(lead?: string, transition?: string): void {
    const pack = this.state.pack;
    const quiz = this.state.quiz;
    if (!pack || !quiz) return;
    const index = quiz.index + 1;
    if (index >= pack.quiz.questions.length) {
      this.finishLesson(lead);
      return;
    }
    this.askQuestion(index, [lead ?? "", transition ?? ""].filter((part) => part.trim()).join("\n"));
  }

  private async gradeAnswer(answer: string): Promise<void> {
    const pack = this.state.pack;
    const quiz = this.state.quiz;
    if (!pack || !quiz) return;
    const question = pack.quiz.questions[quiz.index];
    if (!question) return;
    // An answer replaces whatever the question was still saying.
    this.held = null;
    this.set({ quiz: { ...quiz, awaiting: false }, canCarryOn: false });

    if (this.state.config.llm.ready) {
      const outcome = await this.streamReply(answer, "quiz", {
        questionId: question.id,
        ask: this.pick(question.ask),
        idealAnswer: this.pick(question.idealAnswer),
        hint: this.pick(question.hint),
        otherAngle: this.pick(question.otherAngle),
        attempts: quiz.attempts,
      });
      if (outcome.status === "aborted" || outcome.status === "interrupted") {
        this.awaitAnswer();
        return;
      }
      if (outcome.status === "ok") {
        const verdict = outcome.verdicts[outcome.verdicts.length - 1] ?? null;
        if (verdict) {
          this.applyTutorVerdict(verdict, question);
          return;
        }
        // The tutor answered without a verdict: grade by keywords, silently (it already spoke).
        const grade = this.safeGrade(question, answer);
        if (grade === "correct") this.markCorrect(question, false);
        else this.markWrong(question, false);
        return;
      }
      // failed: fall through to keyword grading, spoken.
    }

    const grade = this.safeGrade(question, answer);
    if (grade === "correct") this.markCorrect(question, true);
    else this.markWrong(question, true);
  }

  private applyTutorVerdict(verdict: LessonVerdict, question: QuizQuestion): void {
    switch (verdict.action) {
      case "passed":
        this.markCorrect(question, false);
        return;
      case "retry":
        this.markWrong(question, false);
        return;
      case "struggle": {
        // The tutor already gave the right answer: note the struggle and move on.
        this.struggles.push(verdict.concept ?? this.pick(question.ask));
        const quiz = this.state.quiz;
        if (quiz) this.set({ quiz: { ...quiz, attempts: quiz.attempts + 1, lastResult: "wrong", awaiting: false } });
        this.nextQuestion(undefined, line("moveOn", this.state.language));
        return;
      }
      case "skip":
        this.nextQuestion();
        return;
      case "resume":
        this.awaitAnswer();
        return;
    }
  }

  /** speakFeedback: the shell says the praise itself (keyless); the tutor already did otherwise. */
  private markCorrect(question: QuizQuestion, speakFeedback: boolean): void {
    const quiz = this.state.quiz;
    if (!quiz) return;
    this.set({ quiz: { ...quiz, correct: quiz.correct + 1, lastResult: "correct", awaiting: false } });
    if (speakFeedback) this.nextQuestion(this.pick(question.praise));
    else this.nextQuestion();
  }

  private markWrong(question: QuizQuestion, speakFeedback: boolean): void {
    const quiz = this.state.quiz;
    if (!quiz) return;
    const language = this.state.language;
    const attempts = quiz.attempts + 1;
    this.set({ quiz: { ...quiz, attempts, lastResult: "wrong", awaiting: false } });
    if (attempts >= 2) {
      // Wrong twice: say the answer, note the struggle, move on.
      this.struggles.push(this.pick(question.ask));
      const lead = [line("answerIs", language), this.pick(question.idealAnswer)].join("\n");
      this.nextQuestion(lead, line("moveOn", language));
      return;
    }
    if (!speakFeedback) {
      // The tutor gave the hint and asked again itself.
      this.awaitAnswer();
      return;
    }
    const retry = [line("notQuite", language), this.pick(question.hint), this.pick(question.otherAngle), line("tryAgainAnswer", language), this.pick(question.ask)];
    void this.speak(retry.filter((part) => part.trim()).join("\n"), "lesson", () => this.awaitAnswer());
  }

  private finishLesson(lead?: string): void {
    const pack = this.state.pack;
    if (!pack) return;
    this.clearStepSpeech();
    this.clearTutorPointer();
    const engineStats = this.safeStats();
    const quiz = this.state.quiz;
    const stats: LessonStats = {
      stepsTotal: engineStats?.stepsTotal ?? packPractice(pack)?.steps.length ?? 0,
      stepsDone: engineStats?.stepsDone ?? 0,
      stepsWithoutHelp: engineStats?.stepsWithoutHelp ?? 0,
      mistakesCaught: engineStats?.mistakesCaught ?? 0,
      hintsUsed: engineStats?.hintsUsed ?? 0,
      quizCorrect: quiz?.correct ?? 0,
      quizTotal: pack.quiz.questions.length,
      durationMs: Math.max(0, Date.now() - (this.lessonStartedAt || Date.now())),
      struggles: [...new Set(this.struggles)].slice(0, 3),
    };
    this.set({
      phase: "done",
      stats,
      skillCardOpen: true,
      pointer: NO_POINTER,
      canCarryOn: false,
      waitingForNext: false,
      quiz: quiz ? { ...quiz, awaiting: false } : null,
    });
    void this.speak([lead ?? "", this.pick(pack.quiz.outro)].filter((part) => part.trim()).join("\n"), "lesson");
  }

  // ── Speaking ──────────────────────────────────────────────────────────────

  /**
   * Says a line (with markers). Resolves when it ends or is cut off; `then`
   * runs only if it ended normally and the lesson is still the same one.
   * `language` is what the text is written in (a replay keeps its own).
   */
  private async speak(rawText: string, kind: LineKind, then: Continuation | null = null, language: LanguageCode = this.state.language): Promise<TurnResult | null> {
    const text = rawText.trim();
    if (!text) {
      then?.();
      return null;
    }
    const epoch = this.epoch;
    const activeLine: ActiveLine = { id: ++this.lineSeq, kind, then, language };
    this.activeLine = activeLine;
    if (kind === "lesson") this.lastLesson = { text, then, language };
    this.set({ speechMode: this.readSpeechMode() });
    let result: TurnResult;
    try {
      result = await this.turnPlayer.play(text, this.turnOptions(activeLine));
    } catch (error) {
      console.error("[session] turn failed", error);
      result = { interrupted: false, fullText: text, spokenText: "" };
    }
    if (this.activeLine === activeLine) {
      this.activeLine = null;
      this.settleTalkAfterSpeech();
    }
    if (epoch !== this.epoch || result.interrupted) return result;
    if (kind !== "system") this.pushHistory("assistant", result.spokenText || text);
    if (then) {
      try {
        then();
      } catch (error) {
        this.reportError(error);
      }
    }
    return result;
  }

  /** Streams the live tutor's reply into a turn, so it is spoken (and draws, points) as it arrives. */
  private async streamReply(userText: string, mode: TutorMode, quiz?: TutorRequest["quiz"]): Promise<StreamOutcome> {
    const epoch = this.epoch;
    this.cancelReply();
    const abort = new AbortController();
    this.streamAbort = abort;
    const verdicts: LessonVerdict[] = [];
    this.verdictSink = verdicts;
    const request = this.buildRequest(userText, mode, quiz);
    const activeLine: ActiveLine = { id: ++this.lineSeq, kind: "reply", then: null, language: request.language, live: true };
    this.activeLine = activeLine;
    this.set({ talk: "thinking" });

    let errorCode: string | null = null;
    let received = "";
    let result: TurnResult | null = null;
    try {
      const turn = this.turnPlayer.start(this.turnOptions(activeLine));
      try {
        const events = this.source.tutorEvents ? this.source.tutorEvents(request, abort.signal) : tutorEvents(request, abort.signal);
        for await (const event of events) {
          if (abort.signal.aborted) break;
          if (event.type === "delta") {
            received += event.text;
            turn.push(event.text);
          } else if (event.type === "error") {
            errorCode = event.code;
            break;
          } else {
            break;
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          console.warn("[session] tutor stream failed", error);
          errorCode = "llm_failed";
        }
      }
      if (abort.signal.aborted) {
        turn.interrupt();
      } else {
        turn.end();
      }
      result = await turn.finished;
    } catch (error) {
      console.error("[session] reply turn failed", error);
      errorCode = errorCode ?? "llm_failed";
    }

    if (this.streamAbort === abort) this.streamAbort = null;
    if (this.verdictSink === verdicts) this.verdictSink = null;
    if (this.activeLine === activeLine) {
      this.activeLine = null;
      this.settleTalkAfterSpeech();
    }
    // A reply that failed before saying anything never left "thinking".
    if (this.state.talk === "thinking") this.set({ talk: "idle" });
    if (epoch !== this.epoch || abort.signal.aborted) return { status: "aborted", verdicts };
    if (errorCode && !received.trim()) {
      if (errorCode === "llm_not_configured") {
        // The server has no model after all: switch to prepared answers for the rest of the session.
        this.set({ config: { ...this.state.config, llm: { ...this.state.config.llm, ready: false } } });
      } else {
        this.showToast(t("tutorFailed", this.state.language));
      }
      return { status: "failed", verdicts };
    }
    this.pushHistory("user", userText);
    this.pushHistory("assistant", result?.fullText || received);
    if (!result || result.interrupted) return { status: "interrupted", verdicts };
    return { status: "ok", verdicts };
  }

  private turnOptions(activeLine: ActiveLine): TurnOptions {
    let spokenBefore = "";
    const isLive = () => this.activeLine === activeLine;
    return {
      language: activeLine.language,
      speak: this.state.voiceOn && this.speech.mode !== "silent",
      handlers: {
        onAction: (action) => {
          if (isLive()) this.handleAction(action);
        },
        onCaption: (spokenSoFar) => {
          if (!isLive()) return;
          const sentence = spokenSoFar.slice(spokenBefore.length).trim() || spokenSoFar.trim();
          spokenBefore = spokenSoFar;
          const patch: Partial<SessionSnapshot> = { caption: sentence };
          if (this.state.talk === "thinking" || this.state.talk === "idle") patch.talk = "speaking";
          this.set(patch);
        },
        onSpeakingChange: (speaking) => {
          if (!isLive()) return;
          if (speaking) {
            if (this.speakingIdleTimer) {
              clearTimeout(this.speakingIdleTimer);
              this.speakingIdleTimer = null;
            }
            if (!this.isListening() && this.state.talk !== "speaking") this.set({ talk: "speaking" });
          } else {
            this.settleTalkAfterSpeech();
          }
        },
      },
    };
  }

  /** Back to idle shortly after speech stops (sentences have tiny gaps; the orb shouldn't flicker). */
  private settleTalkAfterSpeech(): void {
    if (this.speakingIdleTimer) clearTimeout(this.speakingIdleTimer);
    this.speakingIdleTimer = setTimeout(() => {
      this.speakingIdleTimer = null;
      if (this.state.talk === "speaking" && !this.activeLine) this.set({ talk: "idle" });
    }, 280);
  }

  private handleAction(action: TurnAction): void {
    try {
      switch (action.kind) {
        case "board":
          // In practice the learner is working in Hisaab: a prepared answer's drawing (the
          // IGST note) goes onto the board without taking Hisaab away. The live tutor's own
          // drawings still bring the board forward, since it chose to explain on it.
          if (this.state.view !== "board" && (this.state.phase !== "practice" || this.activeLine?.live === true)) this.set({ view: "board" });
          this.board.apply(action.raw);
          return;
        case "point":
          // A board-only lesson has no practice app to point into: the board stays.
          if (this.isBoardOnlyLesson()) return;
          // In practice the step engine owns the arrow. A prepared line points where the engine
          // already points (the step's element, or a mistake's way back), and a marker that runs
          // as the line ends must not move the arrow back after the learner has clicked.
          if (this.state.phase === "practice" && this.engine && this.activeLine?.kind !== "reply") {
            if (this.state.view !== "practice") this.set({ view: "practice" });
            return;
          }
          // A correction's pointer keeps the mistake colour while it is said.
          this.showTutorPointer(action.targetId, action.label, this.activeLine?.kind === "correction" ? "mistake" : "guide");
          return;
        case "show":
          if (action.view === "practice" && this.isBoardOnlyLesson()) return;
          this.set({ view: action.view });
          return;
        case "lesson": {
          const verdict = parseLessonVerdict(action.raw);
          if (verdict) this.verdictSink?.push(verdict);
          return;
        }
        case "guide":
          this.applyGuideMarker(action.raw);
          return;
      }
    } catch (error) {
      console.warn("[session] action failed", action, error);
    }
  }

  /** Interrupts what is playing. A prepared line's unspoken rest (and what follows it) is held back. */
  private holdBackCurrent(): void {
    const activeLine = this.activeLine;
    this.activeLine = null;
    const turn = this.turnPlayer.current;
    let rest = "";
    if (turn) {
      try {
        turn.interrupt();
        rest = turn.heldBack();
      } catch (error) {
        console.warn("[session] interrupt failed", error);
      }
    }
    try {
      this.turnPlayer.interruptCurrent();
    } catch {
      // Nothing playing.
    }
    if (activeLine?.kind === "lesson" && (rest.trim() || activeLine.then)) {
      this.held = { text: rest, then: activeLine.then, language: activeLine.language };
    }
    if (this.state.talk === "speaking") this.set({ talk: "idle" });
  }

  /** Stops a streaming tutor reply (its turn is interrupted by holdBackCurrent or the next line). */
  private cancelReply(): void {
    if (this.streamAbort) {
      this.streamAbort.abort();
      this.streamAbort = null;
    }
    if (this.activeLine?.kind === "reply") {
      this.activeLine = null;
      try {
        this.turnPlayer.interruptCurrent();
      } catch {
        // Nothing playing.
      }
    }
    if (this.state.talk === "thinking") this.set({ talk: "idle" });
  }

  private flushDeferred(): void {
    const deferred = this.deferred;
    this.deferred = null;
    if (!deferred) return;
    if (this.state.phase === "practice") this.set({ view: "practice" });
    void this.speak(deferred.text, "lesson", deferred.then, deferred.language);
  }

  // ── Pointer ───────────────────────────────────────────────────────────────

  private applyEnginePointer(targetId: string | null, tone: PointerTone): void {
    if (this.state.phase !== "practice") return;
    // The engine's arrow follows what the learner does, so it takes over at once from a
    // pointer the live tutor is still showing.
    this.clearTutorPointer();
    this.set({ pointer: { targetId, label: targetId ? hisaabTargetLabel(targetId) : null, tone } });
  }

  private showTutorPointer(targetId: string, label: string | null, tone: PointerTone): void {
    if (this.state.view !== "practice") this.set({ view: "practice" });
    this.clearTutorPointer();
    this.set({ pointer: { targetId, label: label || hisaabTargetLabel(targetId), tone } });
    this.tutorPointerTimer = setTimeout(() => {
      this.tutorPointerTimer = null;
      this.restoreEnginePointer();
    }, TUTOR_POINTER_MS);
  }

  private restoreEnginePointer(): void {
    const engine = this.engine;
    if (this.state.phase === "practice" && engine) {
      const { targetId, tone } = engine.pointerTarget();
      this.set({ pointer: { targetId, label: targetId ? hisaabTargetLabel(targetId) : null, tone } });
    } else {
      this.set({ pointer: NO_POINTER });
    }
  }

  private clearTutorPointer(): void {
    if (this.tutorPointerTimer) {
      clearTimeout(this.tutorPointerTimer);
      this.tutorPointerTimer = null;
    }
  }

  // ── Tutor context ─────────────────────────────────────────────────────────

  private tutorMode(): TutorMode {
    switch (this.state.phase) {
      case "practice":
        return "practice";
      case "quiz":
        return "quiz";
      default:
        return "teach";
    }
  }

  private buildRequest(userText: string, mode: TutorMode, quiz?: TutorRequest["quiz"]): TutorRequest {
    const { language, pack, phase, view, screen } = this.state;
    const engine = this.engine;
    const statuses = this.safeStatuses();
    const request: TutorRequest = {
      language,
      mode,
      userText,
      history: this.history.slice(-HISTORY_LIMIT),
      view: screen === "home" ? "home" : view,
    };
    if (pack) {
      request.pack = {
        id: pack.id,
        title: this.pick(pack.title),
        skill: pack.skill,
        // The server tells the tutor whether this is a Hisaab lesson from this.
        app: packPractice(pack) ? pack.app : "none",
        steps: (packPractice(pack)?.steps ?? []).map((step, index) => ({
          id: step.id,
          title: this.pick(step.title),
          target: step.target,
          status: statuses[index] ?? "todo",
        })),
        currentStepId: phase === "practice" ? (engine?.currentStep()?.id ?? null) : null,
      };
    }
    if (phase === "practice") {
      try {
        request.practiceState = this.hisaab.getState();
        request.practiceTargets = this.hisaab.visibleTargets();
      } catch (error) {
        console.warn("[session] practice context failed", error);
      }
      if (this.recentMistakes.length > 0) request.recentMistakes = this.recentMistakes.slice(-3);
    }
    try {
      request.board = this.board.summary();
    } catch {
      // The board is optional context.
    }
    if (quiz) request.quiz = quiz;
    return request;
  }

  private pushHistory(role: TutorHistoryEntry["role"], text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.history = [...this.history, { role, text: trimmed }].slice(-HISTORY_LIMIT);
  }

  private applyGuideMarker(raw: string): void {
    const marker = parseGuideMarker(raw);
    if (!marker) return;
    const guide: GuideList = this.state.guide ? { title: this.state.guide.title, steps: [...this.state.guide.steps] } : { title: "Steps", steps: [] };
    switch (marker.action) {
      case "new":
        this.set({ guide: { title: marker.title, steps: [] } });
        return;
      case "add": {
        const id = `s${guide.steps.length + 1}`;
        const step = { id, text: marker.text, target: marker.target };
        const afterIndex = marker.afterStepId ? guide.steps.findIndex((existing) => existing.id === marker.afterStepId) : -1;
        if (afterIndex >= 0) guide.steps.splice(afterIndex + 1, 0, step);
        else guide.steps.push(step);
        break;
      }
      case "edit":
        guide.steps = guide.steps.map((step) =>
          step.id === marker.stepId ? { ...step, text: marker.text ?? step.text, target: marker.target === undefined ? step.target : marker.target } : step,
        );
        break;
      case "remove":
        guide.steps = guide.steps.filter((step) => step.id !== marker.stepId);
        break;
      case "move": {
        const moving = guide.steps.find((step) => step.id === marker.stepId);
        if (!moving) return;
        const rest = guide.steps.filter((step) => step.id !== marker.stepId);
        const afterIndex = marker.afterStepId ? rest.findIndex((step) => step.id === marker.afterStepId) : -1;
        rest.splice(afterIndex + 1, 0, moving);
        guide.steps = rest;
        break;
      }
    }
    this.set({ guide });
  }

  // ── Small helpers ─────────────────────────────────────────────────────────

  private pick(text: Localized | undefined): string {
    return text ? pickLocalized(text, this.state.language) : "";
  }

  private stepItems(engine: StepEngine | null, pack: SkillPack | null = this.state.pack): StepItem[] {
    if (!pack) return [];
    let statuses: StepStatus[] = [];
    try {
      statuses = engine?.statuses() ?? [];
    } catch {
      statuses = [];
    }
    return (packPractice(pack)?.steps ?? []).map((step, index) => ({ id: step.id, title: step.title, status: statuses[index] ?? "todo" }));
  }

  private safeStatuses(): StepStatus[] {
    try {
      return this.engine?.statuses() ?? [];
    } catch {
      return [];
    }
  }

  private safeStats() {
    try {
      return this.engine?.stats() ?? null;
    } catch {
      return null;
    }
  }

  private safeIntent(text: string): Intent {
    try {
      return intentOf(text);
    } catch (error) {
      console.warn("[session] detectIntent failed", error);
      return "question";
    }
  }

  /** The command said during the quiz, or null when the words are the answer. */
  private safeQuizCommand(text: string): Intent | null {
    const { pack, quiz } = this.state;
    const question = pack && quiz ? (pack.quiz.questions[quiz.index] ?? null) : null;
    try {
      return quizCommandOf(question, text);
    } catch (error) {
      console.warn("[session] quizCommand failed", error);
      // As before the accepted keywords were checked: a short command is a command.
      const intent = this.safeIntent(text);
      return intent === "repeat" || intent === "help" || intent === "next" || intent === "stop" || intent === "back" ? intent : null;
    }
  }

  private safeFaq(text: string): string | null {
    try {
      return faqAnswer(this.state.pack, text, this.state.language);
    } catch (error) {
      console.warn("[session] matchFaq failed", error);
      return null;
    }
  }

  private safeGrade(question: QuizQuestion, answer: string): "correct" | "wrong" {
    try {
      return gradeOffline(question, answer);
    } catch (error) {
      console.warn("[session] gradeAnswerOffline failed", error);
      return "wrong";
    }
  }

  private safePackForRequest(text: string): string | null {
    try {
      return packForRequest(this.state.packs, text);
    } catch (error) {
      console.warn("[session] matchPackForQuestion failed", error);
      return null;
    }
  }

  private maybeSwitchLanguage(detected: LanguageCode | null): void {
    if (!detected || detected === this.state.language) return;
    const pack = this.state.pack;
    const llmReady = this.state.config.llm.ready;
    const supported = pack ? pack.languages.includes(detected) || llmReady : languageInfo(detected).hasPreparedContent || llmReady;
    if (!supported) return;
    this.setLanguage(detected);
    this.showToast(t("languageSwitched", detected), "info");
  }

  /** A lesson is open and its pack has no practice app (Ask mode is not a lesson). */
  private isBoardOnlyLesson(): boolean {
    const pack = this.state.pack;
    return pack !== null && packPractice(pack) === null;
  }

  private learnerBusy(): boolean {
    const { talk } = this.state;
    return talk === "listening" || talk === "transcribing" || talk === "thinking" || this.activeLine?.kind === "reply";
  }

  private isListening(): boolean {
    return this.state.talk === "listening" || this.state.talk === "transcribing";
  }

  private hasHeld(): boolean {
    return this.held !== null && (this.held.text.trim().length > 0 || this.held.then !== null);
  }

  private readSpeechMode(): SessionSnapshot["speechMode"] {
    try {
      return this.speech.mode;
    } catch {
      return "silent";
    }
  }

  private captureErrorText(reason: string): string {
    const language = this.state.language;
    switch (reason) {
      case "mic_denied":
        return t("micDenied", language);
      case "not_supported":
        return t("notSupported", language);
      case "stt_failed":
        return t("sttFailed", language);
      case "no_microphone":
      case "mic_busy":
      case "mic_failed":
        return t("micProblem", language);
      case "too_short":
        return t("holdLonger", language);
      default:
        return t("couldNotHear", language);
    }
  }

  private stopEngine(): void {
    this.engineUnsubscribe?.();
    this.engineUnsubscribe = null;
    try {
      this.engine?.stop();
    } catch (error) {
      console.warn("[session] engine.stop failed", error);
    }
    this.engine = null;
  }

  private clearStepSpeech(): void {
    if (this.stepSpeechTimer) {
      clearTimeout(this.stepSpeechTimer);
      this.stepSpeechTimer = null;
    }
    this.pendingPraise = null;
    this.pendingStep = null;
    this.pendingAllDone = false;
  }

  /** Ends whatever lesson was running: speech, stream, engine, timers, held-back text. */
  private resetLesson(): void {
    this.epoch += 1;
    this.holdBackCurrent();
    this.cancelReply();
    this.held = null;
    this.deferred = null;
    this.lastLesson = null;
    this.verdictSink = null;
    this.stopEngine();
    this.clearStepSpeech();
    this.clearTutorPointer();
    this.recentMistakes = [];
    this.struggles = [];
  }

  private guard(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.reportError(error);
    }
  }

  private reportError(error: unknown): void {
    console.error("[session]", error);
    this.showToast(t("somethingWrong", this.state.language));
  }

  showToast(text: string, tone: Toast["tone"] = "error"): void {
    const toast: Toast = { id: ++this.toastSeq, text, tone };
    this.set({ toast });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      if (this.state.toast?.id === toast.id) this.set({ toast: null });
    }, 4800);
  }

  // ── Development shortcuts (?mock=1 checks and rehearsals) ─────────────────

  /** Shows the skill card with the given numbers (visual checks only). */
  devShowSkillCard(stats: Partial<LessonStats>): void {
    const pack = this.state.pack;
    const base: LessonStats = {
      stepsTotal: pack ? (packPractice(pack)?.steps.length ?? 0) : 0,
      stepsDone: 0,
      stepsWithoutHelp: 0,
      mistakesCaught: 0,
      hintsUsed: 0,
      quizCorrect: 0,
      quizTotal: pack?.quiz.questions.length ?? 0,
      durationMs: 0,
      struggles: [],
    };
    this.set({ phase: "done", stats: { ...base, ...stats }, skillCardOpen: true, pointer: NO_POINTER });
  }

  /** Jumps straight to a phase of the open pack (opens the first pack if none is open). A board-only pack has no practice: "practice" opens its quiz. */
  async devJump(target: "concept" | "practice" | "quiz" | "done"): Promise<void> {
    if (!this.state.pack) {
      const first = this.state.packs[0];
      if (!first) return;
      await this.startPack(first.id);
    }
    const pack = this.state.pack;
    if (!pack) return;
    const hasPractice = packPractice(pack) !== null;
    this.resetLesson();
    this.lessonStartedAt = Date.now() - 4 * 60 * 1000;
    switch (target) {
      case "concept":
        this.runConcept();
        return;
      case "practice":
        if (hasPractice) this.startPractice();
        else this.startQuiz();
        return;
      case "quiz":
        if (hasPractice) this.startPractice();
        this.startQuiz();
        return;
      case "done":
        if (hasPractice) this.startPractice();
        this.startQuiz();
        this.finishLesson();
        return;
    }
  }
}
