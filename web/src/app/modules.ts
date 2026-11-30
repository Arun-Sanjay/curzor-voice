// Thin wrappers around the modules whose exact signatures aren't spelled out
// in contracts.ts (the API client and the keyless intent helpers). The session
// controller only calls these, so a signature change is fixed in one place.

import type { PackSummary, QuizQuestion, SkillPack } from "../../../shared/pack";
import type { ServerConfig, TutorRequest, TutorStreamEvent } from "../../../shared/protocol";
import { pickLocalized, type LanguageCode } from "../../../shared/languages";
import { fetchConfig, fetchPack, fetchPacks, streamTutor } from "../api/client";
import { detectIntent, gradeAnswerOffline, matchFaq, matchPackForQuestion, quizCommand } from "../demo/intents";
import type { Intent, OfflineGrade } from "../contracts";

/** Where the session gets its config and packs (the API, or ?mock=1 data in development). */
export type SessionDataSource = {
  fetchConfig(): Promise<ServerConfig>;
  fetchPacks(): Promise<PackSummary[]>;
  fetchPack(id: string): Promise<SkillPack>;
  /** Optional stand-in for /api/tutor (development mocks); the real client otherwise. */
  tutorEvents?(request: TutorRequest, signal: AbortSignal): AsyncIterable<TutorStreamEvent>;
};

export const apiDataSource: SessionDataSource = {
  fetchConfig: () => fetchConfig(),
  fetchPacks: () => fetchPacks(),
  fetchPack: (id) => fetchPack(id),
};

/** The tutor's reply as a stream of events, whatever shape the client returns. */
export function tutorEvents(request: TutorRequest, signal: AbortSignal): AsyncIterable<TutorStreamEvent> {
  return streamTutor(request, signal);
}

export function intentOf(text: string): Intent {
  return detectIntent(text);
}

/** The prepared answer for a question, in the learner's language, or null. */
export function faqAnswer(pack: SkillPack | null, text: string, language: LanguageCode): string | null {
  if (!pack || pack.faq.length === 0) return null;
  const entry = matchFaq(pack, text);
  return entry ? pickLocalized(entry.answer, language) : null;
}

export function gradeOffline(question: QuizQuestion, answer: string): OfflineGrade {
  return gradeAnswerOffline(question, answer);
}

/** In the quiz: the command the learner gave, or null when the words are the answer (accepted keywords first). */
export function quizCommandOf(question: QuizQuestion | null, text: string): Intent | null {
  return quizCommand(question, text);
}

export function packForRequest(packs: PackSummary[], text: string): string | null {
  return matchPackForQuestion(packs, text);
}
