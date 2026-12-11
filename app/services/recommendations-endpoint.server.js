import { z } from "zod";
import { getConfig } from "./config.server.js";
import { getRecommendations } from "./recommendations.server.js";
import { normalizeProductId, normalizeVariantId } from "./rules.server.js";
import { defaultRateLimiter } from "./rate-limit.server.js";

const MAX_PARAM_LENGTH = 2000;
const MAX_CART_IDS = 50;

const querySchema = z.object({
  productId: z.string().trim().min(1).max(128),
  cartProductIds: z.string().max(MAX_PARAM_LENGTH).optional(),
  variantId: z.string().trim().max(128).optional(),
});

const NO_CACHE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...NO_CACHE_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Core App Proxy request handler for /api/recommendations.
 * Lives in a .server.js module so React Router client builds never bundle server code.
 *
 * @param {object} params
 * @param {Request} params.request
 * @param {Function} params.authenticateProxy
 * @param {object} [params.config]
 * @param {import("./rate-limit.server.js").RateLimiter} [params.rateLimiter]
 * @param {Function} [params.recommendationFn]
 * @returns {Promise<Response>}
 */
export async function handleRecommendationsRequest({
  request,
  authenticateProxy,
  config = getConfig(),
  rateLimiter = defaultRateLimiter,
  recommendationFn = getRecommendations,
}) {
  if (request.method !== "GET") {
    return jsonResponse({ success: false, error: "Method not allowed" }, 405);
  }

  let authContext;
  try {
    authContext = await authenticateProxy(request);
  } catch (err) {
    if (err instanceof Response) {
      return jsonResponse(
        { success: false, error: "Unauthorized proxy request" },
        err.status >= 400 && err.status < 500 ? err.status : 401,
      );
    }
    return jsonResponse(
      { success: false, error: "Unauthorized proxy request" },
      401,
    );
  }

  const { session, admin } = authContext || {};
  const verifiedShop = String(session?.shop ?? "").trim().toLowerCase();

  if (!verifiedShop || !admin) {
    return jsonResponse(
      { success: false, error: "Unauthorized store session" },
      401,
    );
  }

  if (verifiedShop !== config.allowedShop) {
    return jsonResponse(
      { success: false, error: "Store is not authorized" },
      403,
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rateCheck = rateLimiter.consume(`${verifiedShop}:${clientIp}`);
  if (!rateCheck.allowed) {
    return jsonResponse(
      { success: false, error: "Too many requests" },
      429,
      { "Retry-After": String(rateCheck.retryAfterSeconds) },
    );
  }

  const url = new URL(request.url);
  if (url.search.length > 4096) {
    return jsonResponse(
      { success: false, error: "Request query exceeds maximum size" },
      400,
    );
  }

  const parsedQuery = querySchema.safeParse({
    productId: url.searchParams.get("productId") ?? "",
    cartProductIds: url.searchParams.get("cartProductIds") ?? undefined,
    variantId: url.searchParams.get("variantId") ?? undefined,
  });

  if (!parsedQuery.success) {
    return jsonResponse(
      { success: false, error: "Invalid request parameters" },
      400,
    );
  }

  const mainProductId = normalizeProductId(parsedQuery.data.productId);
  if (!mainProductId) {
    return jsonResponse(
      { success: false, error: "Invalid productId" },
      400,
    );
  }

  let selectedVariantId = null;
  if (parsedQuery.data.variantId) {
    selectedVariantId = normalizeVariantId(parsedQuery.data.variantId);
    if (!selectedVariantId) {
      return jsonResponse(
        { success: false, error: "Invalid variantId" },
        400,
      );
    }
  }

  const rawCartItems = parsedQuery.data.cartProductIds
    ? parsedQuery.data.cartProductIds
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
    : [];

  if (rawCartItems.length > MAX_CART_IDS) {
    return jsonResponse(
      { success: false, error: "Too many cartProductIds" },
      400,
    );
  }

  const dedupedCartIds = [];
  const seenCartIds = new Set();
  for (const rawCartId of rawCartItems) {
    const normCartId = normalizeProductId(rawCartId);
    if (!normCartId) {
      return jsonResponse(
        { success: false, error: "Invalid cartProductIds entry" },
        400,
      );
    }
    if (!seenCartIds.has(normCartId)) {
      seenCartIds.add(normCartId);
      dedupedCartIds.push(normCartId);
    }
  }

  try {
    const result = await recommendationFn({
      shop: verifiedShop,
      mainProductId,
      cartProductIds: dedupedCartIds,
      selectedVariantId,
      admin,
      config,
    });

    return jsonResponse({
      success: true,
      source: result.source,
      products: result.products,
    });
  } catch {
    return jsonResponse(
      { success: false, error: "Unable to load recommendations" },
      502,
    );
  }
}

