# Complete the Look Recommender (Shopify AI + Rules + Fallback)

A Shopify full-stack React Router application and Theme App Extension that renders complementary "Complete the Look" product recommendations on Shopify product detail pages. It combines **Anthropic AI ranking**, **9 strict hard business rules**, and a **deterministic rule-based fallback** so the storefront always works reliably—even when AI is disabled, unavailable, times out, hits its daily budget, or returns invalid output.

---

## Architecture & Request Flow

1. **Storefront Block (`extensions/complete-the-look-theme/blocks/complete-the-look.liquid`)**:
   - Reads the current product ID, selected/first available variant ID, and locale-aware Shopify routes from data attributes.
   - Renders skeleton loading cards while fetching the customer's cart via `/cart.js`.
   - Calls the Shopify App Proxy endpoint:
     `GET /apps/complete-the-look?productId=PRODUCT_ID&cartProductIds=ID1,ID2&variantId=VARIANT_ID`
2. **Shopify App Proxy (`/api/recommendations` -> `app/routes/api.recommendations.jsx`)**:
   - Verifies Shopify HMAC signature via `authenticate.public.appProxy(request)`.
   - Validates `session.shop` against `ALLOWED_SHOP` (`plus-store-123476.myshopify.com`).
   - Enforces per-shop rate limiting and Zod query validation.
   - Sets `Cache-Control: private, no-store, max-age=0` on cart-dependent responses.
3. **Product Fetching (`app/services/products.server.js`)**:
   - Queries Shopify Admin GraphQL (`ApiVersion.July26`) for the main product, store currency, and a bounded pool of active candidate products using cursor-based pagination.
4. **Hard Rules & Eligibility (`app/services/rules.server.js`)**:
   - Filters candidates by status, Online Store publication, vendor/allowed collection, stock, currency match, and 50%–150% price band before AI ranking.
5. **AI Ranking + Cache + Fallback (`app/services/anthropic.server.js`, `cache.server.js`, `fallback.server.js`, `recommendations.server.js`)**:
   - When `AI_ENABLED=true`, checks the bounded in-memory cache (shared per product context, excluding cart contents).
   - Uses single-flight deduplication and a daily AI request cap (`AI_MAX_REQUESTS_PER_DAY=50`).
   - Invokes Anthropic Messages API with forced tool use (`submit_recommendations`), `maxRetries: 0`, and `AbortController` timeout.
   - Reapplies all 9 hard business rules to AI or fallback IDs against live Shopify data and customer cart, supplementing with deterministic fallback if fewer than 4 valid products remain.
6. **Operational & Cost Logging (`app/services/cost.server.js`)**:
   - Logs structured JSON metrics (`HIT`/`MISS`/`EXPIRED`/`BYPASS`, token counts, estimated USD cost, fallback reasons) without exposing secrets or PII.

---

## Installation

```bash
cd complete-the-look-recommender
npm install
```

---

## Environment Configuration

Copy `.env.example` to `.env` and review the defaults:

```env
AI_ENABLED=false
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=
AI_MAX_TOKENS=512
AI_TIMEOUT_MS=5000
AI_MAX_REQUESTS_PER_DAY=50
CACHE_TTL_HOURS=24
AI_MAX_CANDIDATES=30
RECOMMENDATION_LIMIT=4
PRICE_MIN_MULTIPLIER=0.5
PRICE_MAX_MULTIPLIER=1.5
ALLOWED_COLLECTION_HANDLES=complete-the-look-demo
SAMPLE_PRODUCT_TAG=ctl-sample-demo
ALLOWED_SHOP=plus-store-123476.myshopify.com
ANTHROPIC_INPUT_COST_PER_MILLION=
ANTHROPIC_OUTPUT_COST_PER_MILLION=
```

### Setting `ANTHROPIC_MODEL` and Token Pricing

