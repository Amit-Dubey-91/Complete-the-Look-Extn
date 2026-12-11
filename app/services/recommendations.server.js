import { getConfig } from "./config.server.js";
import {
  applyHardRules,
  filterEligiblePool,
  normalizeProductId,
} from "./rules.server.js";
import { rankFallbackCandidates } from "./fallback.server.js";
import { rankWithAnthropic } from "./anthropic.server.js";
import { buildCacheKey, defaultCache } from "./cache.server.js";
import { calculateEstimatedCost, logRecommendationEvent } from "./cost.server.js";
import { fetchProductsForRecommendation } from "./products.server.js";

/**
 * Orchestrates Complete the Look recommendations:
 * 1. Fetches trusted Shopify product data
 * 2. Applies product-level eligibility rules
 * 3. Uses cached or fresh Anthropic AI ranking when enabled and within budget
 * 4. Revalidates all 9 hard business rules against live Shopify data & customer cart
 * 5. Falls back or supplements deterministically when needed
 * 6. Logs operational metrics and estimated AI cost
 *
 * @param {object} params
 * @param {string} params.shop
 * @param {string} params.mainProductId
 * @param {string[]} [params.cartProductIds=[]]
 * @param {string | null} [params.selectedVariantId=null]
 * @param {object} [params.admin]
 * @param {object} [params.config]
 * @param {import("./cache.server.js").RecommendationCache} [params.cache]
 * @param {Function} [params.productFetcher]
 * @param {Function} [params.aiRanker]
 * @param {Function} [params.logger]
 * @returns {Promise<{ success: boolean, source: "ai" | "fallback" | "hybrid", products: object[], meta: object }>}
 */
