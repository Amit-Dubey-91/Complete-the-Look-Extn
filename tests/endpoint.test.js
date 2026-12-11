import { describe, it, expect, vi } from "vitest";
import { handleRecommendationsRequest } from "../app/services/recommendations-endpoint.server.js";
import { getConfig } from "../app/services/config.server.js";
import { RateLimiter } from "../app/services/rate-limit.server.js";

const config = getConfig({
  ALLOWED_SHOP: "plus-store-123476.myshopify.com",
});

function makeAuthOk(shop = "plus-store-123476.myshopify.com") {
  return vi.fn().mockResolvedValue({
    session: { shop },
    admin: { graphql: vi.fn() },
  });
}

describe("App Proxy /api/recommendations endpoint security", () => {
  it("36. rejects invalid productId with 400 safe JSON", async () => {
    const req = new Request(
      "https://example.com/api/recommendations?productId=not-a-valid-id",
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter: new RateLimiter(),
    });

    expect(resp.status).toBe(400);
    const body = await resp.json();
    expect(body).toEqual({ success: false, error: "Invalid productId" });
  });

  it("37. rejects unauthorized store requests with 403", async () => {
    const req = new Request(
      "https://example.com/api/recommendations?productId=1001&shop=plus-store-123476.myshopify.com",
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: makeAuthOk("evil-other-store.myshopify.com"),
      config,
      rateLimiter: new RateLimiter(),
    });

    expect(resp.status).toBe(403);
    const body = await resp.json();
    expect(body.success).toBe(false);
  });

  it("38. rejects unauthenticated proxy requests with 401", async () => {
    const req = new Request(
      "https://example.com/api/recommendations?productId=1001",
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: vi
        .fn()
        .mockRejectedValue(new Response("Unauthorized", { status: 401 })),
      config,
      rateLimiter: new RateLimiter(),
    });

    expect(resp.status).toBe(401);
    const body = await resp.json();
    expect(body.success).toBe(false);
  });

  it("39. rejects excessively large input with 400", async () => {
    const hugeCart = Array.from({ length: 60 }, (_, i) => String(1000 + i)).join(",");
    const req = new Request(
      `https://example.com/api/recommendations?productId=1001&cartProductIds=${hugeCart}`,
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter: new RateLimiter(),
    });

    expect(resp.status).toBe(400);
    const body = await resp.json();
    expect(body.success).toBe(false);
  });

  it("40. returns safe 502 response without stack traces on Shopify API failure", async () => {
    const req = new Request(
      "https://example.com/api/recommendations?productId=1001",
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter: new RateLimiter(),
      recommendationFn: vi
        .fn()
        .mockRejectedValue(new Error("Internal GraphQL token secret_xyz failed")),
    });

    expect(resp.status).toBe(502);
    const text = await resp.text();
    expect(text).not.toContain("secret_xyz");
    expect(JSON.parse(text)).toEqual({
      success: false,
      error: "Unable to load recommendations",
    });
  });

  it("deduplicates cartProductIds and sets private no-store cache headers", async () => {
    const recommendationFn = vi.fn().mockResolvedValue({
      success: true,
      source: "fallback",
      products: [],
    });
    const req = new Request(
      "https://example.com/api/recommendations?productId=1001&cartProductIds=1002,gid://shopify/Product/1002,1003",
    );
    const resp = await handleRecommendationsRequest({
      request: req,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter: new RateLimiter(),
      recommendationFn,
    });

    expect(resp.status).toBe(200);
    expect(resp.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(recommendationFn).toHaveBeenCalledWith(
      expect.objectContaining({
        mainProductId: "gid://shopify/Product/1001",
        cartProductIds: [
          "gid://shopify/Product/1002",
          "gid://shopify/Product/1003",
        ],
      }),
    );
  });

  it("enforces rate limiting with 429", async () => {
    const rateLimiter = new RateLimiter({ windowMs: 60_000, maxRequests: 1 });
    const recommendationFn = vi.fn().mockResolvedValue({
      success: true,
      source: "fallback",
      products: [],
    });

    const req1 = new Request("https://example.com/api/recommendations?productId=1001");
    const r1 = await handleRecommendationsRequest({
      request: req1,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter,
      recommendationFn,
    });
    expect(r1.status).toBe(200);

    const req2 = new Request("https://example.com/api/recommendations?productId=1001");
    const r2 = await handleRecommendationsRequest({
      request: req2,
      authenticateProxy: makeAuthOk(),
      config,
      rateLimiter,
      recommendationFn,
    });
    expect(r2.status).toBe(429);
  });
});
