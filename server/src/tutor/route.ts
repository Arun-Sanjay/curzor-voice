// POST /api/tutor: a TutorRequest in, a text/event-stream of TutorStreamEvent out.
//   delta*  then  done          a reply
//   error                       llm_not_configured | llm_failed | bad_request
// The text streams through untouched, markers included; the web app's turn
// player splits sentences and runs markers in step with the voice. When the
// client disconnects (the learner interrupted), the model call is aborted.

import type { FastifyInstance } from "fastify";
import type { LanguageCode } from "../../../shared/languages";
import type { TutorStreamEvent } from "../../../shared/protocol";
import { openEventStream, passesRateLimit } from "../http";
import type { LlmService } from "../llm";
import { LlmError } from "../llm/types";
import { TUTOR_PERSONA } from "../persona";
import type { RateLimiter } from "../rateLimit";
import { buildTutorMessages } from "./context";
import { parseTutorRequest } from "./request";

/** Spoken when Claude declines (stop_reason "refusal"), so the turn still ends kindly. */
const declinedLines: Record<LanguageCode, string> = {
  en: "Sorry, I can't help with that one. Let's get back to learning.",
  kn: "ಕ್ಷಮಿಸಿ, ಅದರಲ್ಲಿ ನಾನು ಸಹಾಯ ಮಾಡಲು ಆಗುವುದಿಲ್ಲ. ನಮ್ಮ ಪಾಠಕ್ಕೆ ಹಿಂತಿರುಗೋಣ.",
  hi: "माफ़ कीजिए, इसमें मदद नहीं हो पाएगी। चलिए, अपनी पढ़ाई पर लौटते हैं।",
  ta: "மன்னிக்கவும், அதற்கு என்னால் உதவ முடியாது. பாடத்திற்குத் திரும்புவோம்.",
  te: "క్షమించండి, దానికి నేను సహాయం చేయలేను. మన పాఠానికి తిరిగి వెళ్దాం.",
};

function excerpt(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length > 50 ? `${singleLine.slice(0, 49)}…` : singleLine;
}

export function registerTutorRoute(app: FastifyInstance, deps: { llm: LlmService; limiter: RateLimiter }): void {
  app.post("/api/tutor", async (request, reply) => {
    if (!passesRateLimit(deps.limiter, request, reply, "tutor")) return reply;
    const parsed = parseTutorRequest(request.body);
    const stream = openEventStream<TutorStreamEvent>(request, reply);

    if (!parsed.ok) {
      stream.send({ type: "error", code: "bad_request", message: parsed.message });
      stream.end();
      return reply;
    }
    const provider = deps.llm.provider();
    if (!provider) {
      stream.send({ type: "error", code: "llm_not_configured", message: deps.llm.status().message });
      stream.end();
      return reply;
    }

    const tutorRequest = parsed.request;
    const startedAt = Date.now();
    let firstTextAt: number | null = null;
    let characterCount = 0;
    let outcome = "aborted";
    try {
      const messages = buildTutorMessages(tutorRequest);
      for await (const event of provider.streamText(TUTOR_PERSONA, messages, stream.signal)) {
        if (event.type === "text") {
          firstTextAt ??= Date.now();
          characterCount += event.text.length;
          stream.send({ type: "delta", text: event.text });
          continue;
        }
        if (event.stopReason === "refusal") {
          stream.send({ type: "delta", text: `${characterCount > 0 ? "\n" : ""}${declinedLines[tutorRequest.language]}` });
        }
        stream.send({ type: "done", stopReason: event.stopReason });
        outcome = event.stopReason ?? "done";
      }
    } catch (error) {
      const message = error instanceof LlmError ? error.message : `The tutor failed: ${error instanceof Error ? error.message : String(error)}`;
      if (!(error instanceof LlmError)) console.error("[tutor] unexpected error", error);
      stream.send({ type: "error", code: "llm_failed", message });
      outcome = `error: ${message}`;
    } finally {
      stream.end();
      const firstText = firstTextAt === null ? "no text" : `first text ${((firstTextAt - startedAt) / 1000).toFixed(1)} s`;
      console.log(
        `[tutor] ${tutorRequest.language} ${tutorRequest.mode} ${JSON.stringify(excerpt(tutorRequest.userText))} → ${characterCount} chars, ${firstText}, ${((Date.now() - startedAt) / 1000).toFixed(1)} s total, ${outcome} (${provider.name} ${provider.model})`,
      );
    }
    return reply;
  });
}
