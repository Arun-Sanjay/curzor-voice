// Sarvam AI speech (best for Indian languages). Checked against the API
// reference at docs.sarvam.ai on 30 Nov 2026:
//
// Speech to text: POST https://api.sarvam.ai/speech-to-text
//   header api-subscription-key; multipart/form-data:
//   file, model=saaras:v4 (default, recommended), mode=transcribe|translate|
//   verbatim|translit|codemix, language_code=kn-IN|hi-IN|en-IN|ta-IN|te-IN|…
//   or "unknown" to detect it, keyterms=JSON array of up to 50 terms (v4 only).
//   → { request_id, transcript, language_code (null if none detected), language_probability? }
//   The REST endpoint is for clips under 30 s; WAV, WebM, OGG, MP3, MP4… all accepted.
//
// Text to speech: POST https://api.sarvam.ai/text-to-speech
//   header api-subscription-key; JSON { text (≤ 2,500 chars), language_code,
//   model=bulbul:v3 (API default) | bulbul:v4-flash (persona voices named
//   name_lang_style), speaker, pace, enable_preprocessing, speech_sample_rate,
//   output_audio_codec (default wav) }
//   → { request_id, audios: [base64 audio] }
//   Older examples name the language field target_language_code; one retry
//   with that name covers an API that still wants it.
//
// "codemix" mode writes English words in English and Indian words in their
// own script ("मेरा phone number है"), which is how learners talk about
// software, and keeps on-screen words like "Sales Invoice" matchable.

import { languageFromTag, languageInfo, type LanguageCode } from "../../../shared/languages";
import { audioFileName, bytesToBlob, sniffAudioContentType } from "./audio";
import { readErrorDetail, SpeechProviderError, type SttInput, type SttProvider, type SttResult, type SynthesizedSpeech, type TtsProvider } from "./types";

export const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";
export const SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech";
export const SARVAM_STT_MODEL = "saaras:v4";
export const SARVAM_TTS_MODEL = "bulbul:v3";
/** bulbul:v4-flash voices are personas named name_language_style ("simran_en_customer"). */
export const SARVAM_TTS_PERSONA_MODEL = "bulbul:v4-flash";
/** One of bulbul:v3's top-rated voices (docs.sarvam.ai voices guide). */
export const SARVAM_DEFAULT_SPEAKER = "ishita";
export const SARVAM_MAX_TTS_CHARACTERS = 2_500;

/** Words the learner says that recognition must get right (saaras:v4 keyterms). */
export const SPEECH_KEYTERMS = [
  "GST",
  "CGST",
  "SGST",
  "IGST",
  "GSTIN",
  "HSN",
  "Sales Invoice",
  "Purchase Bill",
  "Place of Supply",
  "Tax Details",
  "Save Invoice",
  "Party",
  "Invoice",
  "Hisaab",
  "Curzor",
  "Tally",
  "Excel",
];

export type SarvamSttVariant = { mode: "codemix" | "transcribe"; withKeyterms: boolean };

export function buildSarvamSttForm(input: SttInput, variant: SarvamSttVariant = { mode: "codemix", withKeyterms: true }): FormData {
  const form = new FormData();
  form.append("file", bytesToBlob(input.audio, input.contentType), audioFileName(input.contentType));
  form.append("model", SARVAM_STT_MODEL);
  form.append("mode", variant.mode);
  form.append("language_code", input.language ? languageInfo(input.language).sarvamCode : "unknown");
  if (variant.withKeyterms) form.append("keyterms", JSON.stringify(SPEECH_KEYTERMS));
  return form;
}

export function parseSarvamSttResponse(body: unknown): SttResult {
  const record = (body ?? {}) as Record<string, unknown>;
  const transcript = typeof record.transcript === "string" ? record.transcript.trim() : "";
  const language = typeof record.language_code === "string" ? languageFromTag(record.language_code) : null;
  return { text: transcript, language };
}

export type SarvamTtsVariant = { languageField: "language_code" | "target_language_code"; withSpeaker: boolean };

export function sarvamTtsModelFor(speaker: string | null): string {
  return speaker && speaker.includes("_") ? SARVAM_TTS_PERSONA_MODEL : SARVAM_TTS_MODEL;
}

export function buildSarvamTtsBody(
  text: string,
  language: LanguageCode,
  speaker: string | null,
  variant: SarvamTtsVariant = { languageField: "language_code", withSpeaker: true },
): Record<string, unknown> {
  return {
    text,
    [variant.languageField]: languageInfo(language).sarvamCode,
    model: sarvamTtsModelFor(speaker),
    ...(variant.withSpeaker && speaker ? { speaker } : {}),
    // Reads mixed-script text and numbers ("Sales Invoice ಮೇಲೆ", "₹1,250") naturally.
    enable_preprocessing: true,
  };
}

