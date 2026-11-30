// POST /api/stt?lang=kn|hi|en|ta|te|auto   raw audio body → SttResponse
// POST /api/tts  { text, language }        → audio bytes (audio/wav or audio/mpeg)
// Both answer 503 { error: "stt_not_configured" | "tts_not_configured" } when no
// provider can do it, so the web app switches to the browser's own speech.

import type { FastifyInstance } from "fastify";
import { isLanguageCode, type LanguageCode } from "../../../shared/languages";
import { ReplyMarkerStreamParser } from "../../../shared/markers/replyMarkers";
import { passesRateLimit, sendApiError } from "../http";
import type { RateLimiter } from "../rateLimit";
import { SpeechUnavailableError, type SpeechService } from "./index";
import { SARVAM_MAX_TTS_CHARACTERS } from "./sarvam";
import { SpeechProviderError } from "./types";

export const STT_BODY_LIMIT_BYTES = 10 * 1024 * 1024;

/** The text to speak: markers removed (never read aloud), whitespace tidied. */
export function speakableText(text: string): string {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed(text), ...parser.finish()];
  return pieces
    .map((piece) => (piece.kind === "text" ? piece.text : " "))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLanguageQuery(value: unknown): { ok: true; language: LanguageCode | null } | { ok: false } {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : value;
  if (normalized === undefined || normalized === "" || normalized === "auto") return { ok: true, language: null };
  return isLanguageCode(normalized) ? { ok: true, language: normalized } : { ok: false };
}

export function registerSpeechRoutes(app: FastifyInstance, deps: { speech: SpeechService; sttLimiter: RateLimiter; ttsLimiter: RateLimiter }): void {
  const { speech } = deps;

  // Raw audio bodies: any audio/* type, or octet-stream (sniffed later).
  app.addContentTypeParser(/^(audio|video)\/|^application\/octet-stream/i, { parseAs: "buffer", bodyLimit: STT_BODY_LIMIT_BYTES }, (_request, body, done) => {
    done(null, body);
  });

  app.post("/api/stt", { bodyLimit: STT_BODY_LIMIT_BYTES }, async (request, reply) => {
    if (!passesRateLimit(deps.sttLimiter, request, reply, "speech-to-text")) return reply;
    const status = speech.sttStatus();
    if (!status.ready) return sendApiError(reply, 503, "stt_not_configured", status.message);
    const query = request.query as Record<string, unknown>;
    const parsedLanguage = parseLanguageQuery(query.lang);
    if (!parsedLanguage.ok) return sendApiError(reply, 400, "bad_request", 'lang must be one of kn, hi, en, ta, te or auto.');
    const audio = request.body;
    if (!Buffer.isBuffer(audio) || audio.length === 0) {
      return sendApiError(reply, 400, "bad_request", "Send the recording as the raw request body with an audio Content-Type (audio/wav, audio/webm, audio/ogg or audio/mp4).");
    }
    try {
      const result = await speech.transcribe(audio, request.headers["content-type"], parsedLanguage.language);
      return reply.header("cache-control", "no-store").send(result);
    } catch (error) {
      if (error instanceof SpeechUnavailableError) return sendApiError(reply, 503, "stt_not_configured", error.message);
      const message = error instanceof SpeechProviderError ? error.message : `Speech to text failed: ${error instanceof Error ? error.message : String(error)}`;
      return sendApiError(reply, 502, "stt_failed", message);
    }
  });

  app.post("/api/tts", async (request, reply) => {
    if (!passesRateLimit(deps.ttsLimiter, request, reply, "text-to-speech")) return reply;
    const status = speech.ttsStatus();
    if (!status.ready) return sendApiError(reply, 503, "tts_not_configured", status.message);
    const body = request.body as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || typeof body.text !== "string" || !isLanguageCode(body.language)) {
      return sendApiError(reply, 400, "bad_request", 'Send JSON { "text": "…", "language": "kn" | "hi" | "en" | "ta" | "te" }.');
    }
    const text = speakableText(body.text);
    if (text.length === 0) return sendApiError(reply, 400, "bad_request", "There is no text to speak.");
    if (text.length > SARVAM_MAX_TTS_CHARACTERS) {
      return sendApiError(reply, 400, "bad_request", `Text is too long to speak in one request (${text.length} characters; the limit is ${SARVAM_MAX_TTS_CHARACTERS}). Send one sentence at a time.`);
    }
    try {
      const spoken = await speech.synthesize(text, body.language);
      return reply
        .header("content-type", spoken.contentType)
        .header("cache-control", "no-store")
        .header("x-curzor-tts-provider", spoken.provider)
        .header("x-curzor-tts-cache", spoken.cached ? "hit" : "miss")
        .send(spoken.audio);
    } catch (error) {
      if (error instanceof SpeechUnavailableError) return sendApiError(reply, 503, "tts_not_configured", error.message);
      const message = error instanceof SpeechProviderError ? error.message : `Text to speech failed: ${error instanceof Error ? error.message : String(error)}`;
      return sendApiError(reply, 502, "tts_failed", message);
    }
  });
}
