// Builds the Fastify app: the API from shared/protocol.ts, then the web app.
//   GET  /api/health      { ok: true }
//   GET  /api/config      ServerConfig (what has keys, in honest words)
//   GET  /api/packs       PackSummary[]
//   GET  /api/packs/:id   SkillPack, or 404
//   POST /api/stt         speech/routes.ts
//   POST /api/tts         speech/routes.ts
//   POST /api/tutor       tutor/route.ts (server-sent events)
// Every error is a JSON ApiError { error, message }.

import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { ServerConfig } from "../../shared/protocol";
import { SERVER_VERSION } from "./config";
import { sendApiError } from "./http";
import type { LlmService } from "./llm";
import type { PackStore } from "./packs";
import { createRateLimiter } from "./rateLimit";
import type { SpeechService } from "./speech";
import { registerSpeechRoutes } from "./speech/routes";
import { registerTutorRoute } from "./tutor/route";
import { registerWebApp } from "./web";

export type AppDependencies = {
  llm: LlmService;
  speech: SpeechService;
  packs: PackStore;
  webDist: string | null;
  /** Requests per IP per minute. */
  rateLimits?: { tutor: number; tts: number; stt: number };
};

export function describeServerConfig(deps: Pick<AppDependencies, "llm" | "speech">): ServerConfig {
  return {
    llm: deps.llm.status(),
    stt: deps.speech.sttStatus(),
    tts: deps.speech.ttsStatus(),
    version: SERVER_VERSION,
  };
}

/** Fastify's own errors (bad JSON, too large, wrong content type) as ApiError codes. */
function errorCodeFor(statusCode: number): string {
  if (statusCode === 413) return "payload_too_large";
  if (statusCode === 415) return "unsupported_media_type";
  if (statusCode === 429) return "rate_limited";
  if (statusCode >= 400 && statusCode < 500) return "bad_request";
  return "internal_error";
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const limits = deps.rateLimits ?? { tutor: 40, tts: 120, stt: 40 };
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, forceCloseConnections: true });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode = typeof error.statusCode === "number" && error.statusCode >= 400 ? error.statusCode : 500;
    if (statusCode >= 500) console.error(`[server] ${request.method} ${request.url} failed:`, error);
    const message = statusCode >= 500 ? "Something went wrong on the server." : error.message;
    if (reply.sent || reply.raw.headersSent) return;
    return sendApiError(reply, statusCode, errorCodeFor(statusCode), message);
  });

  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/config", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return describeServerConfig(deps);
  });

  app.get("/api/packs", async (_request, reply) => {
    reply.header("cache-control", "no-cache");
    return deps.packs.summaries();
  });

  app.get<{ Params: { id: string } }>("/api/packs/:id", async (request, reply) => {
    const pack = deps.packs.get(request.params.id);
    if (!pack) return sendApiError(reply, 404, "pack_not_found", `No skill pack with id "${request.params.id}".`);
    reply.header("cache-control", "no-cache");
    return pack;
  });

  registerSpeechRoutes(app, { speech: deps.speech, sttLimiter: createRateLimiter(limits.stt), ttsLimiter: createRateLimiter(limits.tts) });
  registerTutorRoute(app, { llm: deps.llm, limiter: createRateLimiter(limits.tutor) });

  // Last, so its catch-all and the not-found handler (JSON 404 for /api, index.html for the rest) come after the API.
  await registerWebApp(app, deps.webDist);
  return app;
}
