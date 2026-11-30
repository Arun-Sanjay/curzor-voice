// ElevenLabs speech. Shapes as used by the Mac app (Curzor/ElevenLabs*.swift)
// and the API reference at elevenlabs.io/docs (30 Nov 2026):
//
// Speech to text: POST https://api.elevenlabs.io/v1/speech-to-text
//   header xi-api-key; multipart: model_id=scribe_v1, file, tag_audio_events=false,
//   optional language_code (ISO 639-1 or 639-3), file_format=pcm_s16le_16 for
//   raw 16 kHz mono PCM16 (lower latency than an encoded file).
//   → { text, language_code ("kan" or "kn"…), language_probability, words }
//   scribe_v1 answered in about 1.2 s in the Mac app's tests, scribe_v2 in 4–5 s,
//   so v1 stays first; v2 is the fallback if v1 is ever retired.
//
// Text to speech: POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128
//   JSON { text, model_id, language_code? } → audio/mpeg bytes.
//   Which models speak which languages (GET /v1/models, checked live):
//     eleven_v4_turbo, eleven_v4, eleven_v3   kn hi ta te en (and many more)
//     eleven_flash_v2_5, eleven_multilingual_v2  hi ta en only, no Kannada or Telugu
//   language_code is ignored by models that don't support it and not
//   accepted by multilingual_v2, so it's left off there.

import type { LanguageCode } from "../../../shared/languages";
import { audioFileName, bytesToBlob, pcm16kMonoSamples } from "./audio";
import { readErrorDetail, SpeechProviderError, type SttInput, type SttProvider, type SttResult, type SynthesizedSpeech, type TtsProvider } from "./types";

export const ELEVENLABS_STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";
export const ELEVENLABS_STT_MODELS = ["scribe_v1", "scribe_v2"] as const;
export const ELEVENLABS_MAX_TTS_CHARACTERS = 5_000;

/** The model to try first for each language, then the fallback (both speak it). */
export const ELEVENLABS_TTS_MODELS: Record<LanguageCode, string[]> = {
  kn: ["eleven_v4_turbo", "eleven_v3"],
  te: ["eleven_v4_turbo", "eleven_v3"],
  ta: ["eleven_v4_turbo", "eleven_flash_v2_5"],
  hi: ["eleven_v4_turbo", "eleven_flash_v2_5"],
  en: ["eleven_v4_turbo", "eleven_flash_v2_5"],
};

export function elevenLabsTtsUrl(voiceId: string): string {
  return `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
}

/** Scribe marks sounds in brackets ("(background noise)", "[music]"); those were never the learner's words. */
export function removeAudioEventTags(text: string): string {
  return text
    .replace(/\([^()]*\)/g, " ")
    .replace(/\[[^[\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const threeLetterCodes: Record<string, LanguageCode> = { kan: "kn", hin: "hi", eng: "en", tam: "ta", tel: "te" };

/** "kan", "kn", "kn-IN" → "kn"; anything else → null. */
export function languageFromElevenLabsCode(code: unknown): LanguageCode | null {
  if (typeof code !== "string") return null;
  const base = code.toLowerCase().split(/[-_]/)[0];
  if (base in threeLetterCodes) return threeLetterCodes[base];
  return (["kn", "hi", "en", "ta", "te"] as const).find((candidate) => candidate === base) ?? null;
}

export function buildElevenLabsSttForm(input: SttInput, model: string): FormData {
  const form = new FormData();
  form.append("model_id", model);
  form.append("tag_audio_events", "false");
  if (input.language) form.append("language_code", input.language);
  const pcmSamples = input.contentType === "audio/wav" ? pcm16kMonoSamples(input.audio) : null;
  if (pcmSamples) {
    form.append("file_format", "pcm_s16le_16");
    form.append("file", bytesToBlob(pcmSamples, "application/octet-stream"), "speech.pcm");
  } else {
    form.append("file", bytesToBlob(input.audio, input.contentType), audioFileName(input.contentType));
  }
  return form;
}

export function parseElevenLabsSttResponse(body: unknown): SttResult {
  const record = (body ?? {}) as Record<string, unknown>;
  const text = typeof record.text === "string" ? removeAudioEventTags(record.text) : "";
  return { text, language: languageFromElevenLabsCode(record.language_code) };
}

export function buildElevenLabsTtsBody(text: string, language: LanguageCode, model: string): Record<string, unknown> {
  return { text, model_id: model, ...(model === "eleven_multilingual_v2" ? {} : { language_code: language }) };
}

function describeFailure(status: number, detail: string, what: string): string {
  if (status === 401) return `ElevenLabs rejected the API key (ELEVENLABS_API_KEY): ${detail}`;
  if (status === 429) return `ElevenLabs ${what}: quota or rate limit reached (${detail})`;
  return `ElevenLabs ${what} failed (HTTP ${status}): ${detail}`;
}

/** A 4xx about the model (unknown, not on this plan, wrong language) is worth trying the next model; a missing voice or used-up quota isn't. */
function isModelProblem(error: unknown): boolean {
  if (!(error instanceof SpeechProviderError) || error.status === null) return false;
  if (![400, 403, 404, 422].includes(error.status)) return false;
  return !/voice_not_found|quota_exceeded|invalid_api_key/i.test(error.message);
}

async function callElevenLabs(url: string, init: RequestInit, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new SpeechProviderError("elevenlabs", `Can't reach ElevenLabs for ${what}: ${error instanceof Error ? error.message : String(error)}`, null, { cause: error });
  }
  if (!response.ok) throw new SpeechProviderError("elevenlabs", describeFailure(response.status, await readErrorDetail(response), what), response.status);
  return response;
}

