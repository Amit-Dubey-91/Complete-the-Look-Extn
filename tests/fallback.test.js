import { describe, it, expect } from "vitest";
import { getConfig } from "../app/services/config.server.js";
import { filterEligiblePool, applyHardRules } from "../app/services/rules.server.js";
import { rankFallbackCandidates } from "../app/services/fallback.server.js";
import {
  SAMPLE_DATASET,
  classicCasualShirt,
  casualChinos,
  whiteSneakers,
  leatherBelt,
  classicWatch,
  casualSunglasses,
  cottonCap,
  luxuryJacket,
  basicSocks,
  sportsShoes,
} from "./fixtures/products.js";

const config = getConfig({
  ALLOWED_COLLECTION_HANDLES: "complete-the-look-demo",
  PRICE_MIN_MULTIPLIER: "0.5",
  PRICE_MAX_MULTIPLIER: "1.5",
  RECOMMENDATION_LIMIT: "4",
});

describe("Rule-based fallback ranking", () => {
  it("ranks complementary products deterministically for Classic Casual Shirt", () => {
    const candidates = SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id);
    const { eligible } = filterEligiblePool(candidates, classicCasualShirt, config);
    const rankedIds = rankFallbackCandidates(eligible, classicCasualShirt);

    // Should exclude OOS (cottonCap), too expensive (luxuryJacket), too cheap (basicSocks),
    // and different-vendor outside collection (sportsShoes)
    expect(rankedIds).not.toContain(cottonCap.id);
    expect(rankedIds).not.toContain(luxuryJacket.id);
    expect(rankedIds).not.toContain(basicSocks.id);
    expect(rankedIds).not.toContain(sportsShoes.id);

    // Top 4 complementary items for Shirt should be Pants, Shoes, Belt, Watch
    const top4 = rankedIds.slice(0, 4);
    expect(top4).toEqual([
      casualChinos.id,
      whiteSneakers.id,
      leatherBelt.id,
      classicWatch.id,
    ]);
  });

  it("produces identical ordering across repeated runs", () => {
    const candidates = SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id);
    const { eligible } = filterEligiblePool(candidates, classicCasualShirt, config);
    const run1 = rankFallbackCandidates(eligible, classicCasualShirt);
    const run2 = rankFallbackCandidates([...eligible].reverse(), classicCasualShirt);

    expect(run1).toEqual(run2);
  });

  it("fills up to 4 recommendations and excludes cart items via hard rules", () => {
    const candidates = SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id);
    const { eligible } = filterEligiblePool(candidates, classicCasualShirt, config);
    const rankedIds = rankFallbackCandidates(eligible, classicCasualShirt);
    const candidateMap = new Map(candidates.map((p) => [p.id, p]));

    const result = applyHardRules({
      rankedIds,
      candidateMap,
      mainProduct: classicCasualShirt,
      cartProductIds: [casualChinos.id],
      config,
    });

    expect(result.products).toHaveLength(4);
    expect(result.products.map((p) => p.id)).toEqual([
      whiteSneakers.id,
      leatherBelt.id,
      classicWatch.id,
      casualSunglasses.id,
    ]);
  });
});