- **Model ID**: Consult the official Anthropic Models documentation at `https://docs.anthropic.com/en/docs/about-claude/models/overview` and set `ANTHROPIC_MODEL` to a valid model ID.
- **Pricing**: Consult the official Anthropic Pricing page at `https://docs.anthropic.com/en/docs/about-claude/pricing` and set `ANTHROPIC_INPUT_COST_PER_MILLION` and `ANTHROPIC_OUTPUT_COST_PER_MILLION` (USD per 1M tokens).
- If pricing is omitted, cost logs report `"unavailable"` rather than fabricating a zero cost.
- If `AI_ENABLED=false` or credentials are missing, the app operates in deterministic fallback mode.

---

## Shopify Access Scopes & App Proxy

Configured in `shopify.app.toml`:

- **Scopes**: `write_products,read_products,write_metaobjects,write_metaobject_definitions,read_inventory,read_publications,write_app_proxy`
  - Existing template scopes (`write_products`, `write_metaobjects`, `write_metaobject_definitions`) are preserved.
  - `read_products`, `read_inventory`, `read_publications`, and `write_app_proxy` are declared for product/inventory/publication queries and App Proxy registration.
- **App Proxy**:
  ```toml
  [app_proxy]
  url = "/api/recommendations"
  subpath = "complete-the-look"
  prefix = "apps"
  ```

---

## Sample Product Setup

A Shopify-compatible CSV is provided at `tests/fixtures/sample-products.csv`.

1. **Import or create** the 10 sample products in `plus-store-123476.myshopify.com` (consistent store currency, active, published to Online Store, inventory tracked):
   - Classic Casual Shirt (Shirt, 2000, StyleCo, qty 20)
   - Casual Chinos (Pants, 2500, StyleCo, qty 15)
   - Leather Belt (Belt, 1200, StyleCo, qty 10)
   - White Sneakers (Shoes, 2800, StyleCo, qty 12)
   - Classic Watch (Watch, 1800, StyleCo, qty 8)
   - Casual Sunglasses (Sunglasses, 1500, StyleCo, qty 10)
   - Cotton Cap (Cap, 1100, StyleCo, qty 0)
   - Luxury Jacket (Jacket, 5000, StyleCo, qty 10)
   - Basic Socks (Socks, 300, StyleCo, qty 20)
   - Sports Shoes (Shoes, 2500, OtherBrand, qty 10)
2. **Create Collection**:
   - Title: `Complete the Look - Demo`
   - Handle: `complete-the-look-demo`
   - Add all sample products **except** `Sports Shoes` to this collection.

---

## Hard Business Rule Order

Every recommendation is validated against all 9 rules in order:

1. Product and selected variant must exist in trusted Shopify data.
2. Product must be `ACTIVE` and published to the Online Store.
3. Product must not be the main product.
4. Selected variant must be in stock and purchasable (`availableForSale === true` and `inventoryQuantity > 0`).
5. Product must share the main product's vendor OR belong to an allowed collection (`ALLOWED_COLLECTION_HANDLES`).
6. Selected variant price must be within 50%–150% (inclusive) of the main product reference price in the same currency.
7. Product must not already be in the customer's cart.
8. No duplicate products or duplicate recommendation IDs.
9. Maximum of 4 returned products.

*Main product reference price*: Uses the requested `variantId` if valid on the main product; otherwise uses the first in-stock variant (or first variant).

---

## AI Structured Output Strategy & Fallback Behavior

- **Structured Output**: Uses Anthropic Messages API with `tools` + forced `tool_choice` (`submit_recommendations`), validated via Zod and checked against the eligible candidate allowlist.
- **Fallback Triggers**: Activated automatically when AI is disabled, API key/model is missing, request times out, API errors occur, JSON/schema is invalid, all returned IDs are invented, or daily budget is exhausted. Partially valid AI lists (< 4 items) are supplemented with deterministic fallback candidates.

---

## Cache Design, Usage Limits & Cost Calculation

