/**
 * Hard business rules engine for Complete the Look recommendations.
 * Every recommended product must satisfy all 9 rules in order.
 */

const PRODUCT_GID_PREFIX = "gid://shopify/Product/";
const VARIANT_GID_PREFIX = "gid://shopify/ProductVariant/";

/**
 * Normalizes a numeric Shopify Product ID or Product GID into a canonical GID string.
 * Avoids Number() conversion so large 64-bit IDs never lose precision.
 *
 * @param {string | number | null | undefined} rawId
 * @returns {string | null}
 */
export function normalizeProductId(rawId) {
  if (rawId === null || rawId === undefined) return null;
  const trimmed = String(rawId).trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    return `${PRODUCT_GID_PREFIX}${trimmed}`;
  }

  const gidMatch = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(trimmed);
  if (gidMatch) {
    return `${PRODUCT_GID_PREFIX}${gidMatch[1]}`;
  }

  return null;
}

/**
 * Extracts the numeric ID string from a Shopify GID or numeric ID.
 *
 * @param {string | number | null | undefined} rawId
 * @returns {string | null}
 */
export function extractNumericId(rawId) {
  if (rawId === null || rawId === undefined) return null;
  const trimmed = String(rawId).trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;

  const match = /\/(\d+)$/.exec(trimmed);
  return match ? match[1] : null;
}

/**
 * Normalizes a Variant ID into a canonical GID string.
 *
 * @param {string | number | null | undefined} rawId
 * @returns {string | null}
 */
export function normalizeVariantId(rawId) {
  if (rawId === null || rawId === undefined) return null;
  const trimmed = String(rawId).trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    return `${VARIANT_GID_PREFIX}${trimmed}`;
  }

  const gidMatch = /^gid:\/\/shopify\/ProductVariant\/(\d+)$/.exec(trimmed);
  if (gidMatch) {
    return `${VARIANT_GID_PREFIX}${gidMatch[1]}`;
  }

  return null;
}

/**
 * Converts a decimal price string or number to integer minor units (e.g. cents/paise)
 * to avoid floating-point comparison inaccuracies.
 *
 * @param {string | number | null | undefined} price
 * @returns {number | null}
 */
