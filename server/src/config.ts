// Server settings, read once from the environment (see .env.example).
// Every key is optional: with none set the server still starts, and
// /api/config tells the web app what is missing so it can fall back to the
// browser's own speech and the skill pack's prepared lines.

import { existsSync } from "node:fs";
import path from "node:path";

export type SpeechProviderChoice = "auto" | "sarvam" | "elevenlabs" | "none";

export type ServerSettings = {
  port: number;
  /** 0.0.0.0 so Docker can publish the port. */
  host: string;
  anthropicApiKey: string | null;
  /** CURZOR_MODEL, default claude-opus-5-5. */
  model: string;
  /** CURZOR_USE_CLAUDE_CODE=1: use the logged-in Claude Code (local development only) when no API key is set. */
  useClaudeCode: boolean;
  sarvamApiKey: string | null;
  sarvamSpeaker: string | null;
  elevenLabsApiKey: string | null;
  elevenLabsVoiceId: string | null;
  sttChoice: SpeechProviderChoice;
  ttsChoice: SpeechProviderChoice;
  /** CURZOR_PACKS_DIR, if set (resolved later, see paths.ts). */
  packsDirOverride: string | null;
  /** CURZOR_WEB_DIST, if set. */
  webDistOverride: string | null;
  /** CURZOR_TTS_CACHE_DIR: where synthesized sentences are kept (default .cache/tts); null when "off". */
  ttsCacheDir: string | null;
};

export const DEFAULT_MODEL = "claude-opus-5-5";
export const DEFAULT_PORT = 3000;
export const SERVER_VERSION = "0.1.0";

/**
 * A value from the environment, or null when it is missing, empty, or still
 * the .env.example placeholder ("your-anthropic-api-key"), so a copied but
 * unfilled .env counts as "not set" instead of failing every request.
 */
export function readEnvValue(env: NodeJS.ProcessEnv, name: string): string | null {
  const raw = env[name];
  if (raw === undefined) return null;
  // Strip quotes someone typed around the value in a hand-written env file.
  const value = raw.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  if (value === "") return null;
  if (/^your[-_ ]/i.test(value) || /^<.*>$/.test(value)) return null;
  return value;
}

function parseChoice(value: string | null, name: string): SpeechProviderChoice {
  if (value === null) return "auto";
  const normalized = value.toLowerCase();
  if (normalized === "auto" || normalized === "sarvam" || normalized === "elevenlabs" || normalized === "none") return normalized;
  console.warn(`[config] ${name}=${value} is not auto, sarvam, elevenlabs or none; using auto`);
  return "auto";
}

function parsePort(value: string | null): number {
  if (value === null) return DEFAULT_PORT;
  const port = Number(value);
  if (Number.isInteger(port) && port > 0 && port < 65536) return port;
  console.warn(`[config] PORT=${value} is not a valid port; using ${DEFAULT_PORT}`);
  return DEFAULT_PORT;
}

function parseFlag(value: string | null): boolean {
  return value !== null && ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): ServerSettings {
  return {
    port: parsePort(readEnvValue(env, "PORT")),
    // Not read from HOST: zsh sets HOST to the machine's name, which would bind the wrong interface.
    host: "0.0.0.0",
    anthropicApiKey: readEnvValue(env, "ANTHROPIC_API_KEY"),
    model: readEnvValue(env, "CURZOR_MODEL") ?? DEFAULT_MODEL,
    useClaudeCode: parseFlag(readEnvValue(env, "CURZOR_USE_CLAUDE_CODE")),
    sarvamApiKey: readEnvValue(env, "SARVAM_API_KEY"),
    sarvamSpeaker: readEnvValue(env, "SARVAM_TTS_SPEAKER"),
    elevenLabsApiKey: readEnvValue(env, "ELEVENLABS_API_KEY"),
    elevenLabsVoiceId: readEnvValue(env, "ELEVENLABS_VOICE_ID"),
    sttChoice: parseChoice(readEnvValue(env, "CURZOR_STT_PROVIDER"), "CURZOR_STT_PROVIDER"),
    ttsChoice: parseChoice(readEnvValue(env, "CURZOR_TTS_PROVIDER"), "CURZOR_TTS_PROVIDER"),
    packsDirOverride: readEnvValue(env, "CURZOR_PACKS_DIR"),
    webDistOverride: readEnvValue(env, "CURZOR_WEB_DIST"),
    ttsCacheDir: parseCacheDirectory(readEnvValue(env, "CURZOR_TTS_CACHE_DIR")),
  };
}

/**
 * Local development: a .env in the working folder or its parent (the repo
 * root when running from server/) fills in whatever the real environment
 * doesn't set; real variables always win. Docker passes its environment
 * directly and never ships a .env.
 */
export function loadDotEnvFile(): string | null {
  for (const candidate of [path.join(process.cwd(), ".env"), path.join(process.cwd(), "..", ".env")]) {
    if (!existsSync(candidate)) continue;
    try {
      process.loadEnvFile(candidate);
      return candidate;
    } catch (error) {
      console.warn(`[config] can't read ${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return null;
}

/** "off" (or "none", "0") turns the audio cache off; unset means .cache/tts under the working folder. */
function parseCacheDirectory(value: string | null): string | null {
  if (value === null) return ".cache/tts";
  return /^(off|none|0|false)$/i.test(value) ? null : value;
}