const headers = (apiKey: string) => ({ "api-subscription-key": apiKey });

/** Validation errors are worth one retry with the other request shape; anything else isn't. */
const isValidationError = (error: unknown) => error instanceof SpeechProviderError && (error.status === 400 || error.status === 422);

function describeFailure(status: number, detail: string, what: string): string {
  if (status === 401 || status === 403) return `Sarvam rejected the API key (SARVAM_API_KEY): ${detail}`;
  if (status === 429) return `Sarvam ${what}: quota or rate limit reached (${detail})`;
  return `Sarvam ${what} failed (HTTP ${status}): ${detail}`;
}

async function postToSarvam(url: string, apiKey: string, body: FormData | string, signal: AbortSignal, what: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: typeof body === "string" ? { ...headers(apiKey), "content-type": "application/json" } : headers(apiKey),
      body,
      signal,
    });
  } catch (error) {
    throw new SpeechProviderError("sarvam", `Can't reach Sarvam for ${what}: ${error instanceof Error ? error.message : String(error)}`, null, { cause: error });
  }
  if (!response.ok) throw new SpeechProviderError("sarvam", describeFailure(response.status, await readErrorDetail(response), what), response.status);
  try {
    return await response.json();
  } catch (error) {
    throw new SpeechProviderError("sarvam", `Sarvam ${what} sent a reply that isn't JSON`, response.status, { cause: error });
  }
}

export function createSarvamStt(apiKey: string): SttProvider {
  return {
    name: "sarvam",
    model: SARVAM_STT_MODEL,
    async transcribe(input, signal) {
      try {
        return parseSarvamSttResponse(await postToSarvam(SARVAM_STT_URL, apiKey, buildSarvamSttForm(input), signal, "speech to text"));
      } catch (error) {
        if (!isValidationError(error)) throw error;
        // Plain transcription with no keyterms: the most basic request the API takes.
        console.warn(`[stt] Sarvam refused codemix/keyterms, retrying plainly: ${(error as Error).message}`);
        return parseSarvamSttResponse(
          await postToSarvam(SARVAM_STT_URL, apiKey, buildSarvamSttForm(input, { mode: "transcribe", withKeyterms: false }), signal, "speech to text"),
        );
      }
    },
  };
}

export function parseSarvamTtsResponse(body: unknown): SynthesizedSpeech {
  const audios = (body as { audios?: unknown } | null)?.audios;
  const first = Array.isArray(audios) ? audios[0] : null;
  if (typeof first !== "string" || first.length === 0) throw new SpeechProviderError("sarvam", "Sarvam text to speech returned no audio");
  const audio = Buffer.from(first, "base64");
  return { audio, contentType: sniffAudioContentType(audio) ?? "audio/wav" };
}

export function createSarvamTts(apiKey: string, speakerSetting: string | null): TtsProvider {
  const speaker = speakerSetting ?? SARVAM_DEFAULT_SPEAKER;
  const variants: SarvamTtsVariant[] = [
    { languageField: "language_code", withSpeaker: true },
    { languageField: "target_language_code", withSpeaker: true },
    { languageField: "language_code", withSpeaker: false },
  ];
  // The request shape that worked last, so a retry ladder is paid once, not per sentence.
  let workingVariant = variants[0];
  const description = `Sarvam voice (${sarvamTtsModelFor(speaker)}, speaker ${speaker})`;

  return {
    name: "sarvam",
    description,
    // Model and speaker: the same words as the description, so Sarvam audio already saved keeps matching.
    voiceKey: description,
    // bulbul speaks all of Curzor's languages: kn, hi, en, ta, te.
    supports: () => true,
    async synthesize(text, language, signal) {
      const ordered = [workingVariant, ...variants.filter((variant) => variant !== workingVariant)];
      let lastError: unknown = null;
      for (const variant of ordered) {
        try {
          const body = JSON.stringify(buildSarvamTtsBody(text, language, speaker, variant));
          const speech = parseSarvamTtsResponse(await postToSarvam(SARVAM_TTS_URL, apiKey, body, signal, "text to speech"));
          workingVariant = variant;
          return speech;
        } catch (error) {
          lastError = error;
          if (!isValidationError(error)) throw error;
          console.warn(`[tts] Sarvam refused ${variant.languageField}${variant.withSpeaker ? `, speaker ${speaker}` : ", default speaker"}: ${(error as Error).message}`);
        }
      }
      throw lastError;
    },
  };
}
