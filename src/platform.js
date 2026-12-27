/**
 * Platform detection and catalog fetching for Shopify and WooCommerce.
 *
 * Only the public, unauthenticated catalog endpoints the storefronts expose to
 * every visitor are used:
 *   - Shopify:      {base}/products.json?limit=250&page=N  (+ /meta.json currency)
 *   - WooCommerce:  {base}/wp-json/wc/store/v1/products?per_page=100&page=N
 *                   (fallback: {base}/?rest_route=/wc/store/v1/products)
 *
 * No login, no admin API keys, no proxies.
 */

import { isPathAllowedByRobots } from './robots.js';
import { decodeBody } from './storefront.js';
import { normalizeCatalogItems } from './normalize.js';
import { SafeFetchError } from './safe-http.js';

export const SHOPIFY_PAGE_SIZE = 250;
export const WOO_PAGE_SIZE = 100;
export const MAX_PRODUCTS_HARD_CAP = 5000;

export function trimBaseUrl(url) {
  return String(url ?? '').replace(/\/+$/, '');
}

export function shopifyFeedUrl(baseUrl, page) {
  return `${trimBaseUrl(baseUrl)}/products.json?limit=${SHOPIFY_PAGE_SIZE}&page=${page}`;
}

export function wooFeedUrl(baseUrl, page, { restRoute = false } = {}) {
  const base = trimBaseUrl(baseUrl);
  if (restRoute) return `${base}/?rest_route=/wc/store/v1/products&per_page=${WOO_PAGE_SIZE}&page=${page}`;
  return `${base}/wp-json/wc/store/v1/products?per_page=${WOO_PAGE_SIZE}&page=${page}`;
}

export function catalogCandidates(baseUrl) {
  return [
    { platform: 'shopify', variant: 'products-json', url: shopifyFeedUrl(baseUrl, 1), pageSize: SHOPIFY_PAGE_SIZE },
    { platform: 'woocommerce', variant: 'store-api', url: wooFeedUrl(baseUrl, 1), pageSize: WOO_PAGE_SIZE },
    { platform: 'woocommerce', variant: 'rest-route', url: wooFeedUrl(baseUrl, 1, { restRoute: true }), pageSize: WOO_PAGE_SIZE },
  ];
}

export function pageUrlFor(candidate, baseUrl, page) {
  if (candidate.platform === 'shopify') return shopifyFeedUrl(baseUrl, page);
  return wooFeedUrl(baseUrl, page, { restRoute: candidate.variant === 'rest-route' });
}

function contentTypeOf(res) {
  return String(res.headers?.['content-type'] ?? '').toLowerCase();
}

