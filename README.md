# Shopify & WooCommerce Catalog Auditor — Product Data Quality, SEO & Price Monitor

[![▶ Try for free on Apify](https://img.shields.io/badge/%E2%96%B6%20Try%20for%20free%20on%20Apify-2f7d32?style=for-the-badge&logo=apify&logoColor=white)](https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor)
[![Price — $0.004/store](https://img.shields.io/badge/price-%240.004%2Fstore-blue?style=flat-square)](https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor)
[![Free plan — first 25 stores free](https://img.shields.io/badge/free%20plan-first%2025%20stores%20free-brightgreen?style=flat-square)](https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor)

**▶ Try for free on Apify: https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor** — first 25 audited stores free for Apify free-plan users, then **$0.004/store**. The demo is prefilled with `allbirds.com` and `demo.woostify.com`.

## Related Tools (by FeedTools)

- **[Product Feed Validator & Auto-Fix (Google Merchant / Meta)](https://apify.com/feedtools-kr/product-feed-validator)** — validate CSV/TSV/JSON product feeds against 34 Google Merchant Center / Meta rules and auto-fix safe formatting errors. Also on [RapidAPI](https://rapidapi.com/seongmoon1218/api/product-feed-validator1).
- **[Local Business Website Audit + Contact & Social Lead Qualifier](https://apify.com/feedtools-kr/local-business-website-audit)** — audit local business websites for SEO, mobile, security and contactability, with a 0–100 lead score.
- **[Shopify & WooCommerce Catalog Auditor](https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor)** — this Actor: product data quality, storefront SEO, policies, structured data and price/stock change monitoring.

**Published demo tasks:** [Allbirds Shopify catalog](https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor/examples/allbirds-shopify-catalog-health-demo) · [Audit example.com](https://apify.com/feedtools-kr/local-business-website-audit/examples/audit-example-com-free-lead-seo-demo) · [4-product Google Merchant feed](https://apify.com/feedtools-kr/product-feed-validator/examples/google-merchant-center-4-product-demo-validation)

Audit **Shopify** and **WooCommerce** store catalogs from the public feeds every storefront already exposes — no login, no admin API keys, no proxies, no browser.

Give it a list of store URLs (bare domains, homepages, or the folder where WooCommerce is installed). For each store you get:

- **Catalog data quality audit** — missing or thin descriptions, products without images, images without alt text, missing or duplicate SKUs, zero prices, invalid compare-at prices, duplicate titles, missing product type/category, over-long titles
- **0–100 Catalog Health Score** with a transparent breakdown (data quality 70 + storefront SEO 20 + trust/policies 10) and letter grade
- **Ranked issues with plain-English fixes** and the exact number/share of products affected
- **Storefront checks** — HTTPS, title, meta description, canonical, Open Graph image, XML sitemap, policy links (refund, shipping, privacy, terms, contact)
- **Sampled product page check** — schema.org `Product` JSON-LD completeness (name, image, offers/price/currency/availability, identifier, brand), H1 count and `<img>` alt text
- **Change detection between runs** — new products, removed products, price changes and stock changes since the last run (great on an Apify schedule for competitor price/stock monitoring)
- **Price & stock summary** — min / max / median price, share on sale, share out of stock

No Google scraping, no LinkedIn, no Email collection, no paid third-party API keys. Every request goes through an SSRF guard (private/loopback/metadata IPs blocked, including after redirects), a 15-second timeout, a response size cap and `robots.txt` is respected by default.

---

## Who is it for

- **E-commerce agencies & freelancers** — audit prospect stores in bulk and open the conversation with real numbers ("38% of your products have no SKU, 100% of images have empty alt text")
- **Store owners** — find every product with a weak description, missing image or wrong price, then fix them in priority order
- **SEO consultants** — catalog health check before a full SEO audit (Product structured data, duplicate titles, thin content)
- **Competitor / price monitoring** — schedule the Actor and get new products, price changes and stock changes every run

Works for Shopify (`/products.json`, `/meta.json`) and WooCommerce (Store API `/wp-json/wc/store/v1/products`, with `?rest_route=` fallback).

---

## Input

| Field | Default | Description |
| --- | --- | --- |
| `storeUrls` | — (required) | Store addresses: bare domain (`allbirds.com`), homepage URL, or store folder URL (`example.com/shop`). Array of strings or `{ "url": "..." }` objects. Two real stores are prefilled — one Shopify, one WooCommerce. |
| `maxProductsPerStore` | `500` | Maximum products read per store (1–5000). Larger stores are marked `productsTruncated: true`. |
| `sampleProductPages` | `1` | Product pages fetched per store for Product JSON-LD, H1 and `<img>` alt checks (0–3). |
| `thinDescriptionWords` | `30` | Products with fewer words than this are flagged as thin descriptions. |
| `checkStorefront` | `true` | Fetch homepage, robots.txt, sitemap and sample product pages. Turn off for catalog-only audits (faster, score = data quality only). |
| `trackChanges` | `true` | Save a catalog snapshot in a named key-value store and report new/removed products, price and stock changes on later runs. |
| `stateStoreName` | `catalog-auditor-state` | Name of the key-value store that holds the snapshots. |
| `respectRobotsTxt` | `true` | Skip catalog feeds / pages disallowed by the store's robots.txt (not charged when the catalog cannot be read). |
| `requestTimeoutSecs` | `15` | Per-request timeout (3–60 s). |
| `maxResponseKb` | `2048` | Response size cap before analysis (64–10240 KB). |
| `maxConcurrency` | `5` | Stores audited in parallel (1–20). Keep at 3–5 to stay polite. |

Example input (the prefilled example):

```json
{
  "storeUrls": [
    { "url": "https://www.allbirds.com" },
    { "url": "https://demo.woostify.com" }
  ],
  "maxProductsPerStore": 500,
  "sampleProductPages": 1,
  "thinDescriptionWords": 30,
  "checkStorefront": true,
  "trackChanges": true
}
```

---

## Output

One dataset item per store. Main fields:

| Field | Description |
| --- | --- |
| `storeUrl`, `finalUrl`, `domain` | The store as submitted and the normalized base URL audited |
| `platform` | `shopify` or `woocommerce` (detected automatically) |
| `auditStatus` | `audited` (charged) · `not_supported` (no public catalog / empty catalog — free) · `skipped` (robots.txt — free) · `error` (unreachable/blocked — free) |
| `productCount`, `variantCount`, `productsTruncated`, `pagesFetched` | Catalog size read |
| `catalogScore`, `catalogGrade` | 0–100 Catalog Health Score and letter grade (A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, F < 40) |
| `scoreBreakdown` | `dataQualityScore` (max 70), `seoScore` (max 20), `trustScore` (max 10), `total` |
| `priceSummary` | currency, min/max/median price, on-sale share, out-of-stock share |
| `metrics` | Raw counts behind every check (missing descriptions, images, alt text, SKU, duplicates, ...) |
| `issues` / `topIssues` | Ranked issues: `code`, `category`, `title`, `severity`, `affectedProducts`, `sharePercent`, `impact` (score points lost), `fix`, `detail` |
| `storefront` | Homepage SEO fields, policy links, robots.txt summary, sitemap (urlset/sitemapindex, URL count) |
| `sampleProductPages` | Per sampled product page: status, title, H1 count, images / missing alt, `structuredData` (found, fields, missingFields) |
| `changes` | `status` (`baseline`, `compared`, `disabled`), `counts`, `newProducts`, `removedProducts`, `priceChanges`, `stockChanges` |
| `warnings` | Technical notes (`CATALOG_TRUNCATED`, `PAGINATION_INCOMPLETE`, `ROBOTS_TXT_MISSING`, `STATE_STORE_FAILED`, ...) |
| `catalogHealthSummary` | One-line summary: platform · products · score · top issues |
| `chargeable` | True when the `store-audited` event was (or is eligible to be) charged |

Dataset **views**: *Stores* (score overview), *Issues & Fixes*, *Price & Stock Changes*, *Catalog Metrics*.
The run summary is saved in the default key-value store as `SUMMARY`.

### Example record (trimmed, real WooCommerce demo store)

```json
{
  "storeUrl": "https://demo.woostify.com",
  "platform": "woocommerce",
  "auditStatus": "audited",
  "currency": "USD",
  "productCount": 12,
  "variantCount": 22,
  "catalogScore": 74,
  "catalogGrade": "B",
  "scoreBreakdown": { "dataQualityScore": 57.8, "seoScore": 15.2, "trustScore": 1, "total": 74 },
  "priceSummary": { "currency": "USD", "min": 27, "max": 140, "median": 79, "onSalePercent": 0, "outOfStockPercent": 33.3 },
  "topIssues": [
    { "rank": 1, "code": "IMAGES_MISSING_ALT", "category": "catalog", "severity": "medium", "affectedProducts": 12, "sharePercent": 100, "impact": 6.1,
      "title": "Product images without alt text", "fix": "Fill the alt text of every product image with a short descriptive phrase..." },
    { "rank": 2, "code": "MISSING_SKU", "category": "catalog", "severity": "medium", "affectedProducts": 8, "sharePercent": 100, "impact": 6.1,
      "title": "Variants without SKU", "fix": "Give every variant a unique SKU..." }
  ],
  "catalogHealthSummary": "WooCommerce store · 12 products · Catalog Health 74/100 (B) · Top issues: Product images without alt text (100%); Variants without SKU (100%); Refund / return policy link not found",
  "chargeable": true
}
```

Full sample records (mock stores, every status): `examples/sample-output.json` / `.csv`.
Live runs on real public stores: `examples/live-output.json` and `docs/sample-output.json`.

---

## Checks reference

### Catalog data quality (max 70 points)

| Code | What it flags | Fix |
| --- | --- | --- |
| `MISSING_DESCRIPTION` | Product description is empty | Write a unique description for each product |
| `THIN_DESCRIPTION` | Fewer words than `thinDescriptionWords` | Expand with benefits, materials, sizing, use cases |
| `MISSING_IMAGES` | Product has no image | Add at least one clear product photo |
| `SINGLE_IMAGE` | Product has only one image | Add 2–5 images per product |
| `IMAGES_MISSING_ALT` | Images with empty/missing alt (Woo feed `alt`, or sampled Shopify product page `<img>`) | Fill alt text with a short descriptive phrase |
| `MISSING_SKU` | Variant without SKU (Shopify variants; Woo simple products) | Give every variant a unique SKU |
| `DUPLICATE_SKU` | Same SKU used by more than one product | Make each SKU unique |
| `ZERO_PRICE` | Product priced at 0 | Set a real price (or mark as a deliberate gift) |
| `INVALID_COMPARE_AT_PRICE` | Compare-at / sale price is not lower than the regular price | Fix the discount so the sale price is lower |
| `DUPLICATE_TITLE` | Same title on multiple products | Make titles unique (variant, model, colour) |
| `MISSING_CATEGORY` | No product type (Shopify) / no category (WooCommerce) | Assign a type/category to every product |
| `TITLE_TOO_LONG` | Title longer than 70 characters | Shorten the title |
| `NO_PRODUCTS` | Public catalog endpoint returned zero products | Check publishing / catalog feed |

### Storefront SEO (max 20 points) & trust (max 10 points)

`NO_HTTPS`, `HOMEPAGE_ERROR`, `MISSING_TITLE`, `TITLE_LENGTH_OUT_OF_RANGE`, `MISSING_META_DESCRIPTION`, `META_DESCRIPTION_LENGTH_OUT_OF_RANGE`, `MISSING_CANONICAL`, `MISSING_OG_IMAGE`, `MISSING_SITEMAP`, `NO_PRODUCT_STRUCTURED_DATA`, `INCOMPLETE_PRODUCT_STRUCTURED_DATA`, `PRODUCT_PAGE_ERROR`, `MISSING_REFUND_POLICY`, `MISSING_SHIPPING_POLICY`, `MISSING_PRIVACY_POLICY`, `MISSING_TERMS_OF_SERVICE`, `MISSING_CONTACT_PAGE`.

### How the score works

For product-share issues the penalty is `(weight / category weight total) × category points × share of products affected`, rounded to 0.1. Binary issues lose their full weight. The score is `dataQualityScore + seoScore + trustScore`, clamped to 0–100. Every issue shows its `impact` (the points it cost) so the score is fully reproducible from the issue list. With `checkStorefront: false` the catalog data-quality score is rescaled to 100.

---

## Change tracking (price & stock monitor)

With `trackChanges: true` (default) the Actor saves a compact snapshot per store (product id, title, availability, price, every variant's price/compare-at/availability) in the named key-value store `catalog-auditor-state` in **your own Apify account**.

- **First run** → `changes.status: "baseline"` (no changes reported)
- **Later runs** (e.g. on an Apify schedule) → `changes.status: "compared"`:
  - `newProducts` — products not in the previous snapshot
  - `removedProducts` — products that disappeared (only reported when neither snapshot was truncated, so a cap never causes false "removed" alerts; `removedOmitted: true` says why)
  - `priceChanges` — per variant: `oldPrice`, `newPrice`, `changePercent`, `direction`
  - `stockChanges` — product `back_in_stock` / `out_of_stock`, or variant-level changes when the product stayed available
- Lists are capped at 25 items each; `counts` always carries the true totals (`listsTruncated: true` when cut).
- Change the `stateStoreName` to keep separate watchlists; `trackChanges: false` disables it.

---

## Pricing — Pay-per-event (`store-audited`)

- **$0.004 per audited store** → **1,000 stores = $4.00** (each store may contain up to 500 products by default)
- Store tiers: FREE $0.004 · BRONZE $0.004 · SILVER $0.0036 · GOLD $0.0032
- **Free tier:** users on the Apify FREE plan get the first **25 `store-audited` events per run** free
- `not_supported`, `skipped` (robots.txt) and `error` (unreachable / SSRF-blocked / invalid) records are **never charged**
- `apify-default-dataset-item` should be removed in Console; keep `apify-actor-start`
- Set a maximum cost per run (e.g. $0.02) in Console to cap spend

For comparison, dedicated Shopify store audits on the Store charge roughly $9.90–$30 per 1,000 stores (often plus per-product fees). This Actor covers **both Shopify and WooCommerce** at **$4 per 1,000 stores**.

---

## Limits & responsible use

- **Public data only** — reads the same catalog endpoints and pages any visitor or search engine sees. No login, no admin API, no checkout, no cart, no private data.
- **No personal data** — output contains product and storefront facts only (no emails, names or customer data).
- **Polite** — plain HTTP, one request at a time per store, `robots.txt` respected by default (including the `CatalogAuditBot` user-agent group), size caps and timeouts on every request.
- **SSRF-safe** — loopback, private, link-local/cloud-metadata, CGNAT and non-public IPv6 ranges are blocked on the initial URL and on every redirect hop; hostnames are resolved once and pinned.
- **Honest limitations** — only what the public feed/pages expose is checked:
  - `products.json` has no alt text, so Shopify alt checks use the sampled product page HTML (`sampleProductPages`).
  - WooCommerce variable products' child variations are not fetched (parent SKU is skipped from SKU checks when empty).
  - Footer links rendered only by JavaScript may be reported as missing policies.
  - A missing `Product` JSON-LD can be normal for themes that add it only via an app that renders client-side.
  - A high score is an automated heuristic, not a guarantee of sales or search rankings.

## Legal

This Actor is an independent tool and is not affiliated with, endorsed by or sponsored by Shopify Inc. or WooCommerce (Automattic). "Shopify" and "WooCommerce" are trademarks of their respective owners. Results are informational technical observations of public pages at the time of the run; you are responsible for how you use them and for complying with the target sites' terms. Only audit stores you own, manage, or have a legitimate reason to review.

## Local development

```bash
npm install
npm test            # full test suite (mock HTTP server, no internet needed)
npm run sample      # regenerate examples/sample-output.json/.csv
npm run live        # live smoke test on real public stores (needs internet)
```

- Entry point: `src/main.js` (Apify Actor wiring, PPE charging, SUMMARY)
- Engine: `src/auditor.js`, `src/platform.js`, `src/normalize.js`, `src/storefront.js`, `src/scoring.js`, `src/diff.js`, `src/safe-http.js`, `src/robots.js`, `src/input.js`, `src/pricing.js`
- Deployment guide: `docs/DEPLOYMENT.md` · Monetization setup: `docs/MONETIZATION.md`

## License

MIT
