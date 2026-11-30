// Text matching for the keyless helpers (intents.ts): what the learner said,
// as the browser's speech recognition or the typed box gives it, in any of
// Curzor's scripts. Everything is compared in one normalised form, so a
// keyword written "IGST", "igst." or "ಐ.ಜಿ.ಎಸ್.ಟಿ" matches the same speech.

/** Digit zeros of the scripts a learner's text may use (Arabic-Indic, Devanagari … Malayalam, full-width). */
const digitZeroCodePoints = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10];

/** "೯೦" (Kannada), "९०" (Devanagari), "௯௦" (Tamil), "౯౦" (Telugu) → "90". */
export function toAsciiDigits(text: string): string {
  let result = "";
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const zero = digitZeroCodePoints.find((candidate) => codePoint >= candidate && codePoint <= candidate + 9);
    result += zero === undefined ? character : String(codePoint - zero);
  }
  return result;
}

/** Marks a decimal point while punctuation is stripped (a character no transcript contains). */
const decimalPlaceholder = "\u0001";

/**
 * Lowercase, NFC, ASCII digits, no thousands separators ("1,180" → "1180"),
 * no punctuation or symbols (danda included), single spaces. Indic vowel
 * signs and viramas are kept (they're part of the word); zero-width joiners
 * are dropped, since recognisers put them in some words and not others.
 */
export function normalizeSpeech(text: string): string {
  return toAsciiDigits(text.normalize("NFC").replace(/[­​-‍⁠﻿]/g, ""))
    .toLowerCase()
    .replace(/(\d)[,٬](?=\d)/g, "$1")
    .replace(/(\d)\.(?=\d)/g, `$1${decimalPlaceholder}`)
    // "rs90" and "90rs" are two words, like "rs 90".
    .replace(/([\p{L}\p{M}])(\d)/gu, "$1 $2")
    .replace(/(\d)(\p{L})/gu, "$1 $2")
    .replace(/[^\p{L}\p{M}\p{N}\s\u0001]/gu, " ")
    .replace(/\u0001/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

export function wordsOf(normalizedText: string): string[] {
  return normalizedText.length === 0 ? [] : normalizedText.split(" ");
}

/** Only ASCII: an English or romanised word, or a number. */
export function isLatinKeyword(normalizedKeyword: string): boolean {
  return /^[\x00-\x7f]*$/.test(normalizedKeyword);
}

const normalizedKeywordCache = new Map<string, string>();

/** A pack keyword in the same form as the text it's matched against (cached: packs repeat them on every utterance). */
export function normalizeKeyword(keyword: string): string {
  let normalized = normalizedKeywordCache.get(keyword);
  if (normalized === undefined) {
    normalized = normalizeSpeech(keyword);
    normalizedKeywordCache.set(keyword, normalized);
  }
  return normalized;
}

/**
 * Does the keyword occur in the (normalised) text? Latin keywords match as
 * whole words or phrases ("igst" is not in "igsts", "90" is not in "190");
 * native-script ones as substrings, because Kannada, Tamil and Telugu join
 * suffixes to the word ("ಐಜಿಎಸ್ಟಿಗೆ" holds "ಐಜಿಎಸ್ಟಿ").
 */
export function containsKeyword(normalizedText: string, keyword: string): boolean {
  const normalizedKeyword = normalizeKeyword(keyword);
  if (normalizedKeyword.length === 0 || normalizedText.length === 0) return false;
  if (isLatinKeyword(normalizedKeyword)) return ` ${normalizedText} `.includes(` ${normalizedKeyword} `);
  return normalizedText.includes(normalizedKeyword);
}

/** The different keywords (normalised) that occur in the text: one listed twice, or two spellings that normalise alike, count once. */
export function keywordHits(normalizedText: string, keywords: readonly string[]): string[] {
  const found = new Set<string>();
  for (const keyword of keywords) {
    const normalizedKeyword = normalizeKeyword(keyword);
    if (!found.has(normalizedKeyword) && containsKeyword(normalizedText, keyword)) found.add(normalizedKeyword);
  }
  return [...found];
}

export function countKeywordHits(normalizedText: string, keywords: readonly string[]): number {
  return keywordHits(normalizedText, keywords).length;
}

/** Is the phrase's word sequence in the words, as whole words in a row? (Commands: no substrings, so "ಇಲ್ಲಿ" is not "ಇಲ್ಲ".) */
export function containsWordSequence(words: readonly string[], phraseWords: readonly string[]): boolean {
  if (phraseWords.length === 0 || phraseWords.length > words.length) return false;
  for (let start = 0; start + phraseWords.length <= words.length; start++) {
    if (phraseWords.every((phraseWord, offset) => words[start + offset] === phraseWord)) return true;
  }
  return false;
}