function parseJsonBody(res) {
  try {
    const text = decodeBody(res.body, contentTypeOf(res));
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function looksLikeJson(res) {
  const ct = contentTypeOf(res);
  if (ct.includes('json')) return true;
  const head = res.body.subarray(0, 20).toString('utf8').trimStart();
  return head.startsWith('{') || head.startsWith('[');
}

export function isShopifyPayload(json) {
  return Boolean(json && typeof json === 'object' && !Array.isArray(json) && Array.isArray(json.products));
}

export function isWooPayload(json) {
  if (!Array.isArray(json)) return false;
  if (json.length === 0) return true;
  const first = json[0];
  return Boolean(first && typeof first === 'object' && first.id !== undefined && typeof first.name === 'string');
}

function pathOf(url) {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return '/';
  }
}

/**
 * Check whether a robots verdict allows fetching a URL.
 * @returns {{allowed: boolean, rule: string|null}}
 */
export function robotsVerdict(robots, url) {
  if (!robots || !robots.parsed) return { allowed: true, rule: null };
  return isPathAllowedByRobots(robots.parsed, pathOf(url));
}

/**
 * Detect the e-commerce platform for a store and return the first catalog page.
 *
 * @param {Function} fetchSafe Safe fetcher from createSafeFetcher()
 * @param {string} baseUrl Normalized store base URL (no trailing slash)
 * @param {object} opts { robots, respectRobotsTxt, timeoutMs, maxBytes }
 * @returns {Promise<{platform: string|null, candidate: object|null, products: object[], rejected: object[], robotsBlocked: boolean}>}
 */
export async function detectPlatform(fetchSafe, baseUrl, opts = {}) {
  const { robots = null, respectRobotsTxt = true, timeoutMs, maxBytes } = opts;
  const candidates = catalogCandidates(baseUrl);
  const rejected = [];
  let robotsBlocked = false;
  let networkErrors = 0;
  let firstNetworkError = null;
  const NETWORK_CODES = new Set(['TIMEOUT', 'NETWORK_ERROR', 'DECOMPRESSION_ERROR']);

  for (const candidate of candidates) {
    const verdict = respectRobotsTxt ? robotsVerdict(robots, candidate.url) : { allowed: true, rule: null };
    if (!verdict.allowed) {
      robotsBlocked = true;
      rejected.push({ platform: candidate.platform, variant: candidate.variant, status: 'robots_disallowed', rule: verdict.rule });
      continue;
    }

    let res;
    try {
      res = await fetchSafe(candidate.url, { timeoutMs, maxBytes: Math.min(maxBytes ?? 2 * 1024 * 1024, 2 * 1024 * 1024) });
    } catch (err) {
      if (err instanceof SafeFetchError) {
        // Host-level failures (SSRF, DNS, timeout on all candidates, redirect problems) abort detection.
        if (['SSRF_BLOCKED', 'DNS_ERROR', 'BLOCKED_PROTOCOL', 'INVALID_URL', 'URL_HAS_CREDENTIALS', 'TOO_MANY_REDIRECTS', 'INVALID_REDIRECT'].includes(err.code)) {
          throw err;
        }
        if (NETWORK_CODES.has(err.code)) {
          networkErrors += 1;
          if (!firstNetworkError) firstNetworkError = err;
        }
        rejected.push({ platform: candidate.platform, variant: candidate.variant, status: err.code, message: err.message });
        continue;
      }
      throw err;
    }

    if (res.statusCode !== 200) {
      rejected.push({ platform: candidate.platform, variant: candidate.variant, statusCode: res.statusCode });
      continue;
    }
    if (!looksLikeJson(res)) {
      rejected.push({ platform: candidate.platform, variant: candidate.variant, statusCode: res.statusCode, reason: 'not_json' });
      continue;
    }
    const json = parseJsonBody(res);
    const ok = candidate.platform === 'shopify' ? isShopifyPayload(json) : isWooPayload(json);
    if (!ok) {
      rejected.push({ platform: candidate.platform, variant: candidate.variant, statusCode: res.statusCode, reason: 'unexpected_payload' });
      continue;
    }

    const products = candidate.platform === 'shopify' ? json.products : json;
    return { platform: candidate.platform, candidate, products, rejected, robotsBlocked, responseTimeMs: res.responseTimeMs ?? null, statusCode: res.statusCode };
  }

  if (firstNetworkError && networkErrors >= candidates.length) throw firstNetworkError;
  return { platform: null, candidate: null, products: [], rejected, robotsBlocked, responseTimeMs: null, statusCode: null };
}

/**
 * Fetch all catalog pages (up to maxProducts) after the platform was detected.
 *
 * @returns {Promise<{items: object[], pagesFetched: number, truncated: boolean, paginationIncomplete: boolean, errors: object[]}>}
 */
export async function fetchCatalogPages(fetchSafe, baseUrl, candidate, firstPageItems, opts = {}) {
  const { robots = null, respectRobotsTxt = true, maxProducts = 500, timeoutMs, maxBytes } = opts;
  const pageSize = candidate.pageSize;
  const items = [...firstPageItems];
  let pagesFetched = 1;
  let truncated = false;
  let paginationIncomplete = false;
  const errors = [];

  const maxPages = Math.ceil(Math.min(Math.max(maxProducts, 1), MAX_PRODUCTS_HARD_CAP) / pageSize) + 1;
  const cap = Math.min(Math.max(maxProducts, 0), MAX_PRODUCTS_HARD_CAP);

  if (cap > 0 && items.length >= cap) {
    if (items.length > cap) items.length = cap;
    if (firstPageItems.length >= pageSize) truncated = true;
    return { items, pagesFetched, truncated, paginationIncomplete, errors };
  }
  if (firstPageItems.length < pageSize) {
    return { items, pagesFetched, truncated, paginationIncomplete, errors };
  }

  for (let page = 2; page <= maxPages; page += 1) {
    if (cap > 0 && items.length >= cap) {
      truncated = true;
      break;
    }
    const url = pageUrlFor(candidate, baseUrl, page);
    const verdict = respectRobotsTxt ? robotsVerdict(robots, url) : { allowed: true, rule: null };
    if (!verdict.allowed) {
      paginationIncomplete = true;
      errors.push({ url, code: 'ROBOTS_DISALLOWED', message: `Page ${page} disallowed by robots.txt (${verdict.rule})` });
      break;
    }
    let res;
    try {
      res = await fetchSafe(url, { timeoutMs, maxBytes: Math.min(maxBytes ?? 2 * 1024 * 1024, 2 * 1024 * 1024) });
    } catch (err) {
      paginationIncomplete = true;
      errors.push({ url, code: err.code || 'NETWORK_ERROR', message: err.message });
      break;
    }
    if (res.statusCode !== 200) {
      paginationIncomplete = true;
      errors.push({ url, code: `HTTP_${res.statusCode}`, message: `Catalog page ${page} returned HTTP ${res.statusCode}` });
      break;
    }
    const json = parseJsonBody(res);
    const pageItems = candidate.platform === 'shopify' ? json?.products : json;
    if (!Array.isArray(pageItems)) {
      paginationIncomplete = true;
      errors.push({ url, code: 'UNEXPECTED_PAYLOAD', message: `Catalog page ${page} was not a product list` });
      break;
    }
    if (pageItems.length === 0) break;
    pagesFetched += 1;
    for (const item of pageItems) {
      if (cap > 0 && items.length >= cap) {
        truncated = true;
        break;
      }
      items.push(item);
    }
    if (truncated) break;
    if (pageItems.length < pageSize) break;
  }

  return { items, pagesFetched, truncated, paginationIncomplete, errors };
}

/**
 * Fetch the store currency for Shopify stores from /meta.json.
 * Returns null when unavailable (never throws).
 */
export async function fetchShopifyCurrency(fetchSafe, baseUrl, opts = {}) {
  const { robots = null, respectRobotsTxt = true, timeoutMs, maxBytes } = opts;
  const url = `${trimBaseUrl(baseUrl)}/meta.json`;
  const verdict = respectRobotsTxt ? robotsVerdict(robots, url) : { allowed: true, rule: null };
  if (!verdict.allowed) return null;
  try {
    const res = await fetchSafe(url, { timeoutMs, maxBytes: Math.min(maxBytes ?? 65536, 64 * 1024) });
    if (res.statusCode !== 200) return null;
    const json = parseJsonBody(res);
    if (json && typeof json.currency === 'string') return json.currency.toUpperCase();
    return null;
  } catch {
    return null;
  }
}

export { normalizeCatalogItems };
