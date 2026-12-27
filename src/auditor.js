/**
 * Store Catalog Audit engine.
 *
 * Pure Node.js (cheerio only): no Apify SDK imports here so the engine can be
 * unit-tested and reused anywhere. `src/main.js` wires it to the Apify platform.
 */

import { createSafeFetcher, normalizeTargetUrl, SafeFetchError } from './safe-http.js';
import { parseRobotsTxt, isPathAllowedByRobots } from './robots.js';
import { decodeBody, analyzeHomepage, analyzeProductPage, parseSitemap } from './storefront.js';
import { normalizeCatalogItems } from './normalize.js';
import {
  detectPlatform,
  fetchCatalogPages,
  fetchShopifyCurrency,
  trimBaseUrl,
  shopifyFeedUrl,
  wooFeedUrl,
} from './platform.js';
import { evaluateStore } from './scoring.js';
import { buildSnapshot, diffSnapshots, disabledChanges, stateKeyFor } from './diff.js';
import { ACTOR_VERSION } from './pricing.js';

export const DEFAULT_AUDIT_OPTIONS = Object.freeze({
  maxProductsPerStore: 500,
  sampleProductPages: 1,
  checkStorefront: true,
  trackChanges: true,
  thinDescriptionWords: 30,
  respectRobotsTxt: true,
  timeoutMs: 15000,
  maxResponseBytes: 2 * 1024 * 1024,
  maxRedirects: 5,
  maxConcurrency: 5,
  allowLoopback: false,
});

const ROBOTS_MAX_BYTES = 256 * 1024;
const SITEMAP_MAX_BYTES = 1024 * 1024;
const HTML_MAX_BYTES = 2 * 1024 * 1024;
const SUBPAGE_TIMEOUT_CAP_MS = 10000;
const MAX_REDIRECT_CHAIN_IN_RECORD = 10;

/* -------------------------------------------------------------------------- */
/* URL helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalize a store input (bare domain, homepage URL, or store folder URL like
 * https://example.com/shop) into a base URL without trailing slash/query/hash.
 */
export function normalizeStoreBase(raw) {
  let s = String(raw ?? '').trim();
  if (!s) throw new SafeFetchError('INVALID_URL', 'Empty store URL');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  const url = normalizeTargetUrl(s);
  let path = url.pathname.replace(/\/+$/, '');
  if (path === '/') path = '';
  return `${url.protocol}//${url.host}${path}`;
}

export function originOf(url) {
  return new URL(url).origin;
}

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Base record                                                                */
/* -------------------------------------------------------------------------- */

function emptyBreakdown() {
  return {
    dataQualityScore: 0,
    seoScore: null,
    trustScore: null,
    maxPoints: { dataQuality: 70, seo: 20, trust: 10 },
    total: 0,
  };
}

function emptyChanges() {
  return {
    status: 'disabled',
    baselineCapturedAt: null,
    comparedAt: null,
    newProducts: [],
    removedProducts: [],
    priceChanges: [],
    stockChanges: [],
    counts: { newProducts: 0, removedProducts: 0, priceChanges: 0, stockChanges: 0, totalChanges: 0 },
    listsTruncated: false,
    removedOmitted: false,
  };
}

export function baseRecord({ storeUrl, auditedAt }) {
  let finalUrl = null;
  let domain = null;
  try {
    finalUrl = storeUrl ? normalizeStoreBase(storeUrl) : null;
    domain = finalUrl ? domainOf(finalUrl) : null;
  } catch {
    finalUrl = null;
  }
  return {
    storeUrl,
    finalUrl,
    domain,
    platform: null,
    currency: null,
    auditStatus: 'error',
    ok: false,
    statusCode: null,
    isHttps: null,
    responseTimeMs: null,
    pagesFetched: 0,
    productCount: 0,
    variantCount: 0,
    productsTruncated: false,
    catalogScore: 0,
    catalogGrade: 'F',
    scoreBreakdown: emptyBreakdown(),
    priceSummary: {
      currency: null,
      min: null,
      max: null,
      median: null,
      onSaleProducts: 0,
      onSalePercent: 0,
      outOfStockProducts: 0,
      outOfStockPercent: 0,
    },
    metrics: null,
    issues: [],
    topIssues: [],
    storefront: null,
    sampleProductPages: [],
    changes: emptyChanges(),
    rejectedFeeds: [],
    catalogHealthSummary: '',
    warnings: [],
    error: null,
    skipped: false,
    skipReason: null,
    chargeable: false,
    auditedAt,
    actorVersion: ACTOR_VERSION,
  };
}

