export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

/**
 * Fixed-window in-memory rate limiter for single-instance deployments.
 *
 * Deployment limitation: state lives only inside this Node process, so limits are
 * enforced per API instance rather than globally across multiple replicas.
 * Multi-instance deployments must front the API with distributed/gateway limiting.
 */
export class FixedWindowRateLimiter {
  private readonly hits = new Map<string, { windowStart: number; count: number }>();
  private readonly now: () => number;

  constructor(private readonly options: RateLimiterOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Returns true when the action is allowed. */
  take(key: string): boolean {
    const now = this.now();
    const existing = this.hits.get(key);
    if (existing) {
      if (now - existing.windowStart >= this.options.windowMs) {
        this.hits.set(key, { windowStart: now, count: 1 });
        return true;
      }
      existing.count += 1;
      return existing.count <= this.options.limit;
    }

    if (this.hits.size >= 10_000) {
      for (const [k, v] of this.hits) {
        if (now - v.windowStart >= this.options.windowMs) {
          this.hits.delete(k);
        }
      }
      if (this.hits.size >= 10_000) {
        // Evict the oldest tracked key instead of clearing all active principal limits.
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey !== undefined) this.hits.delete(oldestKey);
      }
    }

    this.hits.set(key, { windowStart: now, count: 1 });
    return true;
  }
}
