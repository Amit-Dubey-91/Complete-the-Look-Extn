/**
 * Simple bounded in-memory sliding-window rate limiter for the App Proxy endpoint.
 * Note: Per-instance in-memory state resets on server restart.
 */

export class RateLimiter {
  /**
   * @param {object} [options]
   * @param {number} [options.windowMs=60000]
   * @param {number} [options.maxRequests=60]
   * @param {number} [options.maxKeys=2000]
   * @param {() => number} [options.nowFn=() => Date.now()]
   */
  constructor({
    windowMs = 60_000,
    maxRequests = 60,
    maxKeys = 2000,
    nowFn = () => Date.now(),
  } = {}) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.maxKeys = maxKeys;
    this.nowFn = nowFn;
    /** @type {Map<string, number[]>} */
    this.buckets = new Map();
  }

  /**
   * Checks and records a request for the given key.
   *
   * @param {string} key
   * @returns {{ allowed: boolean, remaining: number, retryAfterSeconds: number }}
   */
  consume(key) {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;

    let timestamps = this.buckets.get(key) || [];
    timestamps = timestamps.filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }

    timestamps.push(now);
    // Refresh key order
    this.buckets.delete(key);
    this.buckets.set(key, timestamps);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  reset() {
    this.buckets.clear();
  }
}

export const defaultRateLimiter = new RateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
});

