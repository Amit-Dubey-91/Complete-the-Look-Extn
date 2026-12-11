import { z } from "zod";

export const RULE_CONFIG_VERSION = "1.0.0";

function parseOptionalNonNegativeNumber(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function parsePositiveInt(raw, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return fallback;
  }
  const num = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(num) || num < min) return fallback;
  return Math.min(num, max);
}

function parsePositiveNumber(raw, fallback, min = 0) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return fallback;
  }
  const num = Number(String(raw).trim());
  if (!Number.isFinite(num) || num < min) return fallback;
  return num;
}

const shopDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/);

/**
 * Parses and validates server-side configuration from environment variables.
 * Missing AI credentials or pricing never throw; they fall back to safe defaults.
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 */
export function getConfig(env = process.env) {
  const aiEnabled = String(env.AI_ENABLED ?? "false").trim().toLowerCase() === "true";
  const anthropicApiKey = String(env.ANTHROPIC_API_KEY ?? "").trim();
  const anthropicModel = String(env.ANTHROPIC_MODEL ?? "").trim();

  const aiMaxTokens = parsePositiveInt(env.AI_MAX_TOKENS, 512, 1, 4096);
  const aiTimeoutMs = parsePositiveInt(env.AI_TIMEOUT_MS, 5000, 100, 60000);
  const aiMaxRequestsPerDay = parsePositiveInt(env.AI_MAX_REQUESTS_PER_DAY, 50, 0, 100000);
  const cacheTtlHours = parsePositiveNumber(env.CACHE_TTL_HOURS, 24, 0.001);
  const aiMaxCandidates = parsePositiveInt(env.AI_MAX_CANDIDATES, 30, 1, 100);
  const recommendationLimit = parsePositiveInt(env.RECOMMENDATION_LIMIT, 4, 1, 4);

  let priceMinMultiplier = parsePositiveNumber(env.PRICE_MIN_MULTIPLIER, 0.5, 0);
  let priceMaxMultiplier = parsePositiveNumber(env.PRICE_MAX_MULTIPLIER, 1.5, 0);
  if (priceMaxMultiplier < priceMinMultiplier) {
    priceMinMultiplier = 0.5;
    priceMaxMultiplier = 1.5;
  }

  const rawHandles = String(env.ALLOWED_COLLECTION_HANDLES ?? "complete-the-look-demo");
  const allowedCollectionHandles = rawHandles
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  const sampleProductTag = String(
    env.SAMPLE_PRODUCT_TAG ?? "ctl-sample-demo",
  )
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "");

  const rawAllowedShop = String(
    env.ALLOWED_SHOP ?? "plus-store-123476.myshopify.com",
  ).trim();
  const parsedShop = shopDomainSchema.safeParse(rawAllowedShop);
  const allowedShop = parsedShop.success
    ? parsedShop.data
    : "plus-store-123476.myshopify.com";

  const anthropicInputCostPerMillion = parseOptionalNonNegativeNumber(
    env.ANTHROPIC_INPUT_COST_PER_MILLION,
  );
  const anthropicOutputCostPerMillion = parseOptionalNonNegativeNumber(
    env.ANTHROPIC_OUTPUT_COST_PER_MILLION,
  );

  return {
    aiEnabled,
    anthropicApiKey,
    anthropicModel,
    aiMaxTokens,
    aiTimeoutMs,
    aiMaxRequestsPerDay,
    cacheTtlHours,
    aiMaxCandidates,
    recommendationLimit,
    priceMinMultiplier,
    priceMaxMultiplier,
    allowedCollectionHandles:
      allowedCollectionHandles.length > 0
        ? allowedCollectionHandles
        : ["complete-the-look-demo"],
    sampleProductTag: sampleProductTag || "ctl-sample-demo",
    allowedShop,
    anthropicInputCostPerMillion,
    anthropicOutputCostPerMillion,
    ruleConfigVersion: RULE_CONFIG_VERSION,
  };
}

