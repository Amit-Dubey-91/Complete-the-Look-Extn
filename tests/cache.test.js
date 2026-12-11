import { describe, it, expect } from "vitest";
import { RecommendationCache, buildCacheKey } from "../app/services/cache.server.js";

describe("RecommendationCache & daily AI usage limits", () => {
  it("25-27. handles MISS, HIT, and EXPIRED states cleanly", () => {
    let now = 1_000_000;
    const cache = new RecommendationCache({ nowFn: () => now });
    const key = buildCacheKey({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: "gid://shopify/Product/1001",
      variantId: "gid://shopify/ProductVariant/100101",
      referencePrice: 2000,
      currencyCode: "INR",
      aiModel: "test-model",
      ruleConfigVersion: "1.0.0",
    });

    expect(cache.get(key)).toEqual({ status: "MISS", rankedIds: null });

    cache.set(key, ["gid://shopify/Product/1002"], 1); // 1 hour TTL
    expect(cache.get(key)).toEqual({
      status: "HIT",
      rankedIds: ["gid://shopify/Product/1002"],
    });

    // Advance clock past 1 hour
    now += 60 * 60 * 1000 + 1;
    expect(cache.get(key)).toEqual({ status: "EXPIRED", rankedIds: null });
  });

  it("evicts oldest entries when bounded maxEntries is reached", () => {
    const cache = new RecommendationCache({ maxEntries: 2 });
    cache.set("k1", ["a"], 24);
    cache.set("k2", ["b"], 24);
    // Access k1 so k2 becomes oldest
    cache.get("k1");
    cache.set("k3", ["c"], 24);

    expect(cache.get("k1").status).toBe("HIT");
    expect(cache.get("k2").status).toBe("MISS");
    expect(cache.get("k3").status).toBe("HIT");
  });

  it("32. deduplicates concurrent requests via singleFlight", async () => {
    const cache = new RecommendationCache();
    let executions = 0;

    const loader = () =>
      cache.singleFlight("same-key", async () => {
        executions += 1;
        await new Promise((r) => setTimeout(r, 20));
        return ["gid://shopify/Product/1002"];
      });

    const [r1, r2, r3] = await Promise.all([loader(), loader(), loader()]);
    expect(executions).toBe(1);
    expect(r1).toEqual(["gid://shopify/Product/1002"]);
    expect(r2).toEqual(r1);
    expect(r3).toEqual(r1);
  });

  it("33. tracks daily AI usage and resets on UTC day rollover", () => {
    let now = Date.UTC(2026, 11, 11, 23, 59, 0);
    const cache = new RecommendationCache({ nowFn: () => now });

    expect(cache.canAttemptAiRequest(2)).toBe(true);
    cache.recordAiAttempt();
    cache.recordAiAttempt();
    expect(cache.canAttemptAiRequest(2)).toBe(false);
    expect(cache.getDailyAiUsage()).toBe(2);

    // Advance to next UTC day
    now += 2 * 60 * 1000;
    expect(cache.getDailyAiUsage()).toBe(0);
    expect(cache.canAttemptAiRequest(2)).toBe(true);
  });
});

