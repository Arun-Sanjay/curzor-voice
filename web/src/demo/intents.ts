// Keyless helpers (web/src/contracts.ts): what a short utterance means, which
// prepared FAQ answer fits a question, how a spoken quiz answer is graded,
// and which skill pack a request is about. They make the whole lesson work
// with no AI key, and are a fast path before asking the tutor when there is one.
//
//   detectIntent("mundhe")            → "next"
//   detectIntent("IGST andre enu?")   → "question"
//   matchFaq(pack, "IGST andre enu?") → the pack's IGST answer
//   gradeAnswerOffline(q, "ತೊಂಬತ್ತು ರೂಪಾಯಿ") → "correct" when q accepts "ತೊಂಬತ್ತು"
//   quizCommand(q, "ಒಂದು ನಿಮಿಷ ಸಾಕು")   → null (an answer: q accepts "ಒಂದು ನಿಮಿಷ"), but quizCommand(q, "ಸಾಕು") → "stop"

import type { FaqEntry, QuizQuestion, SkillPack } from "../../../shared/pack";
import type { Intent, OfflineGrade } from "../contracts";
import { commandIntentPriority, commandPhrases, maximumCommandWords, questionWords, triggerFalseFriends } from "./intentWords";
import { containsKeyword, containsWordSequence, countKeywordHits, keywordHits, normalizeKeyword, normalizeSpeech, wordsOf } from "./textMatch";

export { normalizeSpeech, toAsciiDigits } from "./textMatch";

/** The commands' phrases as word lists, normalised once. */
const commandPhraseWords = new Map<Exclude<Intent, "question">, string[][]>(
  commandIntentPriority.map((intent) => [intent, commandPhrases[intent].map((phrase) => wordsOf(normalizeKeyword(phrase))).filter((words) => words.length > 0)]),
);
const questionWordSet = new Set(questionWords.map(normalizeKeyword));

/**
 * What the learner meant by a short utterance. Commands are short (four
 * words or fewer) and hold no question word; anything else ("IGST andre enu?",
 * a quiz answer, a long request) is a "question" for the FAQ or the tutor.
 */
export function detectIntent(text: string): Intent {
  const words = wordsOf(normalizeSpeech(text));
  if (words.length === 0 || words.length > maximumCommandWords) return "question";
  if (words.some((word) => questionWordSet.has(word))) return "question";
  for (const intent of commandIntentPriority) {
    if (commandPhraseWords.get(intent)!.some((phraseWords) => containsWordSequence(words, phraseWords))) return intent;
  }
  return "question";
}

/** FAQ answers need at least this many keywords in the question (one shared word like "what" never picks an answer). */
const minimumFaqScore = 2;

/**
 * Keywords that only say "this is a question" (enu, andre, kya, matlab, what…).
 * Packs list them so "IGST andre enu?" scores 3, but they never pick an
 * answer on their own: "UPI andre enu?" matches nothing rather than IGST.
 */
const faqQuestionOnlyWords = new Set([...questionWords, "meaning", "mean", "means", "explain", "artha", "ಅರ್ಥ", "अर्थ"].map(normalizeKeyword));

/**
 * The prepared answer that fits a question best: the entry with the most of
 * its keywords in the text (native-script keywords as substrings, Latin ones
 * as whole words), if it has at least two and one of them is about the topic
 * (not only a question word). Ties go to the earlier entry.
 */
export function matchFaq(pack: SkillPack, text: string): FaqEntry | null {
  const normalizedText = normalizeSpeech(text);
  if (normalizedText.length === 0) return null;
  let bestEntry: FaqEntry | null = null;
  let bestScore = 0;
  for (const entry of pack.faq) {
    const hits = keywordHits(normalizedText, entry.keywords);
    const hasTopicWord = hits.some((keyword) => !faqQuestionOnlyWords.has(keyword));
    const score = hasTopicWord ? hits.length : 0;
    if (score > bestScore) {
      bestEntry = entry;
      bestScore = score;
    }
  }
  return bestScore >= minimumFaqScore ? bestEntry : null;
}

/**
 * Grades a spoken answer with no AI: correct when any accepted keyword is in
 * it. Indic digits count as digits and "1,000" as "1000", so "೯೦", "९०" and
 * "Rs 90" all hold "90"; Latin keywords are whole words, so "190" doesn't.
 */
export function gradeAnswerOffline(question: QuizQuestion, text: string): OfflineGrade {
  const normalizedText = normalizeSpeech(text);
  return question.acceptKeywords.some((keyword) => containsKeyword(normalizedText, keyword)) ? "correct" : "wrong";
}

/** The commands a learner may give while a quiz question waits for the answer. */
const quizCommandIntents: ReadonlySet<Intent> = new Set<Intent>(["repeat", "help", "next", "stop", "back"]);

/**
 * In the quiz, what the learner says is the answer unless it is clearly a
 * command. The question's accepted keywords come first: an answer that holds
 * one is graded even when a word in it is also a command ("ಒಂದು ನಿಮಿಷ ಸಾಕು"
 * and "बस एक मिनट", where ಸಾಕು and बस also mean stop). A command word said on
 * its own ("next", "ಸಾಕು", "बस") stays the command, and so does a short
 * command with no accepted keyword in it ("matte heli", "I don't know").
 * Returns the command to run, or null to grade the words as the answer.
 */
export function quizCommand(question: QuizQuestion | null, text: string): Intent | null {
  const intent = detectIntent(text);
  if (!quizCommandIntents.has(intent)) return null;
  if (wordsOf(normalizeSpeech(text)).length === 1 || !question) return intent;
  return gradeAnswerOffline(question, text) === "correct" ? null : intent;
}

const falseFriendWords = new Set(triggerFalseFriends.map(normalizeKeyword));

/**
 * Which skill pack a request is about ("GST bill hege maadodu?" → the GST
 * pack): the one with the most trigger words in it, or null if none has any.
 * Ties go to the earlier pack.
 */
export function matchPackForQuestion(packs: { id: string; triggers: string[] }[], text: string): string | null {
  const normalizedText = wordsOf(normalizeSpeech(text))
    .filter((word) => !falseFriendWords.has(word))
    .join(" ");
  if (normalizedText.length === 0) return null;
  let bestPackId: string | null = null;
  let bestScore = 0;
  for (const pack of packs) {
    const score = countKeywordHits(normalizedText, pack.triggers);
    if (score > bestScore) {
      bestPackId = pack.id;
      bestScore = score;
    }
  }
  return bestPackId;
}
