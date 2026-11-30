// Picks the speech providers from the settings and runs every STT and TTS
// call through them:
//   CURZOR_STT_PROVIDER / CURZOR_TTS_PROVIDER = auto | sarvam | elevenlabs | none
//   auto: Sarvam if its key is set, else ElevenLabs if its key is set, else none.
// The other provider, when its key is set, is the backup: for a language
// the first can't speak, and when the first fails. With none at all, the
// routes answer 503 and the web app uses the browser's own speech.

import type { LanguageCode } from "../../../shared/languages";
import type { SpeechProviderName, SttResponse } from "../../../shared/protocol";
import type { ServerSettings, SpeechProviderChoice } from "../config";
import { normalizeAudioContentType, wavDurationMilliseconds } from "./audio";
import { createElevenLabsStt, createElevenLabsTts } from "./elevenlabs";
import { createSarvamStt, createSarvamTts, SARVAM_STT_MODEL } from "./sarvam";
import { createDiskTtsCache } from "./diskTtsCache";
import { TtsCache } from "./ttsCache";
import { SpeechProviderError, type SttProvider, type SynthesizedSpeech, type TtsProvider } from "./types";

export type SpeechStatus = { ready: boolean; provider: SpeechProviderName | null; message: string };

export type SpokenAudio = SynthesizedSpeech & { provider: SpeechProviderName; cached: boolean };

/** No provider can do this (not configured, switched off, or its key was rejected): the route answers 503. */
export class SpeechUnavailableError extends Error {}

export type SpeechService = {
  sttStatus(): SpeechStatus;
  ttsStatus(): SpeechStatus;
  /** `language` null: detect it. */
  transcribe(audio: Buffer, contentTypeHeader: string | undefined, language: LanguageCode | null): Promise<SttResponse>;
  synthesize(text: string, language: LanguageCode): Promise<SpokenAudio>;
};

const providerTitles: Record<SpeechProviderName, string> = { sarvam: "Sarvam", elevenlabs: "ElevenLabs" };
/** Clips shorter than this hold no words (and ElevenLabs rejects anything under 100 ms). */
const minimumSpeechMilliseconds = 150;
const providerTimeoutMilliseconds = 30_000;

type Arranged<T> = { order: T[]; problem: string | null };

/**
 * The providers to try, primary first, or why there is none.
 * `unavailable` says why each missing provider is missing.
 */
function arrange<T extends { name: SpeechProviderName }>(
  choice: SpeechProviderChoice,
  variable: string,
  available: Record<SpeechProviderName, T | null>,
  unavailable: Record<SpeechProviderName, string>,
  nothingSetMessage: string,
): Arranged<T> {
  if (choice === "none") return { order: [], problem: `Server speech is off (${variable}=none)` };
  if (choice === "sarvam" || choice === "elevenlabs") {
    const chosen = available[choice];
    if (!chosen) return { order: [], problem: `${variable}=${choice} but ${unavailable[choice]}` };
    const backup = available[choice === "sarvam" ? "elevenlabs" : "sarvam"];
    return { order: backup ? [chosen, backup] : [chosen], problem: null };
  }
  const order = [available.sarvam, available.elevenlabs].filter((provider): provider is T => provider !== null);
  return { order, problem: order.length > 0 ? null : nothingSetMessage };
}

