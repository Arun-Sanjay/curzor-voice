// Small audio helpers: recognizing a format from its first bytes, and
// reading the PCM samples out of a WAV file (the web app records 16 kHz mono
// PCM16 WAV, which ElevenLabs takes raw with less latency).

/** The MIME type the bytes really are, or null when unknown. */
export function sniffAudioContentType(audio: Buffer): string | null {
  if (audio.length < 12) return null;
  const ascii = (start: number, end: number) => audio.subarray(start, end).toString("latin1");
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (audio[0] === 0x1a && audio[1] === 0x45 && audio[2] === 0xdf && audio[3] === 0xa3) return "audio/webm";
  if (ascii(4, 8) === "ftyp") return "audio/mp4";
  if (ascii(0, 3) === "ID3" || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (ascii(0, 4) === "fLaC") return "audio/flac";
  return null;
}

const contentTypeAliases: Record<string, string> = {
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/webm": "audio/webm",
  "video/webm": "audio/webm",
  "audio/ogg": "audio/ogg",
  "audio/opus": "audio/ogg",
  "audio/mp4": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/aac": "audio/aac",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/flac": "audio/flac",
};

/** "audio/webm;codecs=opus" → "audio/webm"; unknown or generic types are sniffed from the bytes. */
export function normalizeAudioContentType(header: string | undefined, audio: Buffer): string {
  const base = (header ?? "").split(";")[0].trim().toLowerCase();
  return contentTypeAliases[base] ?? sniffAudioContentType(audio) ?? "audio/wav";
}

const fileExtensions: Record<string, string> = {
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/flac": "flac",
};

export function audioFileName(contentType: string): string {
  return `speech.${fileExtensions[contentType] ?? "wav"}`;
}

export type WavPcm = { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number; samples: Buffer };

/** The fmt and data chunks of a RIFF WAV file, or null when it isn't one. */
export function parseWav(audio: Buffer): WavPcm | null {
  if (audio.length < 44 || audio.toString("latin1", 0, 4) !== "RIFF" || audio.toString("latin1", 8, 12) !== "WAVE") return null;
  let format: Omit<WavPcm, "samples"> | null = null;
  let offset = 12;
  while (offset + 8 <= audio.length) {
    const chunkId = audio.toString("latin1", offset, offset + 4);
    const declaredSize = audio.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === "fmt " && bodyStart + 16 <= audio.length) {
      format = {
        audioFormat: audio.readUInt16LE(bodyStart),
        channels: audio.readUInt16LE(bodyStart + 2),
        sampleRate: audio.readUInt32LE(bodyStart + 4),
        bitsPerSample: audio.readUInt16LE(bodyStart + 14),
      };
    } else if (chunkId === "data" && format) {
      // Streaming recorders sometimes write 0 or 0xFFFFFFFF as the size: take what's there.
      const available = audio.length - bodyStart;
      const size = declaredSize === 0 || declaredSize > available ? available : declaredSize;
      return { ...format, samples: audio.subarray(bodyStart, bodyStart + size) };
    }
    offset = bodyStart + declaredSize + (declaredSize % 2);
  }
  return null;
}

/** Raw 16 kHz mono PCM16 samples when the WAV is exactly that format (what ElevenLabs calls pcm_s16le_16). */
export function pcm16kMonoSamples(audio: Buffer): Buffer | null {
  const wav = parseWav(audio);
  if (!wav || wav.audioFormat !== 1 || wav.channels !== 1 || wav.sampleRate !== 16_000 || wav.bitsPerSample !== 16) return null;
  return wav.samples;
}

/** Length of a PCM WAV in milliseconds, or null for other formats. */
export function wavDurationMilliseconds(audio: Buffer): number | null {
  const wav = parseWav(audio);
  if (!wav || wav.audioFormat !== 1 || wav.sampleRate === 0 || wav.channels === 0 || wav.bitsPerSample === 0) return null;
  const bytesPerSecond = wav.sampleRate * wav.channels * (wav.bitsPerSample / 8);
  return Math.round((wav.samples.length / bytesPerSecond) * 1000);
}

/** A Blob from Node bytes (copied, so it never aliases a pooled Buffer). */
export function bytesToBlob(bytes: Buffer, contentType: string): Blob {
  return new Blob([new Uint8Array(bytes)], { type: contentType });
}
