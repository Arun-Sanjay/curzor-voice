// Speech providers behind /api/stt and /api/tts (Sarvam AI, ElevenLabs).

import type { LanguageCode } from "../../../shared/languages";
import type { SpeechProviderName } from "../../../shared/protocol";

export type SttInput = {
  audio: Buffer;
  /** A normalized audio MIME type: audio/wav, audio/webm, audio/ogg, audio/mp4 or audio/mpeg. */
  contentType: string;
  /** null: detect the language. */
  language: LanguageCode | null;
};

export type SttResult = { text: string; language: LanguageCode | null };

export interface SttProvider {
  readonly name: SpeechProviderName;
  readonly model: string;
  transcribe(input: SttInput, signal: AbortSignal): Promise<SttResult>;
}

export type SynthesizedSpeech = { audio: Buffer; contentType: string };

export interface TtsProvider {
  readonly name: SpeechProviderName;
  /** For /api/config and logs ("Sarvam bulbul:v3, speaker ishita"). */
  readonly description: string;
  /** What decides how it sounds (voice or speaker, and model). Part of the disk cache key, so a new voice never plays old audio. */
  readonly voiceKey: string;
  supports(language: LanguageCode): boolean;
  synthesize(text: string, language: LanguageCode, signal: AbortSignal): Promise<SynthesizedSpeech>;
}

/** A provider call that failed; `status` is the provider's HTTP status when there was one. */
export class SpeechProviderError extends Error {
  readonly provider: SpeechProviderName;
  readonly status: number | null;

  constructor(provider: SpeechProviderName, message: string, status: number | null = null, options: { cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "SpeechProviderError";
    this.provider = provider;
    this.status = status;
  }
}

/** Reads an error body for the log: JSON message fields when there are any, else the start of the text. */
export async function readErrorDetail(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const nested = (record.error ?? record.detail) as unknown;
      if (typeof nested === "string") return nested.slice(0, 300);
      if (nested && typeof nested === "object") {
        const message = (nested as Record<string, unknown>).message;
        const status = (nested as Record<string, unknown>).status ?? (nested as Record<string, unknown>).code;
        if (typeof message === "string") return `${typeof status === "string" ? `${status}: ` : ""}${message}`.slice(0, 300);
      }
      if (typeof record.message === "string") return record.message.slice(0, 300);
    }
  } catch {
    // not JSON
  }
  return body.slice(0, 300);
}
