import { getMainProductReference, normalizeProductId, toMinorUnits } from "./rules.server.js";

/**
 * Deterministic complementary product type mappings (lowercased).
 * Higher position in the array indicates stronger complementarity.
 */
const COMPLEMENTARY_TYPES = new Map([
  ["shirt", ["pants", "shoes", "belt", "watch", "sunglasses", "jacket", "cap", "socks"]],
  ["pants", ["shirt", "shoes", "belt", "watch", "sunglasses", "jacket", "socks"]],
  ["dress", ["shoes", "bag", "accessories", "watch", "sunglasses", "jacket"]],
  ["shoes", ["pants", "shirt", "socks", "belt", "watch", "cap"]],
  ["belt", ["pants", "shirt", "shoes", "watch"]],
  ["watch", ["shirt", "pants", "shoes", "sunglasses", "belt"]],
  ["sunglasses", ["shirt", "pants", "shoes", "watch", "cap"]],
  ["jacket", ["shirt", "pants", "shoes", "belt", "sunglasses"]],
  ["cap", ["shirt", "pants", "shoes", "sunglasses"]],
  ["socks", ["shoes", "pants", "shirt"]],
]);

/**
 * Computes a deterministic complementarity score for an eligible candidate.
 *
 * @param {object} candidate
 * @param {object} selectedVariant
 * @param {object} mainProduct
 * @param {{ minorUnits: number } | null} mainRef
 * @returns {number}
 */
export function scoreCandidate(candidate, selectedVariant, mainProduct, mainRef) {
  let score = 0;

  const mainType = String(mainProduct?.productType ?? "").trim().toLowerCase();
  const candType = String(candidate?.productType ?? "").trim().toLowerCase();

  // 1. Complementary product type mapping (strongest signal)
  if (mainType && candType) {
    if (mainType === candType) {
      // Substitutes are penalized relative to complements
      score -= 50;
    } else {
      const complements = COMPLEMENTARY_TYPES.get(mainType);
      if (complements) {
        const idx = complements.indexOf(candType);
        if (idx !== -1) {
          score += 100 - idx * 8;
        }
      } else {
        // Different product type when mainType is unmapped still gets a modest complement bonus
        score += 30;
      }
    }
  }

  // 2. Shared collections
  const mainCollections = new Set(
    (mainProduct?.collections || [])
      .map((c) => String(c?.handle ?? "").trim().toLowerCase())
      .filter(Boolean),
  );
  const candCollections = (candidate?.collections || [])
    .map((c) => String(c?.handle ?? "").trim().toLowerCase())
    .filter(Boolean);
  let sharedCollectionCount = 0;
  for (const handle of candCollections) {
    if (mainCollections.has(handle)) {
      sharedCollectionCount += 1;
    }
  }
  score += Math.min(sharedCollectionCount, 3) * 15;

  // 3. Shared tags
  const mainTags = new Set(
    (mainProduct?.tags || [])
      .map((t) => String(t).trim().toLowerCase())
      .filter(Boolean),
  );
  const candTags = (candidate?.tags || [])
    .map((t) => String(t).trim().toLowerCase())
    .filter(Boolean);
  let sharedTagCount = 0;
  for (const tag of candTags) {
    if (mainTags.has(tag)) {
      sharedTagCount += 1;
    }
  }
  score += Math.min(sharedTagCount, 5) * 5;

  // 4. Same vendor relationship
  const mainVendor = String(mainProduct?.vendor ?? "").trim().toLowerCase();
  const candVendor = String(candidate?.vendor ?? "").trim().toLowerCase();
  if (mainVendor && candVendor && mainVendor === candVendor) {
    score += 20;
  }

  // 5. Price relevance: closer to main product price within the allowed band
  if (mainRef && mainRef.minorUnits > 0 && selectedVariant) {
    const candMinor = toMinorUnits(selectedVariant.price);
    if (candMinor !== null) {
      const ratioDiff = Math.abs(candMinor - mainRef.minorUnits) / mainRef.minorUnits;
      // Up to +15 points when price is very close, 0 when far
      score += Math.max(0, Math.round((1 - Math.min(ratioDiff, 1)) * 15));
    }
  }

  return score;
}

/**
 * Deterministically ranks eligible candidates for rule-based fallback.
 *
 * @param {Array<{ product: object, selectedVariant: object }>} eligibleEntries
 * @param {object} mainProduct
 * @param {string | null} [selectedVariantId=null]
 * @returns {string[]} Ranked canonical product GIDs
 */
export function rankFallbackCandidates(
  eligibleEntries,
  mainProduct,
  selectedVariantId = null,
) {
  if (!Array.isArray(eligibleEntries) || eligibleEntries.length === 0) {
    return [];
  }

  const mainRef = getMainProductReference(mainProduct, selectedVariantId);

  const scored = eligibleEntries.map((entry) => ({
    id: normalizeProductId(entry.product.id) || entry.product.id,
    title: String(entry.product.title ?? "").toLowerCase(),
    score: scoreCandidate(
      entry.product,
      entry.selectedVariant,
      mainProduct,
      mainRef,
    ),
  }));

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.id.localeCompare(b.id);
  });

  return scored.map((item) => item.id);
}