export function buildErrorRecord({ rawUrl, error, auditedAt }) {
  const code = error instanceof SafeFetchError ? error.code : error?.code || 'AUDIT_FAILED';
  const message = String(error?.message || error || 'Unknown error').slice(0, 300);
  const record = baseRecord({ storeUrl: rawUrl, auditedAt });
  record.auditStatus = 'error';
  record.chargeable = false;
  record.error = { code, message };
  record.catalogHealthSummary = `Audit failed (${code}): ${message}`;
  const chain = (error?.redirectChain || []).slice(0, MAX_REDIRECT_CHAIN_IN_RECORD);
  if (chain.length > 0) record.warnings.push({ code: 'REDIRECT_CHAIN', severity: 'low', message: JSON.stringify(chain) });
  return record;
}

export function buildSkippedRecord({ rawUrl, robotsTxt, auditedAt, reason = 'robots_disallowed' }) {
  const record = baseRecord({ storeUrl: rawUrl, auditedAt });
  record.auditStatus = 'skipped';
  record.skipped = true;
  record.skipReason = reason;
  record.chargeable = false;
  record.catalogHealthSummary = `Skipped: robots.txt disallows the public catalog feed (${robotsTxt?.matchedRule || 'Disallow'}).`;
  record.warnings = [
    { code: 'ROBOTS_DISALLOWED', severity: 'low', message: `robots.txt rule: ${robotsTxt?.matchedRule || 'Disallow'}` },
  ];
  return record;
}

export function buildNotSupportedRecord({ rawUrl, auditedAt, reason, rejectedFeeds = [], statusCode = null, isHttps = null, robotsTxt = null }) {
  const record = baseRecord({ storeUrl: rawUrl, auditedAt });
  record.auditStatus = 'not_supported';
  record.chargeable = false;
  record.skipReason = reason;
  record.rejectedFeeds = rejectedFeeds.slice(0, 6);
  record.statusCode = statusCode;
  record.isHttps = isHttps;
  record.error = { code: reason, message: reason === 'EMPTY_CATALOG' ? 'The public catalog endpoint returned zero products.' : 'No public Shopify (/products.json) or WooCommerce (Store API) catalog was found.' };
  record.catalogHealthSummary = record.error.message;
  const w = [];
  if (robotsTxt) w.push({ code: 'ROBOTS_TXT', severity: 'info', message: robotsTxt.exists ? 'robots.txt found' : 'robots.txt not found' });
  record.warnings = w;
  return record;
}

/* -------------------------------------------------------------------------- */
/* Context                                                                    */
/* -------------------------------------------------------------------------- */

