import { describe, it, expect } from "vitest";
import { getConfig } from "../app/services/config.server.js";
import {
  applyHardRules,
  normalizeProductId,
  extractNumericId,
} from "../app/services/rules.server.js";
import {
  classicCasualShirt,
  casualChinos,
  leatherBelt,
  whiteSneakers,
  classicWatch,
  casualSunglasses,
  cottonCap,
  luxuryJacket,
  basicSocks,
  sportsShoes,
  otherBrandAllowedCollectionProduct,
  exactMinPriceBoundaryProduct,
  exactMaxPriceBoundaryProduct,
  draftProduct,
  unpublishedProduct,
  differentCurrencyProduct,
  multiVariantProduct,
} from "./fixtures/products.js";

const config = getConfig({
  ALLOWED_COLLECTION_HANDLES: "complete-the-look-demo",
  PRICE_MIN_MULTIPLIER: "0.5",
  PRICE_MAX_MULTIPLIER: "1.5",
  RECOMMENDATION_LIMIT: "4",
});

function buildMap(products) {
  return new Map(products.map((p) => [p.id, p]));
}

describe("Hard business rules engine", () => {
  it("1. accepts in-stock eligible products", () => {
    const map = buildMap([casualChinos, leatherBelt]);
    const result = applyHardRules({
      rankedIds: [casualChinos.id, leatherBelt.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(2);
    expect(result.products.map((p) => p.id)).toEqual([
      casualChinos.id,
      leatherBelt.id,
    ]);
    expect(result.products[0].variantId).toBe("100201");
  });

  it("2. rejects out-of-stock products", () => {
    const map = buildMap([cottonCap]);
    const result = applyHardRules({
      rankedIds: [cottonCap.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("out_of_stock");
  });

  it("3. rejects different vendor outside allowed collections", () => {
    const map = buildMap([sportsShoes]);
    const result = applyHardRules({
      rankedIds: [sportsShoes.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("vendor_and_collection_mismatch");
  });

  it("4. accepts different vendor inside an allowed collection", () => {
    const map = buildMap([otherBrandAllowedCollectionProduct]);
    const result = applyHardRules({
      rankedIds: [otherBrandAllowedCollectionProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(1);
    expect(result.products[0].id).toBe(otherBrandAllowedCollectionProduct.id);
  });

  it("5. rejects price below 50% of main product price", () => {
    const map = buildMap([basicSocks]);
    const result = applyHardRules({
      rankedIds: [basicSocks.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("price_out_of_range");
  });

  it("6. rejects price above 150% of main product price", () => {
    const map = buildMap([luxuryJacket]);
    const result = applyHardRules({
      rankedIds: [luxuryJacket.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("price_out_of_range");
  });

  it("7. accepts exact minimum price boundary (50%)", () => {
    const map = buildMap([exactMinPriceBoundaryProduct]);
    const result = applyHardRules({
      rankedIds: [exactMinPriceBoundaryProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(1);
    expect(result.products[0].price.amount).toBe("1000.00");
  });

  it("8. accepts exact maximum price boundary (150%)", () => {
    const map = buildMap([exactMaxPriceBoundaryProduct]);
    const result = applyHardRules({
      rankedIds: [exactMaxPriceBoundaryProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(1);
    expect(result.products[0].price.amount).toBe("3000.00");
  });

  it("9. rejects products already in the customer's cart", () => {
    const map = buildMap([casualChinos, leatherBelt]);
    const result = applyHardRules({
      rankedIds: [casualChinos.id, leatherBelt.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      cartProductIds: ["1002"], // numeric ID normalized to GID
      config,
    });

    expect(result.products.map((p) => p.id)).toEqual([leatherBelt.id]);
  });

  it("10. removes duplicate products and limits to 4", () => {
    const map = buildMap([
      casualChinos,
      leatherBelt,
      whiteSneakers,
      classicWatch,
      casualSunglasses,
    ]);
    const result = applyHardRules({
      rankedIds: [
        casualChinos.id,
        casualChinos.id,
        leatherBelt.id,
        whiteSneakers.id,
        classicWatch.id,
        casualSunglasses.id,
      ],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(4);
    expect(new Set(result.products.map((p) => p.id)).size).toBe(4);
  });

  it("11. prevents main product from recommending itself", () => {
    const map = buildMap([classicCasualShirt, casualChinos]);
    const result = applyHardRules({
      rankedIds: [classicCasualShirt.id, casualChinos.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products.map((p) => p.id)).toEqual([casualChinos.id]);
    expect(result.rejected.some((r) => r.reason === "same_as_main_product")).toBe(true);
  });

  it("12. rejects draft or unpublished products", () => {
    const map = buildMap([draftProduct, unpublishedProduct]);
    const result = applyHardRules({
      rankedIds: [draftProduct.id, unpublishedProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected.every((r) => r.reason === "inactive_or_unpublished")).toBe(
      true,
    );
  });

  it("13. selects the first variant satisfying availability and price rules", () => {
    const map = buildMap([multiVariantProduct]);
    const result = applyHardRules({
      rankedIds: [multiVariantProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(1);
    expect(result.products[0].variantId).toBe("101703");
    expect(result.products[0].price.amount).toBe("2400.00");
  });

  it("14. does not compare or accept products in a different currency", () => {
    const map = buildMap([differentCurrencyProduct]);
    const result = applyHardRules({
      rankedIds: [differentCurrencyProduct.id],
      candidateMap: map,
      mainProduct: classicCasualShirt,
      config,
    });

    expect(result.products).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("currency_mismatch");
  });

  it("normalizes large 64-bit Shopify IDs without precision loss", () => {
    const hugeId = "9007199254740993123";
    expect(normalizeProductId(hugeId)).toBe(`gid://shopify/Product/${hugeId}`);
    expect(extractNumericId(`gid://shopify/ProductVariant/${hugeId}`)).toBe(hugeId);
  });
});

