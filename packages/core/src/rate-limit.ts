/**
 * Fixed-window, in-memory rate limiter (ADR-0009). One per process: good enough for a
 * single-container self-host, and a documented limit for anyone running several app replicas.
 */
export interface RateLimiterOptions {
  windowMs?: number;
  enabled?: boolean;
  now?: () => number;
}

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export function createRateLimiter(options: RateLimiterOptions = {}) {
  const state = {
    enabled: options.enabled ?? true,
    windowMs: options.windowMs ?? 60_000,
  };
  const now = options.now ?? Date.now;
  const buckets = new Map<string, { resetAt: number; count: number }>();

  return {
    configure(next: { enabled?: boolean; windowMs?: number }) {
      Object.assign(state, next);
      buckets.clear();
    },
    /** Count one hit for `key`; refuse when `limit` hits have already happened in the window. */
    hit(key: string, limit: number): RateLimitResult {
      if (!state.enabled) return { ok: true, retryAfterSeconds: 0 };
      const t = now();
      if (buckets.size > 10_000)
        for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
      let b = buckets.get(key);
      if (!b || b.resetAt <= t) {
        b = { resetAt: t + state.windowMs, count: 0 };
        buckets.set(key, b);
      }
      if (b.count >= limit)
        return {
          ok: false,
          retryAfterSeconds: Math.max(1, Math.ceil((b.resetAt - t) / 1000)),
        };
      b.count += 1;
      return { ok: true, retryAfterSeconds: 0 };
    },
  };
}
export type RateLimiter = ReturnType<typeof createRateLimiter>;
