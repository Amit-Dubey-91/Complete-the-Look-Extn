import { describe, it, expect, vi } from "vitest";
import { fetchProductsForRecommendation } from "../app/services/products.server.js";

function makeGraphqlNode(idNum, overrides = {}) {
  return {
    id: `gid://shopify/Product/${idNum}`,
    title: `Product ${idNum}`,
    handle: `product-${idNum}`,
    productType: "Pants",
    vendor: "StyleCo",
    tags: ["ctl-sample-demo"],
    status: "ACTIVE",
    publishedAt: "2026-01-01T00:00:00Z",
    resourcePublicationsV2: {
      nodes: [
        {
          isPublished: true,
          publication: { id: "gid://shopify/Publication/1", name: "Online Store" },
        },
      ],
    },
    featuredMedia: {
      preview: {
        image: { url: `https://cdn.shopify.com/${idNum}.jpg`, altText: `Product ${idNum}` },
      },
    },
    collections: {
      nodes: [
        {
          id: "gid://shopify/Collection/1",
          handle: "complete-the-look-demo",
          title: "Complete the Look - Demo",
        },
      ],
    },
    variants: {
      nodes: [
        {
          id: `gid://shopify/ProductVariant/${idNum}01`,
          title: "Default Title",
          price: "2500.00",
          inventoryQuantity: 10,
          availableForSale: true,
        },
      ],
    },
    ...overrides,
  };
}

describe("Shopify GraphQL product fetcher", () => {
  it("restricts candidate query to active sample-tagged products and paginates with cursor", async () => {
    const graphql = vi
      .fn()
      // 1. Main product query
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              shop: { currencyCode: "INR" },
              product: makeGraphqlNode(1001, { productType: "Shirt" }),
            },
          }),
        ),
      )
      // 2. Page 1 of candidates
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              products: {
                pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
                nodes: [makeGraphqlNode(1001), makeGraphqlNode(1002)],
              },
            },
          }),
        ),
      )
      // 3. Page 2 of candidates
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              products: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [makeGraphqlNode(1003)],
              },
            },
          }),
        ),
      );

    const res = await fetchProductsForRecommendation({
      admin: { graphql },
      mainProductId: "1001",
      maxCandidates: 30,
      sampleProductTag: "ctl-sample-demo",
    });

    expect(graphql).toHaveBeenCalledTimes(3);
    expect(graphql.mock.calls[1][1].variables.query).toBe(
      "status:active tag:ctl-sample-demo",
    );
    expect(graphql.mock.calls[2][1].variables.after).toBe("cursor-1");
    expect(res.mainProduct.id).toBe("gid://shopify/Product/1001");
    expect(res.candidates.map((c) => c.id)).toEqual([
      "gid://shopify/Product/1002",
      "gid://shopify/Product/1003",
    ]);
  });
});

