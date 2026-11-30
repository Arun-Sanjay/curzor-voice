// Audio helpers for the recorder: join captured chunks, downsample to 16 kHz
// mono (what speech-to-text wants, and 3× smaller to upload), and wrap the
// samples in a 16-bit PCM WAV file. Pure TypeScript, no DOM.

export const STT_SAMPLE_RATE = 16000;

export function mergeChunks(chunks: Float32Array[]): Float32Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Resamples to `outputRate`. Going down, each output sample is the average of
 * the input samples it covers (a box filter: enough anti-aliasing for speech).
 * Going up (an 8 kHz headset), it interpolates linearly.
 */
export function resample(input: Float32Array, inputRate: number, outputRate = STT_SAMPLE_RATE): Float32Array<ArrayBuffer> {
  if (input.length === 0 || inputRate <= 0) return new Float32Array(0);
  if (inputRate === outputRate) return Float32Array.from(input);
  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);
  if (ratio > 1) {
    for (let index = 0; index < outputLength; index += 1) {
      const start = Math.floor(index * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((index + 1) * ratio)));
      let sum = 0;
      for (let inputIndex = start; inputIndex < end; inputIndex += 1) sum += input[inputIndex];
      output[index] = sum / (end - start);
    }
    return output;
  }
  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio;
    const before = Math.floor(position);
    const after = Math.min(input.length - 1, before + 1);
    const fraction = position - before;
    output[index] = input[before] * (1 - fraction) + input[after] * fraction;
  }
  return output;
}

/** A mono 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
  view.setUint16(32, bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += bytesPerSample;
  }
  return buffer;
}

/** The loudest short window's RMS: near 0 means the mic sent silence (muted, or nothing said). */
export function peakWindowRms(samples: Float32Array, windowSize: number): number {
  const size = Math.max(1, Math.floor(windowSize));
  let peak = 0;
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let sum = 0;
    for (let index = start; index < end; index += 1) sum += samples[index] * samples[index];
    peak = Math.max(peak, Math.sqrt(sum / (end - start)));
  }
  return peak;
}

/** Maps an RMS level to the mic meter's 0…1: about -58 dBFS (a quiet room) is 0, -14 dBFS (loud speech) is 1. */
export function meterLevelFromRms(rms: number): number {
  const decibels = 20 * Math.log10(Math.max(rms, 1e-7));
  return Math.max(0, Math.min(1, (decibels + 58) / 44));
}
