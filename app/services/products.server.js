import { extractNumericId, normalizeProductId } from "./rules.server.js";

const MAIN_PRODUCT_QUERY = `#graphql
  query CompleteTheLookMainProduct($id: ID!) {
    shop {
      currencyCode
    }
    product(id: $id) {
      id
      title
      handle
      productType
      vendor
      tags
      status
      publishedAt
      resourcePublicationsV2(first: 10, onlyPublished: true) {
        nodes {
          isPublished
          publication {
            id
            name
          }
        }
      }
      featuredMedia {
        preview {
          image {
            url
            altText
          }
        }
      }
      collections(first: 10) {
        nodes {
          id
          handle
          title
        }
      }
      variants(first: 20) {
        nodes {
          id
          title
          price
          inventoryQuantity
          availableForSale
        }
      }
    }
  }
`;

const CANDIDATE_PRODUCTS_QUERY = `#graphql
  query CompleteTheLookCandidates($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        title
        handle
        productType
        vendor
        tags
        status
        publishedAt
        resourcePublicationsV2(first: 10, onlyPublished: true) {
          nodes {
            isPublished
            publication {
              id
              name
            }
          }
        }
        featuredMedia {
          preview {
            image {
              url
              altText
            }
          }
        }
        collections(first: 10) {
          nodes {
            id
            handle
            title
          }
        }
        variants(first: 20) {
          nodes {
            id
            title
            price
            inventoryQuantity
            availableForSale
          }
        }
      }
    }
  }
`;

/**
 * Determines whether a Shopify GraphQL Product node is published to the Online Store.
 *
 * @param {object} node
 * @returns {boolean}
 */
function isPublishedToOnlineStore(node) {
  const pubNodes = node?.resourcePublicationsV2?.nodes;
  if (Array.isArray(pubNodes)) {
    return pubNodes.some(
      (pub) =>
        pub?.isPublished === true &&
        String(pub?.publication?.name ?? "")
          .toLowerCase()
          .includes("online store"),
    );
  }
  return Boolean(node?.publishedAt);
}

/**
 * Normalizes a Shopify Admin GraphQL product node into the internal product shape.
 *
 * @param {object} node
 * @param {string} storeCurrencyCode
 * @returns {object | null}
 */
export function normalizeShopifyProduct(node, storeCurrencyCode) {
  if (!node || !node.id) return null;

  const currencyCode = String(storeCurrencyCode || "").trim().toUpperCase();
  const imageNode = node?.featuredMedia?.preview?.image || node?.featuredImage || null;

  const variants = (node?.variants?.nodes || []).map((v) => ({
    id: v.id,
    numericId: extractNumericId(v.id),
    title: v.title || "Default Title",
    price: String(v.price ?? "0.00"),
    currencyCode,
    inventoryQuantity:
      typeof v.inventoryQuantity === "number" ? v.inventoryQuantity : null,
    availableForSale: Boolean(v.availableForSale),
  }));

  return {
    id: normalizeProductId(node.id) || node.id,
    title: node.title || "",
    handle: node.handle || "",
    productType: node.productType || "",
    vendor: node.vendor || "",
    tags: Array.isArray(node.tags) ? node.tags : [],
    collections: (node?.collections?.nodes || []).map((c) => ({
      id: c.id,
      handle: c.handle || "",
      title: c.title || "",
    })),
    status: String(node.status || "").toUpperCase(),
    publishedToOnlineStore: isPublishedToOnlineStore(node),
    image: imageNode?.url
      ? {
          url: imageNode.url,
          alt: imageNode.altText || node.title || "",
        }
      : null,
    currencyCode,
    variants,
  };
}

/**
 * Fetches the main product and a bounded pool of active candidate products from
 * Shopify Admin GraphQL.
 *
 * @param {object} params
 * @param {{ graphql: (query: string, options?: { variables?: Record<string, any> }) => Promise<Response> }} params.admin
 * @param {string} params.mainProductId
 * @param {number} [params.maxCandidates=30]
 * @param {number} [params.maxPages=3]
 * @returns {Promise<{ mainProduct: object | null, candidates: object[], currencyCode: string | null }>}
 */
export async function fetchProductsForRecommendation({
  admin,
  mainProductId,
  maxCandidates = 30,
  maxPages = 3,
  sampleProductTag = "ctl-sample-demo",
}) {
  const normalizedMainId = normalizeProductId(mainProductId);
  if (!normalizedMainId) {
    throw new Error("Invalid main product ID");
  }

  const mainResp = await admin.graphql(MAIN_PRODUCT_QUERY, {
    variables: { id: normalizedMainId },
  });
  const mainJson = await mainResp.json();

  if (Array.isArray(mainJson?.errors) && mainJson.errors.length > 0) {
    throw new Error("Shopify GraphQL error fetching main product");
  }

  const storeCurrencyCode = mainJson?.data?.shop?.currencyCode || "";
  const rawMain = mainJson?.data?.product || null;
  if (!rawMain) {
    return {
      mainProduct: null,
      candidates: [],
      currencyCode: storeCurrencyCode || null,
    };
  }

  const mainProduct = normalizeShopifyProduct(rawMain, storeCurrencyCode);

  const candidates = [];
  let hasNextPage = true;
  let after = null;
  let pageCount = 0;
  const boundedLimit = Math.max(1, Math.min(maxCandidates, 100));

  const candidateSearchQuery = sampleProductTag
    ? `status:active tag:${sampleProductTag}`
    : "status:active";

  while (hasNextPage && candidates.length < boundedLimit && pageCount < maxPages) {
    const remaining = boundedLimit - candidates.length;
    const first = Math.min(remaining, 50);

    const candResp = await admin.graphql(CANDIDATE_PRODUCTS_QUERY, {
      variables: {
        first,
        after,
        query: candidateSearchQuery,
      },
    });
    const candJson = await candResp.json();

    if (Array.isArray(candJson?.errors) && candJson.errors.length > 0) {
      throw new Error("Shopify GraphQL error fetching candidate products");
    }

    const connection = candJson?.data?.products;
    const nodes = Array.isArray(connection?.nodes) ? connection.nodes : [];

    for (const node of nodes) {
      const normalized = normalizeShopifyProduct(node, storeCurrencyCode);
      if (normalized && normalized.id !== normalizedMainId) {
        candidates.push(normalized);
      }
      if (candidates.length >= boundedLimit) {
        break;
      }
    }

    hasNextPage = Boolean(connection?.pageInfo?.hasNextPage);
    after = connection?.pageInfo?.endCursor || null;
    pageCount += 1;
  }

  return {
    mainProduct,
    candidates,
    currencyCode: storeCurrencyCode || null,
  };
}