export function createAuditContext(options = {}) {
  const cfg = { ...DEFAULT_AUDIT_OPTIONS, ...options };
  const fetchSafe =
    options.fetchSafe ??
    createSafeFetcher({
      timeoutMs: cfg.timeoutMs,
      maxBytes: cfg.maxResponseBytes,
      maxRedirects: cfg.maxRedirects,
      allowLoopback: cfg.allowLoopback,
      userAgent: options.userAgent,
      lookup: options.lookup,
    });
  return {
    cfg,
    fetchSafe,
    robotsCache: new Map(),
    sitemapCache: new Map(),
    stateStore: options.stateStore ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* robots.txt / sitemap                                                       */
/* -------------------------------------------------------------------------- */

async function getRobotsInfo(origin, ctx) {
  if (!ctx.robotsCache.has(origin)) {
    const promise = (async () => {
      const robotsUrl = `${origin}/robots.txt`;
      try {
        const res = await ctx.fetchSafe(robotsUrl, {
          maxBytes: ROBOTS_MAX_BYTES,
          timeoutMs: Math.min(ctx.cfg.timeoutMs, 10000),
          accept: 'text/plain,*/*;q=0.5',
        });
        const text = decodeBody(res.body, String(res.headers['content-type'] || 'text/plain'));
        const looksLikeHtml = /^\s*(?:<!doctype\s+html|<html)/i.test(text.slice(0, 512));
        if (res.statusCode >= 200 && res.statusCode < 300 && !looksLikeHtml) {
          const parsed = parseRobotsTxt(text);
          return { url: robotsUrl, exists: true, statusCode: res.statusCode, parsed, sitemaps: parsed.sitemaps };
        }
        return { url: robotsUrl, exists: false, statusCode: res.statusCode, parsed: parseRobotsTxt(''), sitemaps: [] };
      } catch (err) {
        return {
          url: robotsUrl,
          exists: false,
          statusCode: null,
          parsed: parseRobotsTxt(''),
          sitemaps: [],
          error: { code: err.code || 'NETWORK_ERROR', message: err.message },
        };
      }
    })();
    ctx.robotsCache.set(origin, promise);
  }
  return ctx.robotsCache.get(origin);
}

function robotsAllows(robots, url, respect) {
  if (!respect || !robots || !robots.exists) return { allowed: true, rule: null };
  try {
    const u = new URL(url);
    return isPathAllowedByRobots(robots.parsed, `${u.pathname}${u.search}`);
  } catch {
    return { allowed: true, rule: null };
  }
}

async function getSitemapInfo(baseUrl, robots, ctx) {
  const cacheKey = `${baseUrl}|${(robots.sitemaps || []).join(',')}`;
  if (!ctx.sitemapCache.has(cacheKey)) {
    const promise = (async () => {
      const candidates = [];
      for (const sm of robots.sitemaps || []) {
        try {
          const abs = new URL(sm, `${baseUrl}/`).href;
          if (!candidates.includes(abs)) candidates.push(abs);
        } catch {
          /* ignore invalid sitemap entries */
        }
      }
      const fallback = `${baseUrl}/sitemap.xml`;
      if (!candidates.includes(fallback)) candidates.push(fallback);

      let last = { url: candidates[0], exists: false, statusCode: null, type: null, urlCount: 0, childSitemapCount: 0 };
      for (const candidate of candidates.slice(0, 3)) {
        const verdict = robotsAllows(robots, candidate, ctx.cfg.respectRobotsTxt);
        if (!verdict.allowed) {
          last = { url: candidate, exists: false, statusCode: null, type: null, urlCount: 0, childSitemapCount: 0, error: 'robots_disallowed' };
          continue;
        }
        try {
          const res = await ctx.fetchSafe(candidate, {
            maxBytes: SITEMAP_MAX_BYTES,
            timeoutMs: Math.min(ctx.cfg.timeoutMs, 10000),
            accept: 'application/xml,text/xml,*/*;q=0.5',
          });
          const text = decodeBody(res.body, String(res.headers['content-type'] || 'application/xml'));
          const parsed = parseSitemap(text);
          last = {
            url: candidate,
            exists: res.statusCode >= 200 && res.statusCode < 300 && parsed.type !== 'unknown',
            statusCode: res.statusCode,
            type: parsed.type === 'unknown' ? null : parsed.type,
            urlCount: parsed.urlCount,
            childSitemapCount: parsed.childSitemapCount,
          };
          if (last.exists) return last;
        } catch (err) {
          last = { url: candidate, exists: false, statusCode: null, type: null, urlCount: 0, childSitemapCount: 0, error: err.code || 'NETWORK_ERROR' };
        }
      }
      return last;
    })();
    ctx.sitemapCache.set(cacheKey, promise);
  }
  return ctx.sitemapCache.get(cacheKey);
}

/* -------------------------------------------------------------------------- */
/* Page fetchers                                                              */
/* -------------------------------------------------------------------------- */

function isHtmlContentType(ct) {
  return /text\/html|application\/xhtml\+xml/i.test(String(ct || ''));
}

async function fetchHomepage(baseUrl, ctx) {
  const url = `${baseUrl}/`;
  const res = await ctx.fetchSafe(url, {
    maxBytes: Math.min(ctx.cfg.maxResponseBytes, HTML_MAX_BYTES),
    timeoutMs: ctx.cfg.timeoutMs,
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
  });
  const contentType = String(res.headers['content-type'] || '');
  const html = decodeBody(res.body, contentType);
  const isHtml = isHtmlContentType(contentType) || /^\s*(?:<!doctype\s+html|<html)/i.test(html.slice(0, 512));
  const ok = res.statusCode >= 200 && res.statusCode < 300;
  const info = ok && isHtml ? analyzeHomepage(html, res.url || url, res.headers) : null;
  return {
    url,
    finalUrl: res.url || url,
    statusCode: res.statusCode,
    ok: ok && isHtml,
    isHttps: String(res.url || url).startsWith('https://'),
    responseTimeMs: res.responseTimeMs,
    contentType: contentType || null,
    ...(info || {
      title: null,
      titleLength: 0,
      metaDescription: null,
      metaDescriptionLength: 0,
      canonical: null,
      ogTitle: null,
      ogImage: null,
      lang: null,
      metaRobots: null,
      noindex: false,
      h1Count: 0,
      viewport: null,
      jsonLdCount: 0,
      jsonLdTypes: [],
      jsonLdParseErrors: 0,
      policies: { refundPolicy: null, shippingPolicy: null, privacyPolicy: null, termsOfService: null, contactPage: null },
      linkCount: 0,
    }),
  };
}

function productPageUrl(platform, baseUrl, product) {
  if (platform === 'shopify') return product.urlPath ? `${baseUrl}${product.urlPath}` : null;
  if (product.url) return product.url;
  return null;
}

function pickSampleProducts(products, count) {
  const n = products.length;
  const k = Math.min(count, n);
  if (k <= 0) return [];
  if (k === 1) return [products[0]];
  const picked = [];
  const seen = new Set();
  for (let i = 0; i < k; i += 1) {
    const idx = Math.min(n - 1, Math.floor((i * n) / k));
    if (!seen.has(idx)) {
      seen.add(idx);
      picked.push(products[idx]);
    }
  }
  return picked;
}

async function fetchSampleProductPages(platform, baseUrl, products, robots, ctx) {
  const pages = [];
  const count = ctx.cfg.sampleProductPages;
  if (count <= 0) return pages;
  for (const product of pickSampleProducts(products, count)) {
    const url = productPageUrl(platform, baseUrl, product);
    if (!url) continue;
    const verdict = robotsAllows(robots, url, ctx.cfg.respectRobotsTxt);
    if (!verdict.allowed) {
      pages.push({ url, ok: false, skipped: 'robots_disallowed', statusCode: null, isHttps: null, responseTimeMs: null, error: null });
      continue;
    }
    try {
      const res = await ctx.fetchSafe(url, {
        maxBytes: Math.min(ctx.cfg.maxResponseBytes, HTML_MAX_BYTES),
        timeoutMs: Math.min(ctx.cfg.timeoutMs, SUBPAGE_TIMEOUT_CAP_MS),
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      });
      const contentType = String(res.headers['content-type'] || '');
      const html = decodeBody(res.body, contentType);
      const isHtml = isHtmlContentType(contentType) || /^\s*(?:<!doctype html|<html)/i.test(html.slice(0, 512));
      const ok = res.statusCode >= 200 && res.statusCode < 300 && isHtml;
      if (!ok) {
        pages.push({
          url,
          finalUrl: res.url || url,
          ok: false,
          skipped: null,
          statusCode: res.statusCode,
          isHttps: String(res.url || url).startsWith('https://'),
          responseTimeMs: res.responseTimeMs,
          error: isHtml ? `HTTP ${res.statusCode}` : 'not_html',
        });
        continue;
      }
      const info = analyzeProductPage(html, res.url || url, res.headers);
      pages.push({
        url,
        finalUrl: res.url || url,
        ok: true,
        skipped: null,
        statusCode: res.statusCode,
        isHttps: String(res.url || url).startsWith('https://'),
        responseTimeMs: res.responseTimeMs,
        error: null,
        ...info,
      });
    } catch (err) {
      pages.push({
        url,
        ok: false,
        skipped: null,
        statusCode: null,
        isHttps: null,
        responseTimeMs: null,
        error: err.code ? `${err.code}: ${err.message}` : String(err.message || err),
      });
    }
  }
  return pages;
}

/* -------------------------------------------------------------------------- */
/* Single store audit                                                         */
/* -------------------------------------------------------------------------- */

async function auditAtBase(rawInputUrl, baseUrl, ctx) {
  const cfg = ctx.cfg;
  const auditedAt = new Date().toISOString();
  const isHttps = baseUrl.startsWith('https://');
  const origin = originOf(baseUrl);

  /* ---- robots.txt ---- */
  const robots = await getRobotsInfo(origin, ctx);
  const robotsSummaryBase = {
    url: robots.url,
    exists: robots.exists,
    statusCode: robots.statusCode ?? null,
    sitemaps: robots.sitemaps || [],
  };

  /* ---- platform detection ---- */
  let detected;
  try {
    detected = await detectPlatform(ctx.fetchSafe, baseUrl, {
      robots,
      respectRobotsTxt: cfg.respectRobotsTxt,
      timeoutMs: cfg.timeoutMs,
      maxBytes: Math.min(cfg.maxResponseBytes, HTML_MAX_BYTES),
    });
  } catch (err) {
    return buildErrorRecord({ rawUrl: rawInputUrl, error: err, auditedAt });
  }

  const homepageVerdict = robotsAllows(robots, `${baseUrl}/`, cfg.respectRobotsTxt);
  const robotsSummaryFor = (feedUrl) => ({
    ...robotsSummaryBase,
    allowsHomepage: homepageVerdict.allowed,
    matchedRule: !homepageVerdict.allowed ? homepageVerdict.rule : null,
    allowsCatalog: feedUrl ? robotsAllows(robots, feedUrl, cfg.respectRobotsTxt).allowed : null,
  });

  if (!detected.platform) {
    if (detected.robotsBlocked && detected.rejected.every((r) => r.status === 'robots_disallowed')) {
      return buildSkippedRecord({ rawUrl: rawInputUrl, robotsTxt: robotsSummaryFor(null), auditedAt, reason: 'robots_disallowed' });
    }
    const lastRejected = detected.rejected.find((r) => r.statusCode);
    return buildNotSupportedRecord({
      rawUrl: rawInputUrl,
      auditedAt,
      reason: 'NOT_ECOMMERCE_FEED',
      rejectedFeeds: detected.rejected,
      statusCode: lastRejected?.statusCode ?? null,
      isHttps,
      robotsTxt: robotsSummaryFor(null),
    });
  }

  const { platform, candidate, products: firstPage } = detected;
  const feedUrl = candidate.url;
  const firstResponseTimeMs = detected.responseTimeMs ?? null;

  /* ---- pagination ---- */
  const paged = await fetchCatalogPages(ctx.fetchSafe, baseUrl, candidate, firstPage, {
    robots,
    respectRobotsTxt: cfg.respectRobotsTxt,
    maxProducts: cfg.maxProductsPerStore,
    timeoutMs: cfg.timeoutMs,
    maxBytes: Math.min(cfg.maxResponseBytes, HTML_MAX_BYTES),
  });

  const products = normalizeCatalogItems(platform, paged.items);

  if (products.length === 0) {
    return buildNotSupportedRecord({
      rawUrl: rawInputUrl,
      auditedAt,
      reason: 'EMPTY_CATALOG',
      rejectedFeeds: detected.rejected,
      statusCode: 200,
      isHttps,
      robotsTxt: robotsSummaryFor(feedUrl),
    });
  }

  /* ---- currency ---- */
  let currency = null;
  if (platform === 'shopify') {
    currency = await fetchShopifyCurrency(ctx.fetchSafe, baseUrl, {
      robots,
      respectRobotsTxt: cfg.respectRobotsTxt,
      timeoutMs: Math.min(cfg.timeoutMs, 10000),
      maxBytes: 64 * 1024,
    });
  } else if (paged.items.length > 0 && paged.items[0]?.prices?.currency_code) {
    currency = String(paged.items[0].prices.currency_code).toUpperCase();
  }

  /* ---- storefront checks ---- */
  const warnings = [];
  let storefront = null;
  let samplePages = [];
  if (paged.truncated) {
    warnings.push({
      code: 'CATALOG_TRUNCATED',
      severity: 'low',
      message: `Catalog exceeds maxProductsPerStore (${cfg.maxProductsPerStore}); the remaining products were not audited.`,
    });
  }
  if (paged.paginationIncomplete) {
    warnings.push({
      code: 'PAGINATION_INCOMPLETE',
      severity: 'medium',
      message: `Some catalog pages could not be read: ${paged.errors.map((e) => e.code).join(', ')}. Results cover ${products.length} products.`,
    });
  }

  if (cfg.checkStorefront) {
    let homepage = null;
    let homepageError = null;
    let homepageBlockedByRobots = false;
    if (!homepageVerdict.allowed) {
      homepageBlockedByRobots = true;
      warnings.push({
        code: 'HOMEPAGE_BLOCKED_BY_ROBOTS',
        severity: 'low',
        message: `Homepage disallowed by robots.txt (${homepageVerdict.rule}); storefront checks were skipped.`,
      });
    } else {
      try {
        homepage = await fetchHomepage(baseUrl, ctx);
        if (!homepage.ok) {
          homepageError = homepage.contentType ? { code: `HTTP_${homepage.statusCode}`, message: `Homepage returned HTTP ${homepage.statusCode}` } : { code: 'NOT_HTML', message: 'Homepage did not return HTML' };
        }
      } catch (err) {
        homepageError = { code: err.code || 'NETWORK_ERROR', message: String(err.message || err).slice(0, 300) };
      }
    }

    const sitemap = await getSitemapInfo(baseUrl, robots, ctx);

    samplePages = await fetchSampleProductPages(platform, baseUrl, products, robots, ctx);
    for (const sp of samplePages) {
      if (sp.skipped === 'robots_disallowed') {
        warnings.push({ code: 'SAMPLE_PAGE_BLOCKED_BY_ROBOTS', severity: 'info', message: `Sampled product page disallowed by robots.txt: ${sp.url}` });
        break;
      }
    }

    if (!robots.exists) {
      warnings.push({ code: 'ROBOTS_TXT_MISSING', severity: 'low', message: 'No robots.txt found at the origin root.' });
    }

    storefront = {
      checked: true,
      isHttps: homepage ? homepage.isHttps : isHttps,
      homepageBlockedByRobots,
      homepage,
      homepageError,
      robotsTxt: robotsSummaryFor(feedUrl),
      sitemap,
      policies: homepage?.policies ?? null,
    };
  }

  /* ---- scoring ---- */
  const evaluation = evaluateStore({
    platform,
    products,
    storefront,
    samplePages,
    options: { thinDescriptionWords: cfg.thinDescriptionWords },
  });

  /* ---- change detection ---- */
  let changes = disabledChanges();
  if (cfg.trackChanges && ctx.stateStore) {
    const stateKey = stateKeyFor(baseUrl);
    const snapshot = buildSnapshot(products, {
      storeUrl: baseUrl,
      platform,
      truncated: paged.truncated || paged.paginationIncomplete,
      capturedAt: auditedAt,
    });
    try {
      const previous = await ctx.stateStore.getValue(stateKey);
      changes = diffSnapshots(previous || null, snapshot);
      await ctx.stateStore.setValue(stateKey, snapshot);
    } catch (err) {
      changes = { ...disabledChanges(), status: 'error' };
      warnings.push({ code: 'STATE_STORE_FAILED', severity: 'low', message: `Could not read/write change-tracking state: ${err.message}` });
    }
  }

  /* ---- record ---- */
  const record = baseRecord({ storeUrl: rawInputUrl, auditedAt });
  const metrics = evaluation.metrics;
  const onSalePercent = metrics.productCount ? Math.round((metrics.onSaleProducts / metrics.productCount) * 1000) / 10 : 0;
  const outOfStockPercent = metrics.productCount ? Math.round((metrics.outOfStockProducts / metrics.productCount) * 1000) / 10 : 0;

  Object.assign(record, {
    finalUrl: baseUrl,
    domain: domainOf(baseUrl),
    platform,
    currency,
    auditStatus: 'audited',
    ok: true,
    statusCode: 200,
    isHttps,
    responseTimeMs: firstResponseTimeMs,
    pagesFetched: paged.pagesFetched,
    productCount: products.length,
    variantCount: metrics.variantCount,
    productsTruncated: Boolean(paged.truncated),
    catalogScore: evaluation.catalogScore,
    catalogGrade: evaluation.catalogGrade,
    scoreBreakdown: evaluation.scoreBreakdown,
    priceSummary: {
      currency,
      min: metrics.priceMin,
      max: metrics.priceMax,
      median: metrics.priceMedian,
      onSaleProducts: metrics.onSaleProducts,
      onSalePercent,
      outOfStockProducts: metrics.outOfStockProducts,
      outOfStockPercent,
    },
    metrics,
    issues: evaluation.issues,
    topIssues: evaluation.topIssues,
    storefront,
    sampleProductPages: samplePages,
    changes,
    rejectedFeeds: detected.rejected,
    catalogHealthSummary: evaluation.summaryText,
    warnings,
    error: null,
    skipped: false,
    skipReason: null,
    chargeable: true,
  });
  return record;
}

/**
 * Audit one store (raw input string: domain, homepage URL or store folder URL).
 */
export async function auditStore(rawStoreUrl, options = {}) {
  const ctx = options.ctx ?? createAuditContext(options);
  return auditStoreWithContext(rawStoreUrl, ctx);
}

export async function auditStoreWithContext(rawStoreUrl, ctx) {
  const auditedAt = new Date().toISOString();
  let baseUrl;
  try {
    baseUrl = normalizeStoreBase(rawStoreUrl);
  } catch (err) {
    return buildErrorRecord({ rawUrl: String(rawStoreUrl ?? ''), error: err, auditedAt });
  }
  const schemeGiven = /^[a-z][a-z0-9+.-]*:/i.test(String(rawStoreUrl ?? '').trim());
  let record = await auditAtBase(rawStoreUrl, baseUrl, ctx);
  // If the user gave a bare domain and https failed at the network level, retry over http.
  if (
    !schemeGiven &&
    baseUrl.startsWith('https://') &&
    record.auditStatus === 'error' &&
    record.error?.code === 'NETWORK_ERROR'
  ) {
    const httpBase = `http://${baseUrl.slice('https://'.length)}`;
    const retry = await auditAtBase(rawStoreUrl, httpBase, ctx);
    if (retry.auditStatus !== 'error') {
      retry.warnings.push({ code: 'HTTP_FALLBACK', severity: 'low', message: 'HTTPS failed; the store was reached over plain HTTP.' });
      record = retry;
    }
  }
  return record;
}

/* -------------------------------------------------------------------------- */
/* Batch with concurrency limit                                               */
/* -------------------------------------------------------------------------- */

/**
 * Audit many stores with a bounded worker pool.
 *
 * @param {string[]} storeUrls
 * @param {object} [options] DEFAULT_AUDIT_OPTIONS + maxConcurrency (+ ctx/allowLoopback/stateStore)
 * @param {(result: object, index: number) => (boolean|void|Promise<boolean|void>)} [onResult]
 *        Return true to stop scheduling further stores (e.g. charge limit reached).
 * @returns {Promise<object[]>} results in input order
 */
export async function auditStores(storeUrls, options = {}, onResult = null) {
  const ctx = options.ctx ?? createAuditContext(options);
  const list = (storeUrls || []).map((u) => String(u ?? '').trim()).filter(Boolean);
  const concurrency = Math.max(1, Math.min(Number(ctx.cfg.maxConcurrency) || 1, 20));
  const results = new Array(list.length);
  let nextIndex = 0;
  let stopped = false;

  const worker = async () => {
    while (!stopped) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= list.length) return;
      let result;
      try {
        result = await auditStoreWithContext(list[index], ctx);
      } catch (err) {
        result = buildErrorRecord({ rawUrl: list[index], error: err, auditedAt: new Date().toISOString() });
      }
      results[index] = result;
      if (onResult) {
        const stop = await onResult(result, index);
        if (stop === true) stopped = true;
      }
    }
  };

  const workerCount = Math.min(concurrency, Math.max(1, list.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results.filter(Boolean);
}

export { trimBaseUrl, shopifyFeedUrl, wooFeedUrl, hostOf };
