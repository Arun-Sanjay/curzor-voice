// Picks the browser voice for one sentence (speechSynthesis, keyless mode).
//
// A sentence written in an Indian script needs a voice for that script's
// language: a Kannada, Tamil or Telugu sentence read by a Hindi or English
// voice comes out as noise, so when there is no such voice the sentence is
// shown as a caption instead (speech.ts paces it). Latin text ("Super!",
// "Sales Invoice", romanised Kanglish) uses the turn's language first, then
// Indian English, then any English voice.
//
// Pure TypeScript with no DOM, so it can be checked in Node with fake voices.

import { languageInfo, type LanguageCode } from "../../../shared/languages";

/** The parts of SpeechSynthesisVoice this needs. */
export type VoiceLike = { name: string; lang: string; localService?: boolean; default?: boolean };

const scriptRanges: { language: LanguageCode; from: number; to: number }[] = [
  { language: "hi", from: 0x0900, to: 0x097f }, // Devanagari
  { language: "ta", from: 0x0b80, to: 0x0bff },
  { language: "te", from: 0x0c00, to: 0x0c7f },
  { language: "kn", from: 0x0c80, to: 0x0cff },
];

/** The language whose script most of the text's Indic letters are in, or null for Latin and other text. */
export function scriptLanguageOf(text: string): LanguageCode | null {
  const counts = new Map<LanguageCode, number>();
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const range = scriptRanges.find((candidate) => codePoint >= candidate.from && codePoint <= candidate.to);
    if (range) counts.set(range.language, (counts.get(range.language) ?? 0) + 1);
  }
  let best: LanguageCode | null = null;
  let bestCount = 0;
  for (const [language, count] of counts) {
    if (count > bestCount) {
      best = language;
      bestCount = count;
    }
  }
  return best;
}

/** macOS novelty voices: never used for teaching. */
const noveltyVoicePattern = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|pipe organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|deranged|hysterical)\b/i;

function normalizedTag(tag: string): string {
  return tag.replace(/_/g, "-").toLowerCase();
}

function voiceQuality(voice: VoiceLike): number {
  let score = 0;
  if (/natural|neural/i.test(voice.name)) score += 30; // Edge's online voices
  if (/premium|enhanced/i.test(voice.name)) score += 20;
  if (/google/i.test(voice.name)) score += 10;
  if (voice.localService) score += 2;
  if (voice.default) score += 1;
  if (noveltyVoicePattern.test(voice.name)) score -= 100;
  return score;
}

/** Voices that speak `language`, best first: exact BCP-47 tag (kn-IN), then the same base language (kn). */
export function voicesForLanguage<Voice extends VoiceLike>(voices: Voice[], language: LanguageCode): Voice[] {
  const exactTag = languageInfo(language).bcp47.toLowerCase();
  const byQuality = (left: Voice, right: Voice) => voiceQuality(right) - voiceQuality(left);
  const exact = voices.filter((voice) => normalizedTag(voice.lang) === exactTag).sort(byQuality);
  const sameBase = voices
    .filter((voice) => {
      const tag = normalizedTag(voice.lang);
      return tag !== exactTag && tag.split("-")[0] === language;
    })
    .sort(byQuality);
  return [...exact, ...sameBase];
}

/** The best voice for one sentence of a turn in `language`, or null when none can read it. */
export function pickVoice<Voice extends VoiceLike>(voices: Voice[], language: LanguageCode, text: string): Voice | null {
  const scriptLanguage = scriptLanguageOf(text);
  if (scriptLanguage) return voicesForLanguage(voices, scriptLanguage)[0] ?? null;
  return voicesForLanguage(voices, language)[0] ?? voicesForLanguage(voices, "en")[0] ?? null;
}