export async function getRecommendations({
  shop,
  mainProductId,
  cartProductIds = [],
  selectedVariantId = null,
  admin = null,
  config = getConfig(),
  cache = defaultCache,
  productFetcher = fetchProductsForRecommendation,
  aiRanker = rankWithAnthropic,
  logger = console.info,
}) {
  const startedAt = Date.now();
  const normalizedMainId = normalizeProductId(mainProductId);

  if (!normalizedMainId) {
    throw new Error("Invalid main product ID");
  }

  const { mainProduct, candidates } = await productFetcher({
    admin,
    mainProductId: normalizedMainId,
    maxCandidates: config.aiMaxCandidates,
    sampleProductTag: config.sampleProductTag,
  });

  if (
    !mainProduct ||
    String(mainProduct.status || "").toUpperCase() !== "ACTIVE" ||
    mainProduct.publishedToOnlineStore !== true
  ) {
    const logEntry = logRecommendationEvent(
      {
        mainProductId: normalizedMainId,
        aiEnabled: config.aiEnabled,
        cacheStatus: "BYPASS",
        source: "FALLBACK",
        aiCallAttempted: false,
        candidateCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        durationMs: Date.now() - startedAt,
        fallbackReason: "main_product_unavailable",
        returnedCount: 0,
        rejectedCount: 0,
        dailyAiUsage: cache.getDailyAiUsage(),
      },
      logger,
    );

    return {
      success: true,
      source: "fallback",
      products: [],
      meta: logEntry,
    };
  }

  const candidateMap = new Map();
  for (const cand of candidates || []) {
    const normId = normalizeProductId(cand?.id);
    if (normId && !candidateMap.has(normId)) {
      candidateMap.set(normId, cand);
    }
  }

  const { mainRef, eligible, rejected: poolRejected } = filterEligiblePool(
    candidates,
    mainProduct,
    config,
    selectedVariantId,
  );

  const fallbackRankedIds = rankFallbackCandidates(
    eligible,
    mainProduct,
    selectedVariantId,
  );

  let cacheStatus = "BYPASS";
  let aiCallAttempted = false;
  let aiCallFailed = false;
  let aiUsage = null;
  let aiRankedIds = [];
  let fallbackReason = null;

  if (!config.aiEnabled) {
    cacheStatus = "BYPASS";
    fallbackReason = "ai_disabled";
  } else if (!mainRef || eligible.length === 0) {
    cacheStatus = "BYPASS";
    fallbackReason = "no_eligible_candidates";
  } else {
    const cacheKey = buildCacheKey({
      shop,
      mainProductId: normalizedMainId,
      variantId: mainRef.variantId,
      referencePrice: mainRef.price,
      currencyCode: mainRef.currencyCode,
      aiModel: config.anthropicModel,
      ruleConfigVersion: config.ruleConfigVersion,
    });

    const cached = cache.get(cacheKey);
    cacheStatus = cached.status;

    if (cached.status === "HIT" && Array.isArray(cached.rankedIds)) {
      aiRankedIds = cached.rankedIds;
    } else {
      const flightResult = await cache.singleFlight(cacheKey, async () => {
        if (!config.anthropicApiKey) {
          return {
            rankedIds: [],
            attempted: false,
            failed: false,
            usage: null,
            reason: "missing_api_key",
          };
        }

        if (!config.anthropicModel) {
          return {
            rankedIds: [],
            attempted: false,
            failed: false,
            usage: null,
            reason: "missing_model",
          };
        }

        if (!cache.canAttemptAiRequest(config.aiMaxRequestsPerDay)) {
          return {
            rankedIds: [],
            attempted: false,
            failed: false,
            usage: null,
            reason: "daily_ai_limit_reached",
          };
        }

        cache.recordAiAttempt();
        const aiRes = await aiRanker({
          mainProduct,
          eligibleEntries: eligible,
          config,
        });

        if (aiRes.ok && aiRes.rankedIds.length > 0) {
          cache.set(cacheKey, aiRes.rankedIds, config.cacheTtlHours);
          return {
            rankedIds: aiRes.rankedIds,
            attempted: aiRes.attempted,
            failed: false,
            usage: aiRes.usage,
            reason: null,
          };
        }

        return {
          rankedIds: [],
          attempted: aiRes.attempted,
          failed: aiRes.attempted,
          usage: aiRes.usage,
          reason: aiRes.reason || "ai_failed",
        };
      });

      aiRankedIds = flightResult.rankedIds;
      aiCallAttempted = flightResult.attempted;
      aiCallFailed = flightResult.failed;
      aiUsage = flightResult.usage;
      fallbackReason = flightResult.reason;
    }
  }

  const limit = Math.min(config.recommendationLimit ?? 4, 4);
  let finalProducts = [];
  let ruleRejected = [];
  let source = "fallback";

  if (aiRankedIds.length > 0) {
    const aiApplied = applyHardRules({
      rankedIds: aiRankedIds,
      candidateMap,
      mainProduct,
      cartProductIds,
      config,
      selectedVariantId,
    });
    finalProducts = aiApplied.products;
    ruleRejected = aiApplied.rejected;

    if (finalProducts.length < limit) {
      const alreadyChosenIds = new Set(finalProducts.map((p) => p.id));
      const remainingFallbackIds = fallbackRankedIds.filter(
        (id) => !alreadyChosenIds.has(id),
      );

      const fallbackSupplement = applyHardRules({
        rankedIds: remainingFallbackIds,
        candidateMap,
        mainProduct,
        cartProductIds,
        config: {
          ...config,
          recommendationLimit: limit - finalProducts.length,
        },
        selectedVariantId,
      });

      if (fallbackSupplement.products.length > 0) {
        finalProducts = [...finalProducts, ...fallbackSupplement.products];
        ruleRejected = [...ruleRejected, ...fallbackSupplement.rejected];
        source = aiApplied.products.length > 0 ? "hybrid" : "fallback";
        if (!fallbackReason && source === "hybrid") {
          fallbackReason = "supplemented_fewer_than_limit";
        } else if (!fallbackReason && source === "fallback") {
          fallbackReason = "ai_candidates_excluded_by_rules";
        }
      } else {
        source = aiApplied.products.length > 0 ? "ai" : "fallback";
      }
    } else {
      source = "ai";
    }
  } else {
    const fallbackApplied = applyHardRules({
      rankedIds: fallbackRankedIds,
      candidateMap,
      mainProduct,
      cartProductIds,
      config,
      selectedVariantId,
    });
    finalProducts = fallbackApplied.products;
    ruleRejected = fallbackApplied.rejected;
    source = "fallback";
  }

  const costInfo = calculateEstimatedCost({
    aiCallAttempted,
    aiCallFailed,
    usage: aiUsage,
    inputCostPerMillion: config.anthropicInputCostPerMillion,
    outputCostPerMillion: config.anthropicOutputCostPerMillion,
  });

  const logEntry = logRecommendationEvent(
    {
      mainProductId: normalizedMainId,
      aiEnabled: config.aiEnabled,
      cacheStatus,
      source: source.toUpperCase(),
      aiCallAttempted,
      candidateCount: eligible.length,
      inputTokens: costInfo.inputTokens,
      outputTokens: costInfo.outputTokens,
      estimatedCostUsd: costInfo.estimatedCostUsd,
      durationMs: Date.now() - startedAt,
      fallbackReason,
      returnedCount: finalProducts.length,
      rejectedCount: poolRejected.length + ruleRejected.length,
      dailyAiUsage: cache.getDailyAiUsage(),
    },
    logger,
  );

  return {
    success: true,
    source,
    products: finalProducts,
    meta: logEntry,
  };
}