export function createElevenLabsStt(apiKey: string): SttProvider {
  let modelIndex = 0;
  return {
    name: "elevenlabs",
    get model() {
      return ELEVENLABS_STT_MODELS[modelIndex];
    },
    async transcribe(input, signal) {
      for (;;) {
        const model = ELEVENLABS_STT_MODELS[modelIndex];
        try {
          const response = await callElevenLabs(ELEVENLABS_STT_URL, { method: "POST", headers: { "xi-api-key": apiKey }, body: buildElevenLabsSttForm(input, model), signal }, "speech to text");
          return parseElevenLabsSttResponse(await response.json());
        } catch (error) {
          if (!isModelProblem(error) || modelIndex >= ELEVENLABS_STT_MODELS.length - 1) throw error;
          console.warn(`[stt] ElevenLabs ${model} failed, switching to ${ELEVENLABS_STT_MODELS[modelIndex + 1]}: ${(error as Error).message}`);
          modelIndex += 1;
        }
      }
    },
  };
}

export function createElevenLabsTts(apiKey: string, voiceId: string): TtsProvider {
  // Per language, the first model that worked, so a missing model costs one failed call, not one per sentence.
  const workingModel = new Map<LanguageCode, string>();
  return {
    name: "elevenlabs",
    description: `ElevenLabs voice (${ELEVENLABS_TTS_MODELS.kn[0]})`,
    voiceKey: `ElevenLabs voice ${voiceId} (${ELEVENLABS_TTS_MODELS.kn[0]})`,
    supports: (language) => ELEVENLABS_TTS_MODELS[language].length > 0,
    async synthesize(text, language, signal): Promise<SynthesizedSpeech> {
      const chain = ELEVENLABS_TTS_MODELS[language];
      const remembered = workingModel.get(language);
      const models = remembered ? [remembered, ...chain.filter((model) => model !== remembered)] : chain;
      let lastError: unknown = null;
      for (const model of models) {
        try {
          const response = await callElevenLabs(
            elevenLabsTtsUrl(voiceId),
            {
              method: "POST",
              headers: { "xi-api-key": apiKey, "content-type": "application/json", accept: "audio/mpeg" },
              body: JSON.stringify(buildElevenLabsTtsBody(text, language, model)),
              signal,
            },
            "text to speech",
          );
          const audio = Buffer.from(await response.arrayBuffer());
          if (audio.length === 0) throw new SpeechProviderError("elevenlabs", "ElevenLabs text to speech returned no audio", response.status);
          workingModel.set(language, model);
          return { audio, contentType: (response.headers.get("content-type") ?? "audio/mpeg").split(";")[0] };
        } catch (error) {
          lastError = error;
          if (!isModelProblem(error)) throw error;
          console.warn(`[tts] ElevenLabs ${model} can't speak ${language} here: ${(error as Error).message}`);
        }
      }
      throw lastError;
    },
  };
}
