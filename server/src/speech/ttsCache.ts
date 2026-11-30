// An in-memory LRU of synthesized sentences. Lessons repeat the same lines
// (a replay after an interrupt, "repeat", the next learner on the same pack),
// so most of a second run is served from here with no provider call.

import type { SynthesizedSpeech } from "./types";

export class TtsCache {
  private readonly entries = new Map<string, SynthesizedSpeech>();
  private totalBytes = 0;

  constructor(
    private readonly maximumEntries = 300,
    private readonly maximumBytes = 96 * 1024 * 1024,
  ) {}

  get(key: string): SynthesizedSpeech | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    // Map keeps insertion order: re-inserting marks it most recently used.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  set(key: string, speech: SynthesizedSpeech): void {
    if (speech.audio.length > this.maximumBytes) return;
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.audio.length;
      this.entries.delete(key);
    }
    this.entries.set(key, speech);
    this.totalBytes += speech.audio.length;
    for (const [oldestKey, oldest] of this.entries) {
      if (this.entries.size <= this.maximumEntries && this.totalBytes <= this.maximumBytes) break;
      this.entries.delete(oldestKey);
      this.totalBytes -= oldest.audio.length;
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
