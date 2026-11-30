// The HTTP API between the web app and the server (one origin, port 3000).
//
//   GET  /api/health                → { ok: true }
//   GET  /api/config                → ServerConfig (which providers have keys)
//   GET  /api/packs                 → PackSummary[]
//   GET  /api/packs/:id             → SkillPack            (404 if unknown)
//   POST /api/stt?lang=kn|hi|…|auto  body: raw audio bytes (Content-Type: audio/webm, audio/ogg, audio/wav or audio/mp4)
//                                   → SttResponse, or 503 ApiError { error: "stt_not_configured" }
//   POST /api/tts   JSON TtsRequest  → audio bytes (audio/wav or audio/mpeg), or 503 ApiError { error: "tts_not_configured" }
//   POST /api/tutor JSON TutorRequest → text/event-stream of TutorStreamEvent
//                                     (if no model is configured: one { type: "error", code: "llm_not_configured" } then close)
//
// Everything works with no keys: the web app falls back to the browser's own
// speech recognition and voices, and to the skill pack's prepared lines.

import type { LanguageCode } from "./languages.js";
import type { PracticeAppId } from "./pack.js";

export type LlmProviderName = "anthropic" | "claude-code";
export type SpeechProviderName = "sarvam" | "elevenlabs";

export type ServerConfig = {
  llm: {
    ready: boolean;
    provider: LlmProviderName | null;
    model: string | null;
    /** Shown in the UI when not ready, e.g. "Claude key not set (ANTHROPIC_API_KEY)". */
    message: string;
  };
  stt: { ready: boolean; provider: SpeechProviderName | null; message: string };
  tts: { ready: boolean; provider: SpeechProviderName | null; message: string };
  version: string;
};

export type SttResponse = {
  text: string;
  /** Detected language, if the provider reports one. */
  language: LanguageCode | null;
  provider: SpeechProviderName;
  durationMs: number;
};

export type TtsRequest = {
  text: string;
  language: LanguageCode;
};

export type ApiError = { error: string; message: string };

export type TutorMode = "ask" | "teach" | "practice" | "quiz";

export type TutorHistoryEntry = { role: "user" | "assistant"; text: string };

/** What the tutor knows about the moment it's asked in. */
export type TutorRequest = {
  language: LanguageCode;
  mode: TutorMode;
  /** What the learner said (transcript) or typed. */
  userText: string;
  /** The conversation so far, oldest first, at most ~16 entries. Assistant entries keep their markers. */
  history: TutorHistoryEntry[];
  /** Which view is on screen. */
  view: "home" | "board" | "practice";
  pack?: {
    id: string;
    title: string;
    skill: string;
    /** "hisaab": a Hisaab lesson (practice steps in Hisaab); "none": a board-only lesson. Older clients leave it out. */
    app?: PracticeAppId;
    steps: { id: string; title: string; target: string; status: "done" | "current" | "todo" }[];
    currentStepId: string | null;
  };
  /** The practice app's state (HisaabState) when practice is open. */
  practiceState?: unknown;
  /** Elements on the practice screen right now that the tutor may point at. */
  practiceTargets?: { id: string; label: string }[];
  /** The board: what's drawn on it now. */
  board?: { open: boolean; title: string | null; nodeNames: string[] };
  /** During a quiz: the question being answered. */
  quiz?: { questionId: string; ask: string; idealAnswer: string; hint: string; otherAngle: string; attempts: number };
  /** The learner's last few mistakes in practice (for context). */
  recentMistakes?: string[];
};

export type TutorStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; stopReason: string | null }
  | { type: "error"; code: "llm_not_configured" | "llm_failed" | "bad_request"; message: string };
