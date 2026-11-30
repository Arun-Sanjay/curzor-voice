// The Curzor server as one Vercel Node function. Vercel's CDN serves the web
// app (web/dist, with the packs as static JSON too); every /api/* request is
// routed here and handed to the same Fastify app that `npm start` runs, built
// once per warm instance. Keys come from the project's environment variables
// (none needed: without them the app runs keyless, exactly as in Docker).
//
// Built by deploy/vercel/build.mjs into .vercel/output (Build Output API v3).

import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../../server/src/app";
import { loadSettings } from "../../server/src/config";
import { createLlmService } from "../../server/src/llm";
import { createPackStore } from "../../server/src/packs";
import { TUTOR_PERSONA } from "../../server/src/persona";
import { createSpeechService } from "../../server/src/speech";

const here = path.dirname(fileURLToPath(import.meta.url));

type App = Awaited<ReturnType<typeof buildApp>>;
let app: Promise<App> | null = null;

function getApp(): Promise<App> {
  app ??= (async () => {
    // The function's own folder is read-only: spoken lines are cached in /tmp.
    const settings = loadSettings({ CURZOR_TTS_CACHE_DIR: "/tmp/curzor-tts", ...process.env });
    const packs = createPackStore(path.join(here, "packs"));
    const llm = createLlmService(settings, TUTOR_PERSONA);
    const speech = createSpeechService(settings);
    const instance = await buildApp({ llm, speech, packs, webDist: null });
    await instance.ready();
    return instance;
  })().catch((error: unknown) => {
    app = null;
    throw error;
  });
  return app;
}

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const instance = await getApp();
  instance.server.emit("request", request, response);
}
