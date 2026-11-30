// Synthesized sentences kept on disk, so a skill pack's narration is paid for
// once per language and voice, not once per learner: the next learner (and
// the next server start) plays the same lines from here with no provider call.
// The key covers the provider, its voice and model (voiceKey: the ElevenLabs
// voice id, the Sarvam speaker), the language and the exact text, so changing
// the voice never plays old audio.
//
// CURZOR_TTS_CACHE_DIR sets the folder (default .cache/tts under the working
// folder); "off" turns it off. Failures only log: the cache is never in the
// way of speaking.

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LanguageCode } from "../../../shared/languages";
import type { SynthesizedSpeech, TtsProvider } from "./types";

const extensions: Record<string, string> = { "audio/wav": "wav", "audio/mpeg": "mp3" };

export type DiskTtsCache = {
  read(provider: TtsProvider, language: LanguageCode, text: string): Promise<SynthesizedSpeech | null>;
  write(provider: TtsProvider, language: LanguageCode, text: string, speech: SynthesizedSpeech): void;
  readonly directory: string;
};

export function createDiskTtsCache(directory: string | null): DiskTtsCache | null {
  if (!directory) return null;
  const folder = path.resolve(directory);
  let folderReady: Promise<void> | null = null;
  const keyOf = (provider: TtsProvider, language: LanguageCode, text: string) =>
    createHash("sha256").update(`${provider.name}\n${provider.voiceKey}\n${language}\n${text}`).digest("hex").slice(0, 40);

  return {
    directory: folder,

    async read(provider, language, text) {
      const key = keyOf(provider, language, text);
      for (const [contentType, extension] of Object.entries(extensions)) {
        try {
          const audio = await readFile(path.join(folder, `${key}.${extension}`));
          if (audio.length > 0) return { audio, contentType };
        } catch {
          // Not cached in this format.
        }
      }
      return null;
    },

    write(provider, language, text, speech) {
      const extension = extensions[speech.contentType];
      if (!extension) return;
      const key = keyOf(provider, language, text);
      void (async () => {
        try {
          folderReady ??= mkdir(folder, { recursive: true }).then(() => undefined);
          await folderReady;
          // Written under a temporary name, then renamed, so a reader never sees half a file.
          const finalPath = path.join(folder, `${key}.${extension}`);
          const temporaryPath = `${finalPath}.${process.pid}.tmp`;
          await writeFile(temporaryPath, speech.audio);
          await rename(temporaryPath, finalPath);
        } catch (error) {
          folderReady = null;
          console.error(`[tts-cache] could not save audio: ${error instanceof Error ? error.message : String(error)}`);
        }
      })();
    },
  };
}