export function createSpeechService(settings: ServerSettings): SpeechService {
  const { sarvamApiKey, elevenLabsApiKey, elevenLabsVoiceId } = settings;
  const sttProviders: Record<SpeechProviderName, SttProvider | null> = {
    sarvam: sarvamApiKey ? createSarvamStt(sarvamApiKey) : null,
    elevenlabs: elevenLabsApiKey ? createElevenLabsStt(elevenLabsApiKey) : null,
  };
  const ttsProviders: Record<SpeechProviderName, TtsProvider | null> = {
    sarvam: sarvamApiKey ? createSarvamTts(sarvamApiKey, settings.sarvamSpeaker) : null,
    elevenlabs: elevenLabsApiKey && elevenLabsVoiceId ? createElevenLabsTts(elevenLabsApiKey, elevenLabsVoiceId) : null,
  };
  const elevenLabsVoiceMissing = Boolean(elevenLabsApiKey && !elevenLabsVoiceId);

  const stt = arrange(
    settings.sttChoice,
    "CURZOR_STT_PROVIDER",
    sttProviders,
    { sarvam: "SARVAM_API_KEY is not set", elevenlabs: "ELEVENLABS_API_KEY is not set" },
    "Speech-to-text key not set (SARVAM_API_KEY or ELEVENLABS_API_KEY)",
  );
  const tts = arrange(
    settings.ttsChoice,
    "CURZOR_TTS_PROVIDER",
    ttsProviders,
    { sarvam: "SARVAM_API_KEY is not set", elevenlabs: elevenLabsVoiceMissing ? "ELEVENLABS_VOICE_ID is not set" : "ELEVENLABS_API_KEY is not set" },
    elevenLabsVoiceMissing ? "ElevenLabs voice not set (ELEVENLABS_VOICE_ID)" : "Speech key not set (SARVAM_API_KEY or ELEVENLABS_API_KEY)",
  );

  /** Providers whose key was rejected: skipped from then on, and the status says why. */
  const rejected = new Map<SpeechProviderName, string>();
  const cache = new TtsCache();
  const diskCache = createDiskTtsCache(settings.ttsCacheDir);
  const inFlight = new Map<string, Promise<SpokenAudio>>();

  /** Audio this provider already made for the sentence (memory, then disk), or null. */
  const savedSpeech = async (provider: TtsProvider, language: LanguageCode, text: string): Promise<SynthesizedSpeech | null> => {
    const key = `${provider.name}|${language}|${text}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const saved = diskCache ? await diskCache.read(provider, language, text) : null;
    if (saved) cache.set(key, saved);
    return saved;
  };

  const usable = <T extends { name: SpeechProviderName }>(order: T[]): T[] => order.filter((provider) => !rejected.has(provider.name));

  const noteFailure = (error: unknown, what: string) => {
    if (error instanceof SpeechProviderError && (error.status === 401 || error.status === 403) && /API key/.test(error.message)) {
      rejected.set(error.provider, error.message);
    }
    console.error(`[${what}] ${error instanceof Error ? error.message : String(error)}`);
  };

  const statusFor = <T extends { name: SpeechProviderName }>(arranged: Arranged<T>, describe: (provider: T) => string, browserFallback: string): SpeechStatus => {
    const order = usable(arranged.order);
    const primary = order[0];
    if (!primary) {
      const reason = arranged.problem ?? [...rejected.values()][0] ?? "No speech provider";
      return { ready: false, provider: null, message: `${reason}; ${browserFallback}` };
    }
    const backup = order[1] ? `, ${providerTitles[order[1].name]} as backup` : "";
    return { ready: true, provider: primary.name, message: `${describe(primary)} ready${backup}` };
  };

  const sttStatus = () =>
    statusFor(stt, (provider) => `${providerTitles[provider.name]} speech to text (${provider.name === "sarvam" ? SARVAM_STT_MODEL : provider.model})`, "using the browser's speech recognition");
  const ttsStatus = () => statusFor(tts, (provider) => provider.description, "using the browser's voice");

  return {
    sttStatus,
    ttsStatus,

    async transcribe(audio, contentTypeHeader, language) {
      const providers = usable(stt.order);
      if (providers.length === 0) throw new SpeechUnavailableError(sttStatus().message);
      const contentType = normalizeAudioContentType(contentTypeHeader, audio);
      const clipMilliseconds = wavDurationMilliseconds(audio);
      if (clipMilliseconds !== null && clipMilliseconds < minimumSpeechMilliseconds) {
        return { text: "", language: null, provider: providers[0].name, durationMs: 0 };
      }
      let lastError: unknown = null;
      for (const provider of providers) {
        const startedAt = Date.now();
        try {
          const result = await provider.transcribe({ audio, contentType, language }, AbortSignal.timeout(providerTimeoutMilliseconds));
          const durationMs = Date.now() - startedAt;
          console.log(`[stt] ${provider.name} ${language ?? "auto"} ${contentType} ${Math.round(audio.length / 1024)} KB → ${JSON.stringify(result.text.slice(0, 60))} (${result.language ?? "?"}, ${durationMs} ms)`);
          return { text: result.text, language: result.language, provider: provider.name, durationMs };
        } catch (error) {
          lastError = error;
          noteFailure(error, "stt");
        }
      }
      throw lastError;
    },

    async synthesize(text, language) {
      const providers = usable(tts.order).filter((provider) => provider.supports(language));
      if (providers.length === 0) {
        const status = ttsStatus();
        throw new SpeechUnavailableError(status.ready ? `No server voice speaks ${language}; using the browser's voice` : status.message);
      }
      // Only the primary's saved audio is used up front. A backup's is used only
      // once the voices before it have failed on this sentence (below), so a line
      // the backup once spoke never plays in place of a working primary voice.
      const primary = providers[0];
      const saved = await savedSpeech(primary, language, text);
      if (saved) return { ...saved, provider: primary.name, cached: true };

      // A prefetch and a replay of the same sentence share one provider call.
      const flightKey = `${language}|${text}`;
      const pending = inFlight.get(flightKey);
      if (pending) return { ...(await pending), cached: true };

      const call = (async (): Promise<SpokenAudio> => {
        let lastError: unknown = null;
        for (const provider of providers) {
          const backupSaved = provider === primary ? null : await savedSpeech(provider, language, text);
          if (backupSaved) return { ...backupSaved, provider: provider.name, cached: true };
          const startedAt = Date.now();
          try {
            const speech = await provider.synthesize(text, language, AbortSignal.timeout(providerTimeoutMilliseconds));
            cache.set(`${provider.name}|${language}|${text}`, speech);
            diskCache?.write(provider, language, text, speech);
            console.log(`[tts] ${provider.name} ${language} ${text.length} chars → ${Math.round(speech.audio.length / 1024)} KB ${speech.contentType} in ${Date.now() - startedAt} ms`);
            return { ...speech, provider: provider.name, cached: false };
          } catch (error) {
            lastError = error;
            noteFailure(error, "tts");
          }
        }
        throw lastError;
      })();
      inFlight.set(flightKey, call);
      try {
        return await call;
      } finally {
        inFlight.delete(flightKey);
      }
    },
  };
}
