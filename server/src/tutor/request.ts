// Checks a POST /api/tutor body against TutorRequest (shared/protocol.ts).
// Required: language and userText. Everything else is optional context and
// is dropped, not rejected, when it has the wrong shape: a slightly off
// field should cost the tutor a detail, never the learner's whole answer.

import { isLanguageCode } from "../../../shared/languages";
import type { TutorHistoryEntry, TutorMode, TutorRequest } from "../../../shared/protocol";

export const MAXIMUM_USER_TEXT_LENGTH = 4_000;
const maximumHistoryEntries = 24;
const maximumHistoryEntryLength = 12_000;

const modes: TutorMode[] = ["ask", "teach", "practice", "quiz"];
const views: TutorRequest["view"][] = ["home", "board", "practice"];
const stepStatuses = ["done", "current", "todo"] as const;

export type ParsedTutorRequest = { ok: true; request: TutorRequest } | { ok: false; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseHistory(value: unknown): TutorHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const entries = value.flatMap((entry): TutorHistoryEntry[] => {
    if (!isRecord(entry) || (entry.role !== "user" && entry.role !== "assistant") || typeof entry.text !== "string") return [];
    return [{ role: entry.role, text: entry.text.slice(0, maximumHistoryEntryLength) }];
  });
  return entries.slice(-maximumHistoryEntries);
}

function parsePack(value: unknown): TutorRequest["pack"] {
  if (!isRecord(value) || typeof value.id !== "string") return undefined;
  const steps = Array.isArray(value.steps)
    ? value.steps.flatMap((step) => {
        if (!isRecord(step) || typeof step.id !== "string") return [];
        const status = stepStatuses.find((candidate) => candidate === step.status) ?? "todo";
        return [{ id: step.id, title: text(step.title) ?? step.id, target: text(step.target) ?? "", status }];
      })
    : [];
  const pack: NonNullable<TutorRequest["pack"]> = {
    id: value.id,
    title: text(value.title) ?? value.id,
    skill: text(value.skill) ?? "",
    steps,
    currentStepId: text(value.currentStepId),
  };
  if (value.app === "hisaab" || value.app === "none") pack.app = value.app;
  return pack;
}

function parseTargets(value: unknown): TutorRequest["practiceTargets"] {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((target) => (isRecord(target) && typeof target.id === "string" ? [{ id: target.id, label: text(target.label) ?? target.id }] : []));
}

function parseBoard(value: unknown): TutorRequest["board"] {
  if (!isRecord(value)) return undefined;
  return {
    open: value.open === true,
    title: text(value.title),
    nodeNames: Array.isArray(value.nodeNames) ? value.nodeNames.filter((name): name is string => typeof name === "string") : [],
  };
}

function parseQuiz(value: unknown): TutorRequest["quiz"] {
  if (!isRecord(value) || typeof value.ask !== "string" || typeof value.idealAnswer !== "string") return undefined;
  const attempts = typeof value.attempts === "number" && Number.isFinite(value.attempts) ? Math.max(0, Math.floor(value.attempts)) : 0;
  return {
    questionId: text(value.questionId) ?? "question",
    ask: value.ask,
    idealAnswer: value.idealAnswer,
    hint: text(value.hint) ?? "",
    otherAngle: text(value.otherAngle) ?? "",
    attempts,
  };
}

export function parseTutorRequest(body: unknown): ParsedTutorRequest {
  if (!isRecord(body)) return { ok: false, message: "The request body must be a JSON object (TutorRequest)." };
  if (!isLanguageCode(body.language)) return { ok: false, message: 'language must be one of "kn", "hi", "en", "ta", "te".' };
  const userText = text(body.userText)?.trim() ?? "";
  if (userText.length === 0) return { ok: false, message: "userText is empty: nothing to answer." };
  if (userText.length > MAXIMUM_USER_TEXT_LENGTH) return { ok: false, message: `userText is too long (over ${MAXIMUM_USER_TEXT_LENGTH} characters).` };
  if (body.mode !== undefined && !modes.includes(body.mode as TutorMode)) return { ok: false, message: 'mode must be "ask", "teach", "practice" or "quiz".' };

  const request: TutorRequest = {
    language: body.language,
    mode: (body.mode as TutorMode | undefined) ?? "ask",
    userText,
    history: parseHistory(body.history),
    view: views.find((view) => view === body.view) ?? "home",
  };
  const pack = parsePack(body.pack);
  if (pack) request.pack = pack;
  if (body.practiceState !== undefined && body.practiceState !== null) request.practiceState = body.practiceState;
  const practiceTargets = parseTargets(body.practiceTargets);
  if (practiceTargets) request.practiceTargets = practiceTargets;
  const board = parseBoard(body.board);
  if (board) request.board = board;
  const quiz = parseQuiz(body.quiz);
  if (quiz) request.quiz = quiz;
  if (Array.isArray(body.recentMistakes)) request.recentMistakes = body.recentMistakes.filter((mistake): mistake is string => typeof mistake === "string");
  return { ok: true, request };
}
