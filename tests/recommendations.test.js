import { describe, it, expect, vi } from "vitest";
import { getConfig } from "../app/services/config.server.js";
import { RecommendationCache } from "../app/services/cache.server.js";
import { getRecommendations } from "../app/services/recommendations.server.js";
import {
  SAMPLE_DATASET,
  classicCasualShirt,
  casualChinos,
  leatherBelt,
  whiteSneakers,
  classicWatch,
  casualSunglasses,
  luxuryJacket,
} from "./fixtures/products.js";

function makeConfig(overrides = {}) {
  return getConfig({
    AI_ENABLED: "true",
    ANTHROPIC_API_KEY: "test-key",
    ANTHROPIC_MODEL: "test-model",
    AI_MAX_REQUESTS_PER_DAY: "50",
    CACHE_TTL_HOURS: "24",
    ALLOWED_COLLECTION_HANDLES: "complete-the-look-demo",
    ALLOWED_SHOP: "plus-store-123476.myshopify.com",
    ANTHROPIC_INPUT_COST_PER_MILLION: "3",
    ANTHROPIC_OUTPUT_COST_PER_MILLION: "15",
    ...overrides,
  });
}

describe("Recommendations orchestrator", () => {
  it("15. returns rule-based recommendations without AI call when AI is disabled", async () => {
    const aiRanker = vi.fn();
    const cache = new RecommendationCache();
    const result = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig({ AI_ENABLED: "false" }),
      cache,
      productFetcher: async () => ({
        mainProduct: classicCasualShirt,
        candidates: SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id),
      }),
      aiRanker,
      logger: () => {},
    });

    expect(aiRanker).not.toHaveBeenCalled();
    expect(result.source).toBe("fallback");
    expect(result.meta.cacheStatus).toBe("BYPASS");
    expect(result.products).toHaveLength(4);
  });

  it("22-23. validates AI recommendations with hard rules and supplements fewer than 4 with fallback", async () => {
    const cache = new RecommendationCache();
    // AI returns 1 valid product + 1 rule-violating product (Luxury Jacket > 150%)
    const aiRanker = vi.fn().mockResolvedValue({
      ok: true,
      attempted: true,
      rankedIds: [casualSunglasses.id, luxuryJacket.id],
      rejectedIds: [],
      usage: { input_tokens: 100, output_tokens: 20 },
      reason: null,
    });

    const result = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig(),
      cache,
      productFetcher: async () => ({
        mainProduct: classicCasualShirt,
        candidates: SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id),
      }),
      aiRanker,
      logger: () => {},
    });

    expect(result.source).toBe("hybrid");
    expect(result.products).toHaveLength(4);
    expect(result.products[0].id).toBe(casualSunglasses.id);
    expect(result.products.map((p) => p.id)).not.toContain(luxuryJacket.id);
  });

  it("24. returns empty array when no eligible products exist", async () => {
    const cache = new RecommendationCache();
    const result = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig({ AI_ENABLED: "false" }),
      cache,
      productFetcher: async () => ({
        mainProduct: classicCasualShirt,
        candidates: [luxuryJacket],
      }),
      logger: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.products).toEqual([]);
  });

  it("25-31. caches AI rankings, revalidates live stock/price, filters per cart, and bypasses when AI disabled", async () => {
    let now = 1_000_000;
    const cache = new RecommendationCache({ nowFn: () => now });
    const aiRanker = vi.fn().mockResolvedValue({
      ok: true,
      attempted: true,
      rankedIds: [
        casualChinos.id,
        whiteSneakers.id,
        leatherBelt.id,
        classicWatch.id,
        casualSunglasses.id,
      ],
      rejectedIds: [],
      usage: { input_tokens: 200, output_tokens: 40 },
      reason: null,
    });

    let liveCandidates = SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id);
    const productFetcher = async () => ({
      mainProduct: classicCasualShirt,
      candidates: liveCandidates,
    });

    // 1st request -> MISS -> invokes AI
    const r1 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig(),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r1.meta.cacheStatus).toBe("MISS");
    expect(aiRanker).toHaveBeenCalledTimes(1);
    expect(r1.products.map((p) => p.id)).toEqual([
      casualChinos.id,
      whiteSneakers.id,
      leatherBelt.id,
      classicWatch.id,
    ]);

    // 2nd request with different cart -> HIT -> does NOT invoke AI, filters cart independently
    const r2 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      cartProductIds: [casualChinos.id],
      config: makeConfig(),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r2.meta.cacheStatus).toBe("HIT");
    expect(aiRanker).toHaveBeenCalledTimes(1);
    expect(r2.products.map((p) => p.id)).toEqual([
      whiteSneakers.id,
      leatherBelt.id,
      classicWatch.id,
      casualSunglasses.id,
    ]);

    // Cached product goes out of stock -> excluded on live revalidation
    liveCandidates = liveCandidates.map((p) =>
      p.id === whiteSneakers.id
        ? {
            ...p,
            variants: [{ ...p.variants[0], inventoryQuantity: 0, availableForSale: false }],
          }
        : p,
    );
    const r3 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig(),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r3.products.map((p) => p.id)).not.toContain(whiteSneakers.id);

    // Cached product changes price out of range -> excluded on live revalidation
    liveCandidates = liveCandidates.map((p) =>
      p.id === leatherBelt.id
        ? { ...p, variants: [{ ...p.variants[0], price: "9999.00" }] }
        : p,
    );
    const r4 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig(),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r4.products.map((p) => p.id)).not.toContain(leatherBelt.id);

    // AI disabled bypasses cached AI rankings
    const r5 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig({ AI_ENABLED: "false" }),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r5.meta.cacheStatus).toBe("BYPASS");
    expect(r5.source).toBe("fallback");

    // Expired cache triggers a new AI call when permitted
    now += 25 * 60 * 60 * 1000;
    const r6 = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: classicCasualShirt.id,
      config: makeConfig(),
      cache,
      productFetcher,
      aiRanker,
      logger: () => {},
    });
    expect(r6.meta.cacheStatus).toBe("EXPIRED");
    expect(aiRanker).toHaveBeenCalledTimes(2);
  });

  it("32-33. deduplicates concurrent requests and enforces daily AI request limit", async () => {
    const cache = new RecommendationCache();
    const aiRanker = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return {
        ok: true,
        attempted: true,
        rankedIds: [casualChinos.id, whiteSneakers.id, leatherBelt.id, classicWatch.id],
        rejectedIds: [],
        usage: { input_tokens: 100, output_tokens: 20 },
        reason: null,
      };
    });

    const productFetcher = async () => ({
      mainProduct: classicCasualShirt,
      candidates: SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id),
    });

    const [a, b] = await Promise.all([
      getRecommendations({
        shop: "plus-store-123476.myshopify.com",
        mainProductId: classicCasualShirt.id,
        config: makeConfig({ AI_MAX_REQUESTS_PER_DAY: "1" }),
        cache,
        productFetcher,
        aiRanker,
        logger: () => {},
      }),
      getRecommendations({
        shop: "plus-store-123476.myshopify.com",
        mainProductId: classicCasualShirt.id,
        config: makeConfig({ AI_MAX_REQUESTS_PER_DAY: "1" }),
        cache,
        productFetcher,
        aiRanker,
        logger: () => {},
      }),
    ]);

    expect(aiRanker).toHaveBeenCalledTimes(1);
    expect(a.products).toHaveLength(4);
    expect(b.products).toHaveLength(4);

    // New product key when daily limit (1) is exhausted -> falls back without calling AI
    const rLimit = await getRecommendations({
      shop: "plus-store-123476.myshopify.com",
      mainProductId: casualChinos.id,
      config: makeConfig({ AI_MAX_REQUESTS_PER_DAY: "1" }),
      cache,
      productFetcher: async () => ({
        mainProduct: casualChinos,
        candidates: SAMPLE_DATASET.filter((p) => p.id !== casualChinos.id),
      }),
      aiRanker,
      logger: () => {},
    });

    expect(aiRanker).toHaveBeenCalledTimes(1);
    expect(rLimit.source).toBe("fallback");
    expect(rLimit.meta.fallbackReason).toBe("daily_ai_limit_reached");
  });
});

