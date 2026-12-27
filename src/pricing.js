/**
 * Pricing / identity constants shared by the Actor runtime, tests and docs.
 *
 * Apify Pay-Per-Event (PPE) pricing is configured in Apify Console
 * (Publishing > Monetization). This file documents the intended setup and is
 * the single source of truth for the event name used in `Actor.charge()`.
 */

export const ACTOR_NAME = 'shopify-woocommerce-catalog-auditor';
export const ACTOR_TITLE = 'Shopify & WooCommerce Catalog Auditor — Product Data Quality, SEO & Price Monitor';
export const ACTOR_VERSION = '0.1.0';

/** User-Agent product token. Also used to match robots.txt groups. */
export const BOT_NAME = 'CatalogAuditBot';
export const BOT_VERSION = '1.1';
export const BOT_USER_AGENT = `${BOT_NAME}/${BOT_VERSION} (+https://apify.com/feedtools-kr/${ACTOR_NAME})`;

/**
 * Primary PPE event. Charged once per store whose public catalog (Shopify
 * `/products.json` or WooCommerce Store API) was actually read and scored.
 * Stores that are unreachable, robots-disallowed, or not a Shopify/WooCommerce
 * catalog are NOT charged.
 */
export const STORE_AUDITED_EVENT = 'store-audited';
export const STORE_AUDITED_PRICE_USD = 0.004;

/**
 * Suggested free tier: users on the Apify FREE plan (APIFY_USER_IS_PAYING !== '1')
 * get the first 25 `store-audited` events of each run free.
 */
export const FREE_TIER_EVENTS_PER_RUN = 25;

/**
 * Recommended monetization configuration (see docs/MONETIZATION.md).
 * This object is NOT read by Apify automatically; it is a checklist for the
 * Console setup so the numbers in code, README and Console stay in sync.
 */
export const PRICING_PLAN = Object.freeze({
  pricingModel: 'PAY_PER_EVENT',
  primaryEvent: STORE_AUDITED_EVENT,
  events: [
    {
      name: STORE_AUDITED_EVENT,
      title: 'Store audited',
      description:
        'One Shopify or WooCommerce store catalog audited: product data quality checks (descriptions, images, alt text, SKU, prices, duplicates), storefront SEO & policy checks, 0-100 Catalog Health Score, prioritized fixes and price/stock change detection. Unsupported, robots-disallowed or unreachable stores are free.',
      priceUsd: STORE_AUDITED_PRICE_USD,
      tierPricesUsd: { FREE: STORE_AUDITED_PRICE_USD, BRONZE: STORE_AUDITED_PRICE_USD, SILVER: 0.0036, GOLD: 0.0032 },
    },
  ],
  syntheticEvents: {
    'apify-actor-start': 'Recommended: keep enabled (covers cold-start compute).',
    'apify-default-dataset-item': 'Remove or disable — results are already paid for via store-audited.',
  },
  freeTierEventsPerRun: FREE_TIER_EVENTS_PER_RUN,
  minimalMaxTotalChargeUsd: 0.02,
  passPlatformCostsToUsers: false,
  example: '1,000 stores = 1,000 x $0.004 = $4.00 (creator keeps 80% minus platform usage)',
});
