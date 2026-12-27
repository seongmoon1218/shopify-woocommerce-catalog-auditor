/**
 * Storefront HTML analysis (homepage + sampled product pages + sitemap).
 * Uses cheerio only; no network I/O here.
 */

import * as cheerio from 'cheerio';

/* -------------------------------------------------------------------------- */
/* Body decoding                                                              */
/* -------------------------------------------------------------------------- */

/** Decode a response body using the Content-Type charset, then <meta charset>, else UTF-8. */
export function decodeBody(buffer, contentType = '') {
  let charset = null;
  const m = /charset\s*=\s*["']?([\w.-]+)/i.exec(contentType || '');
  if (m) charset = m[1];
  if (!charset) {
    const head = buffer.subarray(0, 4096).toString('latin1');
    const meta = /<meta[^>]+charset\s*=\s*["']?([\w.-]+)/i.exec(head);
    if (meta) charset = meta[1];
  }
  const label = (charset || 'utf-8').trim().toLowerCase();
  try {
    return new TextDecoder(label, { fatal: false }).decode(buffer);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  }
}

/* -------------------------------------------------------------------------- */
/* Small DOM helpers                                                          */
/* -------------------------------------------------------------------------- */

function metaContent($, { name = null, property = null } = {}) {
  let value = null;
  $('meta').each((_, el) => {
    if (value !== null) return;
    const n = String($(el).attr('name') ?? '').toLowerCase();
    const p = String($(el).attr('property') ?? '').toLowerCase();
    if ((name && n === name.toLowerCase()) || (property && p === property.toLowerCase())) {
      const c = $(el).attr('content');
      if (c !== undefined) value = String(c).trim();
    }
  });
  return value;
}

function toAbsolute(href, baseUrl) {
  if (!href) return null;
  try {
    return new URL(String(href).trim(), baseUrl).href;
  } catch {
    return null;
  }
}

function cleanText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/* -------------------------------------------------------------------------- */
/* JSON-LD                                                                    */
/* -------------------------------------------------------------------------- */

function flattenJsonLdNode(node, out, depth = 0) {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) {
    for (const item of node) flattenJsonLdNode(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  out.push(node);
  if (node['@graph']) flattenJsonLdNode(node['@graph'], out, depth + 1);
  for (const key of ['mainEntity', 'hasOfferCatalog', 'offers', 'itemListElement']) {
    if (node[key] && typeof node[key] === 'object') flattenJsonLdNode(node[key], out, depth + 1);
  }
}

function typesOf(node) {
  const raw = node?.['@type'];
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : [raw]).map((t) => String(t).replace(/^https?:\/\/schema\.org\//i, ''));
}

/** Extract every JSON-LD object from a cheerio document. */
export function extractJsonLd($) {
  const nodes = [];
  let parseErrors = 0;
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw || !raw.trim()) return;
    try {
      const parsed = JSON.parse(raw.trim());
      flattenJsonLdNode(parsed, nodes);
    } catch {
      parseErrors += 1;
    }
  });
  return { nodes, parseErrors };
}

function collectTypes(nodes) {
  const set = new Set();
  for (const node of nodes) {
    for (const t of typesOf(node)) if (t) set.add(t);
  }
  return [...set];
}

function offerList(productNode) {
  const offers = productNode?.offers;
  if (!offers) return [];
  const list = Array.isArray(offers) ? offers : [offers];
  const out = [];
  for (const offer of list) {
    if (!offer || typeof offer !== 'object') continue;
    if (offer.offers) out.push(...offerList(offer));
    else out.push(offer);
  }
  return out;
}

function hasValue(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/**
 * Inspect Product structured data on a product page.
 * @returns {{found: boolean, count: number, fields: object, missingFields: string[]}}
 */
export function analyzeProductStructuredData(nodes) {
  const products = nodes.filter((n) => {
    const t = typesOf(n);
    return t.includes('Product') || t.includes('ProductGroup');
  });
  if (products.length === 0) {
    return {
      found: false,
      count: 0,
      fields: { name: false, image: false, offers: false, price: false, currency: false, availability: false, identifier: false, brand: false },
      missingFields: ['name', 'image', 'offers', 'price', 'currency', 'availability', 'identifier', 'brand'],
    };
  }
  // Pick the richest Product node (most satisfied fields).
  const score = (p) => {
    const offers = offerList(p);
    let s = 0;
    if (hasValue(p.name)) s += 1;
    if (hasValue(p.image)) s += 1;
    if (offers.length) s += 1;
    if (offers.some((o) => hasValue(o.price) || hasValue(o.lowPrice))) s += 2;
    if (offers.some((o) => hasValue(o.priceCurrency))) s += 1;
    if (offers.some((o) => hasValue(o.availability))) s += 1;
    if (hasValue(p.sku) || hasValue(p.gtin) || hasValue(p.gtin13) || hasValue(p.gtin12) || hasValue(p.gtin14) || hasValue(p.mpn)) s += 1;
    if (hasValue(p.brand)) s += 1;
    return s;
  };
  const best = products.reduce((a, b) => (score(b) > score(a) ? b : a), products[0]);
  const offers = offerList(best);
  const fields = {
    name: hasValue(best.name),
    image: hasValue(best.image),
    offers: offers.length > 0,
    price: offers.some((o) => hasValue(o.price) || hasValue(o.lowPrice)),
    currency: offers.some((o) => hasValue(o.priceCurrency)),
    availability: offers.some((o) => hasValue(o.availability)),
    identifier:
      hasValue(best.sku) || hasValue(best.gtin) || hasValue(best.gtin13) || hasValue(best.gtin12) || hasValue(best.gtin14) || hasValue(best.mpn),
    brand: hasValue(best.brand),
  };
  const missingFields = Object.entries(fields)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  return { found: true, count: products.length, fields, missingFields };
}

/* -------------------------------------------------------------------------- */
/* Policy links                                                               */
/* -------------------------------------------------------------------------- */

const POLICY_PATTERNS = {
  refundPolicy: /refund|returns?\b|return[-_ ]?policy|money[-_ ]?back|exchange|반품|환불/i,
  shippingPolicy: /shipping|delivery|dispatch|배송/i,
  privacyPolicy: /privacy|개인정보/i,
  termsOfService: /terms|conditions|tos\b|이용약관|약관/i,
  contactPage: /contact|support|help[-_ ]?center|customer[-_ ]?service|문의|고객센터/i,
};

const POLICY_PATH_HINTS = {
  refundPolicy: /refund|return/i,
  shippingPolicy: /shipping|delivery/i,
  privacyPolicy: /privacy/i,
  termsOfService: /terms|conditions/i,
  contactPage: /contact/i,
};

/**
 * Find links to refund, shipping, privacy, terms and contact pages on a page.
 * A link whose URL path matches the policy keyword (strong) wins over a link
 * whose anchor text merely mentions it (weak, e.g. a "Free shipping" banner
 * that points to a collection).
 */
export function detectPolicyLinks($, baseUrl) {
  const strong = {
    refundPolicy: null,
    shippingPolicy: null,
    privacyPolicy: null,
    termsOfService: null,
    contactPage: null,
  };
  const weak = {
    refundPolicy: null,
    shippingPolicy: null,
    privacyPolicy: null,
    termsOfService: null,
    contactPage: null,
  };
  const origin = (() => {
    try {
      return new URL(baseUrl).origin;
    } catch {
      return null;
    }
  })();

  $('a[href]').each((_, el) => {
    const hrefRaw = String($(el).attr('href') ?? '').trim();
    if (!hrefRaw || hrefRaw.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(hrefRaw)) return;
    const abs = toAbsolute(hrefRaw, baseUrl);
    if (!abs) return;
    let parsed;
    try {
      parsed = new URL(abs);
    } catch {
      return;
    }
    if (origin && parsed.origin !== origin) return;
    const text = cleanText(`${$(el).text()} ${$(el).attr('aria-label') ?? ''} ${$(el).attr('title') ?? ''}`);
    const url = abs.split('#')[0];

    for (const key of Object.keys(strong)) {
      if (strong[key]) continue;
      if (POLICY_PATH_HINTS[key].test(parsed.pathname) && text.length <= 80) {
        strong[key] = url;
        continue;
      }
      if (!weak[key] && POLICY_PATTERNS[key].test(text) && text.length <= 80) {
        weak[key] = url;
      }
    }
  });

  const out = {};
  for (const key of Object.keys(strong)) out[key] = strong[key] || weak[key] || null;
  return out;
}

/* -------------------------------------------------------------------------- */
/* Page analyzers                                                             */
/* -------------------------------------------------------------------------- */

function basePageInfo($, finalUrl, headers = {}) {
  const title = cleanText($('title').first().text()) || null;
  const metaDescription = metaContent($, { name: 'description' });
  const canonicalRaw = $('link[rel="canonical"]').first().attr('href');
  const canonical = canonicalRaw ? toAbsolute(canonicalRaw, finalUrl) : null;
  const ogImage = metaContent($, { property: 'og:image' }) || metaContent($, { name: 'og:image' });
  const metaRobots = metaContent($, { name: 'robots' });
  const xRobotsTag = String(headers?.['x-robots-tag'] ?? '');
  const noindex = /noindex|\bnone\b/i.test(`${metaRobots ?? ''} ${xRobotsTag}`);
  return {
    title,
    titleLength: title ? title.length : 0,
    metaDescription,
    metaDescriptionLength: metaDescription ? metaDescription.length : 0,
    canonical,
    ogImage: ogImage ? toAbsolute(ogImage, finalUrl) : null,
    lang: $('html').attr('lang') ? String($('html').attr('lang')).trim() : null,
    metaRobots: metaRobots || null,
    noindex,
  };
}

export function analyzeHomepage(html, finalUrl, headers = {}) {
  const $ = cheerio.load(html ?? '');
  const base = basePageInfo($, finalUrl, headers);
  const { nodes, parseErrors } = extractJsonLd($);
  const h1Count = $('h1').length;
  const links = [];
  $('a[href]').each((_, el) => {
    const abs = toAbsolute($(el).attr('href'), finalUrl);
    if (abs && !links.includes(abs)) links.push(abs);
    if (links.length >= 500) return false;
    return undefined;
  });
  return {
    ...base,
    h1Count,
    viewport: metaContent($, { name: 'viewport' }),
    ogTitle: metaContent($, { property: 'og:title' }),
    jsonLdCount: nodes.length,
    jsonLdTypes: collectTypes(nodes),
    jsonLdParseErrors: parseErrors,
    policies: detectPolicyLinks($, finalUrl),
    linkCount: links.length,
  };
}

export function analyzeProductPage(html, finalUrl, headers = {}) {
  const $ = cheerio.load(html ?? '');
  const base = basePageInfo($, finalUrl, headers);
  const { nodes, parseErrors } = extractJsonLd($);
  const structuredData = analyzeProductStructuredData(nodes);
  const images = $('img').toArray();
  const missingAlt = images.filter((el) => {
    const alt = $(el).attr('alt');
    return alt === undefined || String(alt).trim() === '';
  }).length;
  const text = cleanText($('body').text());
  return {
    ...base,
    h1Count: $('h1').length,
    wordCount: text ? text.split(/\s+/).length : 0,
    jsonLdCount: nodes.length,
    jsonLdTypes: collectTypes(nodes),
    jsonLdParseErrors: parseErrors,
    structuredData,
    imagesCount: images.length,
    imagesMissingAlt: missingAlt,
  };
}

/* -------------------------------------------------------------------------- */
/* Sitemap                                                                    */
/* -------------------------------------------------------------------------- */

/** Parse a sitemap XML document: urlset vs sitemapindex and URL/child count. */
export function parseSitemap(xmlText) {
  const s = String(xmlText ?? '');
  const locCount = (s.match(/<loc>\s*[^<]+?\s*<\/loc>/gi) || []).length;
  const isIndex = /<sitemapindex[\s>]/i.test(s);
  const isUrlset = /<urlset[\s>]/i.test(s);
  let type = 'unknown';
  if (isIndex) type = 'sitemapindex';
  else if (isUrlset) type = 'urlset';
  return { type, urlCount: isIndex ? 0 : locCount, childSitemapCount: isIndex ? locCount : 0 };
}