export function toMinorUnits(price) {
  if (price === null || price === undefined || String(price).trim() === "") {
    return null;
  }
  const num = Number(price);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

/**
 * Formats a decimal price to 2 decimal places string.
 *
 * @param {string | number} price
 * @returns {string}
 */
export function formatPriceAmount(price) {
  const num = Number(price);
  if (!Number.isFinite(num)) return "0.00";
  return num.toFixed(2);
}

/**
 * Determines the reference price and currency for the main product.
 * If selectedVariantId is provided and matches a variant on the main product,
 * uses that variant. Otherwise uses the first available variant, or the first variant.
 *
 * @param {object} mainProduct
 * @param {string | null} [selectedVariantId]
 * @returns {{ price: number, minorUnits: number, currencyCode: string, variantId: string } | null}
 */
export function getMainProductReference(mainProduct, selectedVariantId = null) {
  if (!mainProduct || !Array.isArray(mainProduct.variants) || mainProduct.variants.length === 0) {
    return null;
  }

  let refVariant = null;
  if (selectedVariantId) {
    const normalizedTarget = normalizeVariantId(selectedVariantId);
    if (normalizedTarget) {
      refVariant =
        mainProduct.variants.find(
          (v) => normalizeVariantId(v.id) === normalizedTarget,
        ) || null;
    }
  }

  if (!refVariant) {
    refVariant =
      mainProduct.variants.find((v) => isVariantInStock(v)) ||
      mainProduct.variants[0];
  }

  const currencyCode = (refVariant.currencyCode || mainProduct.currencyCode || "")
    .trim()
    .toUpperCase();
  const minorUnits = toMinorUnits(refVariant.price);

  if (!currencyCode || minorUnits === null) {
    return null;
  }

  return {
    price: Number(refVariant.price),
    minorUnits,
    currencyCode,
    variantId: refVariant.id,
  };
}

/**
 * Checks whether a variant is in stock and purchasable.
 *
 * @param {object} variant
 * @returns {boolean}
 */
export function isVariantInStock(variant) {
  if (!variant || typeof variant !== "object") return false;
  if (variant.availableForSale !== true) return false;
  if (typeof variant.inventoryQuantity === "number") {
    return variant.inventoryQuantity > 0;
  }
  return true;
}

/**
 * Checks whether a product matches the vendor or allowed collection rule (Rule 5).
 *
 * @param {object} candidate
 * @param {object} mainProduct
 * @param {string[]} allowedCollectionHandles
 * @returns {boolean}
 */
export function matchesVendorOrCollection(
  candidate,
  mainProduct,
  allowedCollectionHandles = [],
) {
  const mainVendor = String(mainProduct?.vendor ?? "").trim().toLowerCase();
  const candVendor = String(candidate?.vendor ?? "").trim().toLowerCase();
  if (mainVendor && candVendor && mainVendor === candVendor) {
    return true;
  }

  const allowedSet = new Set(
    allowedCollectionHandles.map((h) => String(h).trim().toLowerCase()).filter(Boolean),
  );
  if (allowedSet.size === 0) return false;

  const collections = Array.isArray(candidate?.collections)
    ? candidate.collections
    : [];
  return collections.some((col) =>
    allowedSet.has(String(col?.handle ?? "").trim().toLowerCase()),
  );
}

/**
 * Selects the first variant of a candidate product that satisfies stock, currency,
 * and price range rules.
 *
 * @param {object} candidate
 * @param {{ minorUnits: number, currencyCode: string }} mainRef
 * @param {{ priceMinMultiplier: number, priceMaxMultiplier: number }} config
 * @returns {{ variant: object | null, reason: string | null }}
 */
export function selectEligibleVariant(candidate, mainRef, config) {
  const variants = Array.isArray(candidate?.variants) ? candidate.variants : [];
  if (variants.length === 0) {
    return { variant: null, reason: "no_variants" };
  }

  const minMinor = Math.round(mainRef.minorUnits * config.priceMinMultiplier);
  const maxMinor = Math.round(mainRef.minorUnits * config.priceMaxMultiplier);

  let sawInStock = false;
  let sawCurrencyMatch = false;

  for (const variant of variants) {
    if (!isVariantInStock(variant)) {
      continue;
    }
    sawInStock = true;

    const varCurrency = String(
      variant.currencyCode || candidate.currencyCode || "",
    )
      .trim()
      .toUpperCase();
    if (!varCurrency || varCurrency !== mainRef.currencyCode) {
      continue;
    }
    sawCurrencyMatch = true;

    const varMinor = toMinorUnits(variant.price);
    if (varMinor === null) {
      continue;
    }

    if (varMinor >= minMinor && varMinor <= maxMinor) {
      return { variant, reason: null };
    }
  }

  if (!sawInStock) return { variant: null, reason: "out_of_stock" };
  if (!sawCurrencyMatch) return { variant: null, reason: "currency_mismatch" };
  return { variant: null, reason: "price_out_of_range" };
}

/**
 * Evaluates product-level hard rules (Rules 1-6, excluding cart & limit) for a candidate.
 *
 * @param {object} candidate
 * @param {object} mainProduct
 * @param {{ minorUnits: number, currencyCode: string }} mainRef
 * @param {object} config
 * @returns {{ eligible: boolean, variant: object | null, reason: string | null }}
 */
export function evaluateCandidateEligibility(candidate, mainProduct, mainRef, config) {
  // Rule 1: Must exist in trusted Shopify data with a valid ID
  const candId = normalizeProductId(candidate?.id);
  const mainId = normalizeProductId(mainProduct?.id);
  if (!candId || !mainId || !mainRef) {
    return { eligible: false, variant: null, reason: "invalid_product_data" };
  }

  // Rule 2: Active and published to Online Store
  if (
    String(candidate.status ?? "").toUpperCase() !== "ACTIVE" ||
    candidate.publishedToOnlineStore !== true
  ) {
    return { eligible: false, variant: null, reason: "inactive_or_unpublished" };
  }

  // Rule 3: Must not be the main product
  if (candId === mainId) {
    return { eligible: false, variant: null, reason: "same_as_main_product" };
  }

  // Rule 5: Same vendor OR allowed collection (checked alongside variant rules)
  if (
    !matchesVendorOrCollection(
      candidate,
      mainProduct,
      config.allowedCollectionHandles,
    )
  ) {
    return { eligible: false, variant: null, reason: "vendor_and_collection_mismatch" };
  }

  // Rules 4 & 6: Selected variant must be in stock, same currency, and within price range
  const { variant, reason } = selectEligibleVariant(candidate, mainRef, config);
  if (!variant) {
    return { eligible: false, variant: null, reason };
  }

  return { eligible: true, variant, reason: null };
}

/**
 * Filters a list of candidate products to those eligible for the AI / fallback pool
 * (Rules 1-6, before cart exclusion).
 *
 * @param {object[]} candidates
 * @param {object} mainProduct
 * @param {object} config
 * @param {string | null} [selectedVariantId]
 * @returns {{ mainRef: object | null, eligible: Array<{ product: object, selectedVariant: object }>, rejected: Array<{ id: string, reason: string }> }}
 */
export function filterEligiblePool(
  candidates,
  mainProduct,
  config,
  selectedVariantId = null,
) {
  const mainRef = getMainProductReference(mainProduct, selectedVariantId);
  if (!mainRef) {
    return { mainRef: null, eligible: [], rejected: [] };
  }

  const eligible = [];
  const rejected = [];
  const seen = new Set();

  for (const candidate of candidates || []) {
    const normId = normalizeProductId(candidate?.id);
    if (!normId) {
      rejected.push({ id: String(candidate?.id ?? "unknown"), reason: "invalid_id" });
      continue;
    }
    if (seen.has(normId)) {
      rejected.push({ id: normId, reason: "duplicate_candidate" });
      continue;
    }
    seen.add(normId);

    const check = evaluateCandidateEligibility(candidate, mainProduct, mainRef, config);
    if (check.eligible && check.variant) {
      eligible.push({ product: candidate, selectedVariant: check.variant });
    } else {
      rejected.push({ id: normId, reason: check.reason || "ineligible" });
    }
  }

  return { mainRef, eligible, rejected };
}

/**
 * Formats a validated product + selected variant into the public recommendation DTO.
 *
 * @param {object} product
 * @param {object} variant
 * @returns {object}
 */
export function formatRecommendationProduct(product, variant) {
  const variantNumericId =
    extractNumericId(variant.numericId || variant.id) || String(variant.id);
  const currencyCode = String(
    variant.currencyCode || product.currencyCode || "",
  )
    .trim()
    .toUpperCase();

  return {
    id: normalizeProductId(product.id) || product.id,
    variantId: variantNumericId,
    title: product.title,
    handle: product.handle,
    url: `/products/${product.handle}`,
    image: product.image
      ? {
          url: product.image.url,
          alt: product.image.alt || product.title,
        }
      : null,
    price: {
      amount: formatPriceAmount(variant.price),
      currencyCode,
    },
    available: true,
  };
}

/**
 * Applies all 9 hard business rules in strict order to a ranked list of product IDs.
 *
 * @param {object} params
 * @param {string[]} params.rankedIds
 * @param {Map<string, object>} params.candidateMap - Trusted Shopify products keyed by canonical GID
 * @param {object} params.mainProduct
 * @param {string[]} [params.cartProductIds=[]]
 * @param {object} params.config
 * @param {string | null} [params.selectedVariantId=null]
 * @returns {{ products: object[], rejected: Array<{ id: string, reason: string }> }}
 */
export function applyHardRules({
  rankedIds,
  candidateMap,
  mainProduct,
  cartProductIds = [],
  config,
  selectedVariantId = null,
}) {
  const mainRef = getMainProductReference(mainProduct, selectedVariantId);
  if (!mainRef) {
    return { products: [], rejected: [{ id: mainProduct?.id || "main", reason: "invalid_main_product" }] };
  }

  const cartSet = new Set(
    (cartProductIds || []).map((id) => normalizeProductId(id)).filter(Boolean),
  );
  const seenIds = new Set();
  const products = [];
  const rejected = [];
  const limit = Math.min(config.recommendationLimit ?? 4, 4);

  for (const rawId of rankedIds || []) {
    if (products.length >= limit) {
      break;
    }

    // Rule 1: Must exist in trusted Shopify data
    const normId = normalizeProductId(rawId);
    if (!normId || !candidateMap.has(normId)) {
      rejected.push({ id: String(rawId), reason: "not_in_trusted_data" });
      continue;
    }

    // Rule 8: No duplicate products / recommendation IDs
    if (seenIds.has(normId)) {
      rejected.push({ id: normId, reason: "duplicate_recommendation" });
      continue;
    }

    const candidate = candidateMap.get(normId);

    // Rules 2, 3, 4, 5, 6
    const check = evaluateCandidateEligibility(candidate, mainProduct, mainRef, config);
    if (!check.eligible || !check.variant) {
      rejected.push({ id: normId, reason: check.reason || "ineligible" });
      continue;
    }

    // Rule 7: Must not already exist in customer's cart
    if (cartSet.has(normId)) {
      rejected.push({ id: normId, reason: "already_in_cart" });
      continue;
    }

    seenIds.add(normId);
    products.push(formatRecommendationProduct(candidate, check.variant));
  }

  return { products, rejected };
}

