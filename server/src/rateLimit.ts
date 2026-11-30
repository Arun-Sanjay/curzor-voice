// A small in-memory, per-IP rate limit (fixed one-minute windows). Enough to
// keep a public demo link from burning API credit; no shared store needed for
// a single container.

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface RateLimiter {
  check(key: string, now?: number): RateLimitDecision;
}

export function createRateLimiter(limitPerWindow: number, windowMilliseconds = 60_000): RateLimiter {
  const windows = new Map<string, { startedAt: number; count: number }>();

  const pruneExpired = (now: number) => {
    for (const [key, window] of windows) if (now - window.startedAt >= windowMilliseconds) windows.delete(key);
  };

  return {
    check(key, now = Date.now()) {
      if (windows.size > 5_000) pruneExpired(now);
      const window = windows.get(key);
      if (!window || now - window.startedAt >= windowMilliseconds) {
        windows.set(key, { startedAt: now, count: 1 });
        return { allowed: true };
      }
      if (window.count >= limitPerWindow) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((window.startedAt + windowMilliseconds - now) / 1000)) };
      }
      window.count += 1;
      return { allowed: true };
    },
  };
}
