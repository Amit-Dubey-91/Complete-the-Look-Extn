/**
 * Bounded in-memory cache for AI-ranked product IDs, single-flight deduplication,
 * and daily AI request budget tracking.
 *
 * NOTE: In-memory cache and daily usage counters reset on server restart and are
 * not shared across multiple backend instances.
 */

const DEFAULT_MAX_ENTRIES = 500;

/**
 * Builds a deterministic cache key for AI rankings.
 * Intentionally excludes customer cart contents so rankings are shared per product context.
 *
 * @param {object} params
 * @param {string} params.shop
 * @param {string} params.mainProductId
 * @param {string} [params.variantId]
 * @param {string | number} [params.referencePrice]
 * @param {string} params.currencyCode
 * @param {string} params.aiModel
 * @param {string} params.ruleConfigVersion
 * @returns {string}
 */
export function buildCacheKey({
  shop,
  mainProductId,
  variantId = "default",
  referencePrice = "",
  currencyCode = "",
  aiModel = "",
  ruleConfigVersion = "1.0.0",
}) {
  return [
    String(shop).toLowerCase(),
    String(mainProductId),
    String(variantId),
    String(referencePrice),
    String(currencyCode).toUpperCase(),
    String(aiModel),
    String(ruleConfigVersion),
  ].join("|");
}

export class RecommendationCache {
  /**
   * @param {object} [options]
   * @param {number} [options.maxEntries=500]
   * @param {() => number} [options.nowFn=() => Date.now()]
   */
  constructor({ maxEntries = DEFAULT_MAX_ENTRIES, nowFn = () => Date.now() } = {}) {
    this.maxEntries = maxEntries;
    this.nowFn = nowFn;
    /** @type {Map<string, { rankedIds: string[], expiresAt: number, createdAt: number }>} */
    this.store = new Map();
    /** @type {Map<string, Promise<any>>} */
    this.inFlight = new Map();
    this.dailyUsage = {
      date: this._currentUtcDate(),
      count: 0,
    };
  }

  _currentUtcDate() {
    return new Date(this.nowFn()).toISOString().slice(0, 10);
  }

  _rolloverDailyCounterIfNeeded() {
    const today = this._currentUtcDate();
    if (this.dailyUsage.date !== today) {
      this.dailyUsage = { date: today, count: 0 };
    }
  }

  /**
   * Retrieves cached AI-ranked IDs for the given key.
   * Returns status "HIT", "MISS", or "EXPIRED".
   *
   * @param {string} key
   * @returns {{ status: "HIT" | "MISS" | "EXPIRED", rankedIds: string[] | null }}
   */
  get(key) {
    const entry = this.store.get(key);
    if (!entry) {
      return { status: "MISS", rankedIds: null };
    }

    if (this.nowFn() >= entry.expiresAt) {
      this.store.delete(key);
      return { status: "EXPIRED", rankedIds: null };
    }

    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);

    return { status: "HIT", rankedIds: [...entry.rankedIds] };
  }

  /**
   * Stores AI-ranked IDs with TTL in hours, evicting oldest entries if at capacity.
   *
   * @param {string} key
   * @param {string[]} rankedIds
   * @param {number} ttlHours
   */
  set(key, rankedIds, ttlHours) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    const ttlMs = Math.max(0, ttlHours * 60 * 60 * 1000);
    const now = this.nowFn();
    this.store.set(key, {
      rankedIds: [...rankedIds],
      createdAt: now,
      expiresAt: now + ttlMs,
    });
  }

  /**
   * Executes an async loader with single-flight deduplication for concurrent
   * requests sharing the same cache key.
   *
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async singleFlight(key, fn) {
    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  /**
   * Returns current daily AI request count (after rolling over UTC date if needed).
   *
   * @returns {number}
   */
  getDailyAiUsage() {
    this._rolloverDailyCounterIfNeeded();
    return this.dailyUsage.count;
  }

  /**
   * Checks whether another AI request is permitted under the daily limit.
   *
   * @param {number} maxRequestsPerDay
   * @returns {boolean}
   */
  canAttemptAiRequest(maxRequestsPerDay) {
    this._rolloverDailyCounterIfNeeded();
    return this.dailyUsage.count < maxRequestsPerDay;
  }

  /**
   * Increments the daily AI request counter (called on every attempted AI request,
   * including failures).
   *
   * @returns {number} Updated count
   */
  recordAiAttempt() {
    this._rolloverDailyCounterIfNeeded();
    this.dailyUsage.count += 1;
    return this.dailyUsage.count;
  }

  /**
   * Clears cache and resets daily usage (intended for tests).
   */
  reset() {
    this.store.clear();
    this.inFlight.clear();
    this.dailyUsage = {
      date: this._currentUtcDate(),
      count: 0,
    };
  }
}

export const defaultCache = new RecommendationCache();

