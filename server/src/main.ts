// Curzor Voice server: the tutor API (Claude), speech (Sarvam, ElevenLabs),
// skill packs, and the built web app, all on one port (PORT, default 3000).
// Starts with no keys at all; /api/config says what is missing.

import { buildApp, describeServerConfig } from "./app";
import { loadDotEnvFile, loadSettings, SERVER_VERSION } from "./config";
import { createLlmService } from "./llm";
import { createPackStore } from "./packs";
import { findPacksDirectory, findWebDist } from "./paths";
import { TUTOR_PERSONA } from "./persona";
import { createSpeechService } from "./speech";

async function main(): Promise<void> {
  const dotEnvFile = loadDotEnvFile();
  const settings = loadSettings();
  const packsFolder = findPacksDirectory(settings.packsDirOverride);
  const webFolder = findWebDist(settings.webDistOverride);
  const packs = createPackStore(packsFolder.directory);
  const llm = createLlmService(settings, TUTOR_PERSONA);
  const speech = createSpeechService(settings);

  const app = await buildApp({ llm, speech, packs, webDist: webFolder.directory });
  await app.listen({ port: settings.port, host: settings.host });

  const config = describeServerConfig({ llm, speech });
  const packCount = packs.list().length;
  console.log(
    [
      `Curzor Voice server ${SERVER_VERSION} on http://localhost:${settings.port}${dotEnvFile ? ` (settings from ${dotEnvFile} too)` : ""}`,
      `  Tutor  ${config.llm.message}`,
      `  STT    ${config.stt.message}`,
      `  TTS    ${config.tts.message}`,
      `  Packs  ${packsFolder.directory ? `${packCount} in ${packsFolder.directory}` : `no packs folder (looked in ${packsFolder.searched.join(", ")})`}`,
      `  Web    ${webFolder.directory ?? "not built (run npm run build in web/, or use the Vite dev server on :5173)"}`,
    ].join("\n"),
  );

  // Key check / Claude Code login, after the port is open so startup never waits on the network.
  void llm.initialize().catch((error: unknown) => console.error("[tutor] startup check failed:", error));

  let closing = false;
  const shutDown = (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[server] ${signal}: shutting down`);
    llm.close();
    const forceExit = setTimeout(() => process.exit(0), 3_000);
    forceExit.unref();
    app.close().finally(() => process.exit(0));
  };
  // Node as PID 1 in Docker has no default signal handlers, so `docker compose down` needs these.
  process.on("SIGINT", () => shutDown("SIGINT"));
  process.on("SIGTERM", () => shutDown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error("[server] failed to start:", error);
  process.exit(1);
});
