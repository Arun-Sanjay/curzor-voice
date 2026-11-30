// Languages Curzor speaks. The learner picks one on the home screen (or
// Curzor detects it from what they say); replies come back in the same
// language and mix. Software labels always stay in English, exactly as they
// appear on screen ("Sales Invoice ಮೇಲೆ click ಮಾಡಿ").

export type LanguageCode = "kn" | "hi" | "en" | "ta" | "te";

export type LanguageInfo = {
  code: LanguageCode;
  /** English name, for the deck and logs. */
  englishName: string;
  /** Name in its own script, shown on the language chips. */
  nativeName: string;
  /** BCP-47 tag for the browser's SpeechRecognition / speechSynthesis. */
  bcp47: string;
  /** Sarvam AI language code (speech to text and text to speech). */
  sarvamCode: string;
  /** Prepared skill-pack content exists in this language (works with no keys). */
  hasPreparedContent: boolean;
  /** A short "hold to talk" prompt in the language. */
  holdToTalk: string;
};

export const LANGUAGES: LanguageInfo[] = [
  { code: "kn", englishName: "Kannada", nativeName: "ಕನ್ನಡ", bcp47: "kn-IN", sarvamCode: "kn-IN", hasPreparedContent: true, holdToTalk: "ಮಾತನಾಡಲು ಒತ್ತಿ ಹಿಡಿಯಿರಿ" },
  { code: "hi", englishName: "Hindi", nativeName: "हिन्दी", bcp47: "hi-IN", sarvamCode: "hi-IN", hasPreparedContent: true, holdToTalk: "बोलने के लिए दबाकर रखें" },
  { code: "en", englishName: "English", nativeName: "English", bcp47: "en-IN", sarvamCode: "en-IN", hasPreparedContent: true, holdToTalk: "Hold to talk" },
  { code: "ta", englishName: "Tamil", nativeName: "தமிழ்", bcp47: "ta-IN", sarvamCode: "ta-IN", hasPreparedContent: false, holdToTalk: "பேச அழுத்திப் பிடிக்கவும்" },
  { code: "te", englishName: "Telugu", nativeName: "తెలుగు", bcp47: "te-IN", sarvamCode: "te-IN", hasPreparedContent: false, holdToTalk: "మాట్లాడటానికి నొక్కి పట్టుకోండి" },
];

export function languageInfo(code: LanguageCode): LanguageInfo {
  return LANGUAGES.find((language) => language.code === code) ?? LANGUAGES[2];
}

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === "string" && LANGUAGES.some((language) => language.code === value);
}

/** Text in several languages. English is required and is the fallback. */
export type Localized = { en: string } & Partial<Record<LanguageCode, string>>;

/** The text for `code`, falling back to English when that language has none. */
export function pickLocalized(text: Localized, code: LanguageCode): string {
  return text[code] ?? text.en;
}

/** Maps a Sarvam or BCP-47 code ("kn-IN", "hi", "en-US") to ours, or null. */
export function languageFromTag(tag: string | null | undefined): LanguageCode | null {
  if (!tag) return null;
  const base = tag.toLowerCase().split(/[-_]/)[0];
  return isLanguageCode(base) ? base : null;
}