- **Cache Key**: `shop | mainProductId | variantId | referencePrice | currencyCode | aiModel | ruleConfigVersion` (cart contents excluded).
- **Bounded In-Memory Cache**: Up to 500 entries, 24h default TTL (`CACHE_TTL_HOURS`), LRU eviction, and single-flight deduplication for concurrent identical requests.
- **Daily AI Limit**: `AI_MAX_REQUESTS_PER_DAY=50` (counts every attempted AI call, including failures; resets on UTC date rollover).
- **Note**: In-memory cache and daily counters reset on server restart and are not shared across multiple backend instances.
- **Cost Formula**:
  `estimatedCostUsd = (inputTokens / 1,000,000) * inputRate + (outputTokens / 1,000,000) * outputRate`

---

## Automated Testing

All tests mock Shopify and Anthropic network calls (no paid AI calls or store mutations):

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

---

## Manual Shopify Testing Instructions

1. Import `tests/fixtures/sample-products.csv` in Shopify Admin on `plus-store-123476.myshopify.com` (or create the 10 products manually).
2. Create the `Complete the Look - Demo` collection with handle `complete-the-look-demo` and assign all products except `Sports Shoes`.
3. Verify inventory tracking and quantities (especially `Cotton Cap` = `0`).
4. Verify `.env` has `AI_ENABLED=false` and `ALLOWED_SHOP=plus-store-123476.myshopify.com`.
5. Run `npm run dev` (Shopify CLI) after reviewing security settings.
6. Install or update the app on `plus-store-123476.myshopify.com` to approve scopes (`read_inventory`, `read_publications`).
7. Verify the App Proxy configuration in Partner Dashboard / `shopify.app.toml` (`/apps/complete-the-look` -> `/api/recommendations`).
8. Open **Online Store > Themes > Customize** (Theme Editor).
9. Navigate to the **Default product** template and add the **Complete the Look** app block.
10. Open the **Classic Casual Shirt** product page on the storefront.
11. Confirm 4 eligible recommendations appear (Casual Chinos, White Sneakers, Leather Belt, Classic Watch).
12. Click **Add to Cart** on a recommended product.
13. Confirm the added product disappears and the next eligible item (`Casual Sunglasses`) fills the 4th slot.
14. Confirm `Cotton Cap` (OOS), `Luxury Jacket` (>150%), `Basic Socks` (<50%), and `Sports Shoes` (other vendor outside collection) never appear.
15. Add all remaining eligible items to the cart (or view a product with no eligible complements) to verify the empty state.
16. Confirm `AI_ENABLED=false` serves fallback recommendations with `cacheStatus: "BYPASS"`.
17. When ready with an approved budget, set `AI_ENABLED=true`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, and pricing env vars, then restart.
18. Reload **Classic Casual Shirt** and verify AI-ranked recommendations.
19. Inspect server logs for `cacheStatus: "MISS"` followed by `"HIT"` on reload, along with token counts and `estimatedCostUsd`.

---

## Security Considerations

- App Proxy HMAC verification via `authenticate.public.appProxy(request)`; unverified `shop` query params are ignored.
- Strict `ALLOWED_SHOP` enforcement (`plus-store-123476.myshopify.com`).
- No secrets in Liquid, frontend JS, API responses, or logs.
- XSS prevention: storefront JS uses `textContent` and `createElement` (never `innerHTML` with API data).
- `Cache-Control: private, no-store, max-age=0` prevents shared CDN caching of cart-filtered responses.

## Known Limitations

- In-memory cache, rate limiter, and daily AI usage counter reset on server restart and are per-instance only (use Redis/DB for multi-instance production).
- Storefront JS supports standard `/cart/add.js` and dispatches `complete-the-look:cart-updated`; theme-specific cart drawer auto-opening varies by theme.

## Short Demo Script

1. Open **Classic Casual Shirt** (₹2,000) with `AI_ENABLED=false` -> show 4 deterministic complementary items within ₹1,000–₹3,000.
2. Click **Add to Cart** on **Casual Chinos** -> show instant cart addition and automatic refresh excluding Chinos.
3. Enable `AI_ENABLED=true` -> show first request (`MISS` + token/cost log) and second request (`HIT` + `$0` cost).
