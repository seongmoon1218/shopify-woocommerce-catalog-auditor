/**
 * Catalog metrics, issue rules, Catalog Health Score and grades.
 * Pure functions only — no I/O.
 */

export const THRESHOLDS = Object.freeze({
  titleMin: 10,
  titleMax: 70,
  metaDescriptionMin: 50,
  metaDescriptionMax: 160,
  outOfStockHighShare: 0.3,
});

/* -------------------------------------------------------------------------- */
/* Issue catalogue                                                            */
/* -------------------------------------------------------------------------- */

/**
 * weight = maximum penalty points inside its category (before scaling to the
 * category's share of the 100-point score).
 */
export const ISSUE_CATALOG = Object.freeze({
  MISSING_DESCRIPTION: {
    category: 'catalog',
    title: 'Missing product description',
    weight: 12,
    fix: 'Write a unique description for each product (at least a short paragraph explaining what it is, who it is for and key specs). Empty descriptions hurt search rankings and conversions.',
  },
  THIN_DESCRIPTION: {
    category: 'catalog',
    title: 'Thin product description',
    weight: 8,
    fix: 'Expand short descriptions to at least the configured word threshold with benefits, materials, sizing and use cases.',
  },
  MISSING_IMAGES: {
    category: 'catalog',
    title: 'Products with no image',
    weight: 12,
    fix: 'Add at least one clear product photo to every product; products without images rarely get clicks or ads approval.',
  },
  SINGLE_IMAGE: {
    category: 'catalog',
    title: 'Products with only one image',
    weight: 4,
    fix: 'Add 2–5 images per product (front, detail, in-use, scale) to lift conversion rates.',
  },
  IMAGES_MISSING_ALT: {
    category: 'catalog',
    title: 'Product images without alt text',
    weight: 8,
    fix: 'Fill the alt text of every product image with a short descriptive phrase (what the product is, colour, variant). It helps image search and accessibility.',
  },
  MISSING_SKU: {
    category: 'catalog',
    title: 'Variants without SKU',
    weight: 8,
    fix: 'Give every variant a unique SKU — required for reliable inventory, marketplaces and product feeds.',
  },
  DUPLICATE_SKU: {
    category: 'catalog',
    title: 'Duplicate SKUs',
    weight: 6,
    fix: 'Make each SKU unique; duplicated SKUs break inventory sync, order routing and feed uploads.',
  },
  ZERO_PRICE: {
    category: 'catalog',
    title: 'Products priced at zero',
    weight: 8,
    fix: 'Set a real price (or mark the product as a free gift deliberately). Zero prices block checkout, ads and shopping feeds.',
  },
  INVALID_COMPARE_AT_PRICE: {
    category: 'catalog',
    title: 'Sale price is not lower than the regular price',
    weight: 4,
    fix: 'Fix compare-at / sale prices so the sale price is lower than the regular price, otherwise the discount badge is wrong or rejected by feeds.',
  },
  DUPLICATE_TITLE: {
    category: 'catalog',
    title: 'Duplicate product titles',
    weight: 5,
    fix: 'Make product titles unique (add variant, model or colour) so pages do not compete with each other in search.',
  },
  MISSING_CATEGORY: {
    category: 'catalog',
    title: 'Products without a product type / category',
    weight: 5,
    fix: 'Assign a product type (Shopify) or category (WooCommerce) to every product to power collections, filters and feeds.',
  },
  TITLE_TOO_LONG: {
    category: 'catalog',
    title: 'Product titles too long',
    weight: 2,
    fix: `Shorten product titles to about ${THRESHOLDS.titleMin}–${THRESHOLDS.titleMax} characters so they are not truncated in search results and collections.`,
  },
  NO_PRODUCTS: {
    category: 'catalog',
    title: 'Catalog is empty',
    weight: 10,
    fix: 'The public catalog endpoint returned zero products. Check that products are published and the catalog feed is not disabled.',
  },
  NO_HTTPS: {
    category: 'seo',
    title: 'Store is not served over HTTPS',
    weight: 4,
    fix: 'Install a TLS certificate and redirect all HTTP traffic to HTTPS.',
  },
  HOMEPAGE_ERROR: {
    category: 'seo',
    title: 'Homepage did not load',
    weight: 4,
    fix: 'The store homepage returned an error or timed out; check hosting, DNS and redirects.',
  },
  MISSING_TITLE: {
    category: 'seo',
    title: 'Homepage has no title tag',
    weight: 3,
    fix: 'Add a unique <title> to the homepage (brand + main product category + benefit).',
  },
  TITLE_LENGTH_OUT_OF_RANGE: {
    category: 'seo',
    title: 'Homepage title length is out of range',
    weight: 1,
    fix: `Keep the homepage title between about ${THRESHOLDS.titleMin} and ${THRESHOLDS.titleMax} characters.`,
  },
  MISSING_META_DESCRIPTION: {
    category: 'seo',
    title: 'Homepage has no meta description',
    weight: 3,
    fix: 'Add a 50–160 character meta description that mentions what the store sells and a reason to click.',
  },
  META_DESCRIPTION_LENGTH_OUT_OF_RANGE: {
    category: 'seo',
    title: 'Homepage meta description length is out of range',
    weight: 1,
    fix: `Keep the meta description between about ${THRESHOLDS.metaDescriptionMin} and ${THRESHOLDS.metaDescriptionMax} characters so it is not cut off.`,
  },
  MISSING_CANONICAL: {
    category: 'seo',
    title: 'Homepage has no canonical link',
    weight: 2,
    fix: 'Add <link rel="canonical"> to the homepage to consolidate duplicate URLs.',
  },
  MISSING_OG_IMAGE: {
    category: 'seo',
    title: 'Homepage has no Open Graph image',
    weight: 2,
    fix: 'Add og:image (1200×630) so shared links on social and chat apps show a preview image.',
  },
  MISSING_SITEMAP: {
    category: 'seo',
    title: 'No XML sitemap found',
    weight: 3,
    fix: 'Publish /sitemap.xml and declare it in robots.txt so search engines discover new products.',
  },
  NO_PRODUCT_STRUCTURED_DATA: {
    category: 'seo',
    title: 'Sampled product page has no Product structured data',
    weight: 5,
    fix: 'Add schema.org Product JSON-LD (name, image, offers with price/priceCurrency/availability, sku or gtin, brand) to product templates. Most themes/apps can output it automatically.',
  },
  INCOMPLETE_PRODUCT_STRUCTURED_DATA: {
    category: 'seo',
    title: 'Product structured data is incomplete',
    weight: 3,
    fix: 'Complete the Product JSON-LD fields listed in the issue details (price, currency, availability, image, identifier, brand) so Google and AI shopping agents can read the product.',
  },
  PRODUCT_PAGE_ERROR: {
    category: 'seo',
    title: 'Sampled product page did not load',
    weight: 3,
    fix: 'A product URL returned an error or timed out; check canonical product URLs and redirects.',
  },
  MISSING_REFUND_POLICY: {
    category: 'trust',
    title: 'Refund / return policy link not found',
    weight: 3,
    fix: 'Publish a refund policy and link it in the footer (required by payment providers and marketplaces).',
  },
  MISSING_SHIPPING_POLICY: {
    category: 'trust',
    title: 'Shipping policy link not found',
    weight: 2,
    fix: 'Publish a shipping/delivery policy with costs and times and link it in the footer.',
  },
  MISSING_PRIVACY_POLICY: {
    category: 'trust',
    title: 'Privacy policy link not found',
    weight: 2,
    fix: 'Publish a privacy policy and link it from the footer (required by GDPR/CCPA and ad platforms).',
  },
  MISSING_TERMS_OF_SERVICE: {
    category: 'trust',
    title: 'Terms of service link not found',
    weight: 2,
    fix: 'Publish terms of service and link them in the footer.',
  },
  MISSING_CONTACT_PAGE: {
    category: 'trust',
    title: 'Contact page link not found',
    weight: 1,
    fix: 'Link a contact page (email or form) from the homepage/footer for buyer trust and marketplace requirements.',
  },
});

const DATA_WEIGHT_TOTAL = Object.values(ISSUE_CATALOG)
  .filter((i) => i.category === 'catalog')
  .reduce((sum, i) => sum + i.weight, 0);
const SEO_WEIGHT_TOTAL = Object.values(ISSUE_CATALOG)
  .filter((i) => i.category === 'seo')
  .reduce((sum, i) => sum + i.weight, 0);
const TRUST_WEIGHT_TOTAL = Object.values(ISSUE_CATALOG)
  .filter((i) => i.category === 'trust')
  .reduce((sum, i) => sum + i.weight, 0);

export const CATEGORY_POINTS = Object.freeze({ catalog: 70, seo: 20, trust: 10 });

/* -------------------------------------------------------------------------- */
/* Metrics                                                                    */
/* -------------------------------------------------------------------------- */

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) * 50) / 100;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function normTitle(t) {
  return String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Compute raw catalog metrics from normalized products.
 *
 * @param {object[]} products normalized products (see normalize.js)
 * @param {object} [options] { thinDescriptionWords=30 }
 */
export function computeCatalogMetrics(products, options = {}) {
  const thinWords = Number.isFinite(options.thinDescriptionWords) ? options.thinDescriptionWords : 30;
  const list = Array.isArray(products) ? products : [];
  const productCount = list.length;

  const metrics = {
    productCount,
    variantCount: 0,
    missingDescription: 0,
    thinDescription: 0,
    missingImages: 0,
    singleImage: 0,
    altText: { known: false, source: 'none', productsChecked: 0, productsMissingAlt: 0, imagesMissingAlt: 0 },
    skuCheckableProducts: 0,
    missingSku: 0,
    duplicateSkuProducts: 0,
    duplicateSkuGroups: 0,
    zeroPrice: 0,
    invalidCompareAt: 0,
    duplicateTitleGroups: 0,
    duplicateTitleProducts: 0,
    missingCategory: 0,
    titleTooLong: 0,
    onSaleProducts: 0,
    outOfStockProducts: 0,
    priceMin: null,
    priceMax: null,
    priceMedian: null,
    categories: 0,
    vendors: 0,
    tagsUsed: 0,
  };

  if (productCount === 0) return metrics;

  const titleCounts = new Map();
  const skuCounts = new Map();
  const prices = [];
  const categories = new Set();
  const vendors = new Set();
  const tags = new Set();
  let altProducts = 0;
  let altProductsMissing = 0;
  let altImagesMissing = 0;
  let altKnown = false;
  let altChecked = 0;

  for (const p of list) {
    metrics.variantCount += Number.isFinite(p.variantCount) ? p.variantCount : 1;
    if (p.descriptionWords === 0) metrics.missingDescription += 1;
    else if (p.descriptionWords < thinWords) metrics.thinDescription += 1;
    if (p.imagesCount === 0) metrics.missingImages += 1;
    else if (p.imagesCount === 1) metrics.singleImage += 1;
    if (p.altKnown) {
      altKnown = true;
      altChecked += 1;
      if (p.imagesMissingAlt > 0) {
        altProductsMissing += 1;
        altImagesMissing += p.imagesMissingAlt;
      }
    }
    if (p.skuCheckable) {
      metrics.skuCheckableProducts += 1;
      if (p.missingSku) metrics.missingSku += 1;
    }
    if (p.zeroPrice) metrics.zeroPrice += 1;
    if (p.invalidCompareAt) metrics.invalidCompareAt += 1;
    if (p.onSale) metrics.onSaleProducts += 1;
    if (!p.available) metrics.outOfStockProducts += 1;
    if (p.title.length > THRESHOLDS.titleMax) metrics.titleTooLong += 1;
    if (!p.productType && (!p.categories || p.categories.length === 0)) metrics.missingCategory += 1;

    for (const v of p.variants || []) {
      if (v.price !== null && v.price !== undefined) prices.push(v.price);
    }
    if (p.variants.length === 0 && p.priceMin !== null) prices.push(p.priceMin);
    const key = normTitle(p.title);
    if (key) titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    for (const v of p.variants || []) {
      if (v.sku) {
        const skuKey = String(v.sku).trim().toLowerCase();
        skuCounts.set(skuKey, (skuCounts.get(skuKey) || 0) + 1);
      }
    }
    for (const c of p.categories || []) categories.add(c);
    if (p.vendor) vendors.add(p.vendor);
    for (const t of p.tags || []) tags.add(t);
  }

  for (const count of titleCounts.values()) {
    if (count > 1) {
      metrics.duplicateTitleGroups += 1;
      metrics.duplicateTitleProducts += count;
    }
  }
  // Duplicate SKUs: count products (not variants) whose SKU appears more than once.
  if (skuCounts.size > 0) {
    const dupSkus = new Set([...skuCounts.entries()].filter(([, count]) => count > 1).map(([sku]) => sku));
    metrics.duplicateSkuGroups = dupSkus.size;
    if (dupSkus.size > 0) {
      let productsAffected = 0;
      for (const p of list) {
        if ((p.variants || []).some((v) => v.sku && dupSkus.has(String(v.sku).trim().toLowerCase()))) productsAffected += 1;
      }
      metrics.duplicateSkuProducts = productsAffected;
    }
  }

  metrics.altText = {
    known: altKnown,
    source: altKnown ? 'catalog' : 'none',
    productsChecked: altChecked,
    productsMissingAlt: altProductsMissing,
    imagesMissingAlt: altImagesMissing,
  };
  metrics.priceMin = prices.length ? Math.min(...prices) : null;
  metrics.priceMax = prices.length ? Math.max(...prices) : null;
  metrics.priceMedian = median(prices);
  metrics.categories = categories.size;
  metrics.vendors = vendors.size;
  metrics.tagsUsed = tags.size;
  return metrics;
}

function sharePercent(count, total) {
  if (!total) return 0;
  return round1((count / total) * 100);
}

/* -------------------------------------------------------------------------- */
/* Severity / issue building                                                  */
/* -------------------------------------------------------------------------- */

export function severityFor(weight, share) {
  let base = weight >= 10 ? 'high' : weight >= 5 ? 'medium' : 'low';
  if (share !== null && share !== undefined) {
    if (share < 0.02 && base === 'high') base = 'medium';
    else if (share < 0.02 && base === 'medium') base = 'low';
  }
  return base;
}

function buildIssue(code, { affectedProducts = null, share = null, detail = null } = {}) {
  const def = ISSUE_CATALOG[code];
  if (!def) throw new Error(`Unknown issue code: ${code}`);
  const categoryPoints = CATEGORY_POINTS[def.category];
  const categoryWeightTotal =
    def.category === 'catalog' ? DATA_WEIGHT_TOTAL : def.category === 'seo' ? SEO_WEIGHT_TOTAL : TRUST_WEIGHT_TOTAL;
  const fraction = share === null ? 1 : Math.min(1, Math.max(0, share));
  const impact = round1((def.weight / categoryWeightTotal) * categoryPoints * fraction);
  return {
    code,
    category: def.category,
    title: def.title,
    severity: severityFor(def.weight, share),
    affectedProducts,
    sharePercent: share === null ? null : round1(share * 100),
    impact,
    fix: def.fix,
    detail,
  };
}

/* -------------------------------------------------------------------------- */
/* Evaluation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Evaluate a store audit and produce scores + issues.
 *
 * @param {object} input
 * @param {string} input.platform 'shopify' | 'woocommerce'
 * @param {object[]} input.products normalized products
 * @param {object|null} input.storefront see auditor.js (checked, homepage, sitemap, policies, robots)
 * @param {object[]} input.samplePages analyzed sample product pages
 * @param {object} [input.options] { thinDescriptionWords }
 */
export function evaluateStore({ platform, products, storefront = null, samplePages = [], options = {} }) {
  const metrics = computeCatalogMetrics(products, options);
  const total = metrics.productCount;
  const issues = [];
  const push = (code, opts = {}) => issues.push(buildIssue(code, opts));
  const shareOf = (count) => (total > 0 ? count / total : 0);
  const okSamples = (Array.isArray(samplePages) ? samplePages : []).filter((s) => s && s.ok);

  /* ---- Catalog data quality ---- */
  if (total === 0) {
    push('NO_PRODUCTS', { detail: 'The public catalog endpoint returned zero products.' });
  } else {
    if (metrics.missingDescription > 0) {
      push('MISSING_DESCRIPTION', { affectedProducts: metrics.missingDescription, share: shareOf(metrics.missingDescription), detail: `${metrics.missingDescription} of ${total} products have an empty description.` });
    }
    if (metrics.thinDescription > 0) {
      push('THIN_DESCRIPTION', { affectedProducts: metrics.thinDescription, share: shareOf(metrics.thinDescription), detail: `${metrics.thinDescription} of ${total} products have fewer than ${options.thinDescriptionWords ?? 30} words.` });
    }
    if (metrics.missingImages > 0) {
      push('MISSING_IMAGES', { affectedProducts: metrics.missingImages, share: shareOf(metrics.missingImages), detail: `${metrics.missingImages} of ${total} products have no image.` });
    }
    if (metrics.singleImage > 0) {
      push('SINGLE_IMAGE', { affectedProducts: metrics.singleImage, share: shareOf(metrics.singleImage), detail: `${metrics.singleImage} of ${total} products have only one image.` });
    }
    if (metrics.altText.known && metrics.altText.productsMissingAlt > 0) {
      const checked = metrics.altText.productsChecked || total;
      push('IMAGES_MISSING_ALT', {
        affectedProducts: metrics.altText.productsMissingAlt,
        share: checked > 0 ? metrics.altText.productsMissingAlt / checked : 0,
        detail: `${metrics.altText.productsMissingAlt} of ${checked} checked products have images with empty alt text (${metrics.altText.imagesMissingAlt} images).`,
      });
    } else if (!metrics.altText.known) {
      // Shopify products.json has no alt text: estimate from the sampled product page HTML.
      const withImages = okSamples.filter((s) => Number(s.imagesCount) > 0);
      const imagesTotal = withImages.reduce((sum, s) => sum + Number(s.imagesCount), 0);
      const imagesMissing = withImages.reduce((sum, s) => sum + Number(s.imagesMissingAlt), 0);
      if (imagesTotal > 0 && imagesMissing > 0) {
        push('IMAGES_MISSING_ALT', {
          affectedProducts: null,
          share: imagesMissing / imagesTotal,
          detail: `Sampled product pages: ${imagesMissing} of ${imagesTotal} <img> tags have empty alt text (${withImages.length} page(s) sampled).`,
        });
      }
    }
    if (metrics.skuCheckableProducts > 0 && metrics.missingSku > 0) {
      push('MISSING_SKU', { affectedProducts: metrics.missingSku, share: metrics.missingSku / metrics.skuCheckableProducts, detail: `${metrics.missingSku} of ${metrics.skuCheckableProducts} checkable products have a variant without SKU.` });
    }
    if (metrics.duplicateSkuProducts > 0) {
      push('DUPLICATE_SKU', { affectedProducts: metrics.duplicateSkuProducts, share: shareOf(metrics.duplicateSkuProducts), detail: `${metrics.duplicateSkuGroups} SKU(s) are used more than once (${metrics.duplicateSkuProducts} products).` });
    }
    if (metrics.zeroPrice > 0) {
      push('ZERO_PRICE', { affectedProducts: metrics.zeroPrice, share: shareOf(metrics.zeroPrice), detail: `${metrics.zeroPrice} of ${total} products are priced at 0.` });
    }
    if (metrics.invalidCompareAt > 0) {
      push('INVALID_COMPARE_AT_PRICE', { affectedProducts: metrics.invalidCompareAt, share: shareOf(metrics.invalidCompareAt), detail: `${metrics.invalidCompareAt} of ${total} products have a compare-at / sale price that is not lower than the regular price.` });
    }
    if (metrics.duplicateTitleProducts > 0) {
      push('DUPLICATE_TITLE', { affectedProducts: metrics.duplicateTitleProducts, share: shareOf(metrics.duplicateTitleProducts), detail: `${metrics.duplicateTitleGroups} title(s) are shared by ${metrics.duplicateTitleProducts} products.` });
    }
    if (metrics.missingCategory > 0) {
      push('MISSING_CATEGORY', { affectedProducts: metrics.missingCategory, share: shareOf(metrics.missingCategory), detail: `${metrics.missingCategory} of ${total} products have no ${platform === 'woocommerce' ? 'category' : 'product type'}.` });
    }
    if (metrics.titleTooLong > 0) {
      push('TITLE_TOO_LONG', { affectedProducts: metrics.titleTooLong, share: shareOf(metrics.titleTooLong), detail: `${metrics.titleTooLong} of ${total} product titles exceed ${THRESHOLDS.titleMax} characters.` });
    }
  }

  /* ---- Storefront SEO & trust ---- */
  let seoChecked = false;
  let trustChecked = false;
  if (storefront && storefront.checked) {
    seoChecked = true;
    const home = storefront.homepage;
    const https = home ? home.isHttps : storefront.isHttps;
    if (https === false) push('NO_HTTPS');
    if (storefront.homepageBlockedByRobots && !home) {
      // Homepage skipped because robots.txt disallows it: no homepage issues, policies cannot be verified.
    } else if (!home || home.ok === false) {
      push('HOMEPAGE_ERROR', { detail: storefront.homepageError ? `${storefront.homepageError.code}: ${storefront.homepageError.message}` : 'Homepage did not return HTTP 2xx.' });
    } else {
      trustChecked = true;
      if (!home.title) push('MISSING_TITLE');
      else if (home.titleLength < THRESHOLDS.titleMin || home.titleLength > THRESHOLDS.titleMax) {
        push('TITLE_LENGTH_OUT_OF_RANGE', { detail: `Homepage title is ${home.titleLength} characters: "${home.title}"` });
      }
      if (!home.metaDescription) push('MISSING_META_DESCRIPTION');
      else if (home.metaDescriptionLength < THRESHOLDS.metaDescriptionMin || home.metaDescriptionLength > THRESHOLDS.metaDescriptionMax) {
        push('META_DESCRIPTION_LENGTH_OUT_OF_RANGE', { detail: `Homepage meta description is ${home.metaDescriptionLength} characters.` });
      }
      if (!home.canonical) push('MISSING_CANONICAL');
      if (!home.ogImage) push('MISSING_OG_IMAGE');
      const policies = home.policies || {};
      if (!policies.refundPolicy) push('MISSING_REFUND_POLICY');
      if (!policies.shippingPolicy) push('MISSING_SHIPPING_POLICY');
      if (!policies.privacyPolicy) push('MISSING_PRIVACY_POLICY');
      if (!policies.termsOfService) push('MISSING_TERMS_OF_SERVICE');
      if (!policies.contactPage) push('MISSING_CONTACT_PAGE');
    }
    const sitemap = storefront.sitemap;
    if (!sitemap || !sitemap.exists) push('MISSING_SITEMAP', { detail: sitemap?.statusCode ? `Sitemap returned HTTP ${sitemap.statusCode}.` : 'No sitemap found.' });

    // Sampled product pages
    const failedSamples = (Array.isArray(samplePages) ? samplePages : []).filter((s) => s && !s.ok && !s.skipped);
    if (failedSamples.length > 0) {
      push('PRODUCT_PAGE_ERROR', { detail: failedSamples.map((s) => `${s.url}: ${s.error || `HTTP ${s.statusCode}`}`).join('; ') });
    }
    if (okSamples.length > 0) {
      const noStructured = okSamples.filter((s) => !s.structuredData?.found);
      if (noStructured.length === okSamples.length) {
        push('NO_PRODUCT_STRUCTURED_DATA', { detail: `${okSamples.length} of ${okSamples.length} sampled product pages have no schema.org Product JSON-LD.` });
      }
      const incomplete = okSamples.filter((s) => s.structuredData?.found && (s.structuredData.missingFields || []).length > 0);
      if (incomplete.length > 0) {
        const missing = [...new Set(incomplete.flatMap((s) => s.structuredData.missingFields))];
        push('INCOMPLETE_PRODUCT_STRUCTURED_DATA', { detail: `Missing fields: ${missing.join(', ')}.` });
      }
    }
  }

  /* ---- Category scores ---- */
  const penalty = (category) => issues.filter((i) => i.category === category).reduce((sum, i) => sum + i.impact, 0);
  const dataQualityScore = Math.max(0, Math.round((CATEGORY_POINTS.catalog - penalty('catalog')) * 10) / 10);
  let seoScore = null;
  let trustScore = null;
  if (seoChecked) seoScore = Math.max(0, Math.round((CATEGORY_POINTS.seo - penalty('seo')) * 10) / 10);
  if (trustChecked) trustScore = Math.max(0, Math.round((CATEGORY_POINTS.trust - penalty('trust')) * 10) / 10);

  let totalScore;
  if (seoChecked && trustChecked) totalScore = Math.round(dataQualityScore + seoScore + trustScore);
  else if (seoChecked) totalScore = Math.round(dataQualityScore + seoScore);
  else totalScore = Math.round((dataQualityScore / CATEGORY_POINTS.catalog) * 100);
  totalScore = Math.max(0, Math.min(100, totalScore));

  // Sort issues: biggest score impact first, then weight.
  issues.sort((a, b) => b.impact - a.impact || ISSUE_CATALOG[b.code].weight - ISSUE_CATALOG[a.code].weight);
  issues.forEach((issue, idx) => {
    issue.rank = idx + 1;
    if (issue.sharePercent === null) delete issue.sharePercent;
  });

  const catalogGrade = gradeForScore(totalScore);
  const scoreBreakdown = {
    dataQualityScore,
    seoScore,
    trustScore,
    maxPoints: { dataQuality: CATEGORY_POINTS.catalog, seo: CATEGORY_POINTS.seo, trust: CATEGORY_POINTS.trust },
    total: totalScore,
  };

  return {
    catalogScore: totalScore,
    catalogGrade,
    scoreBreakdown,
    metrics,
    issues,
    topIssues: issues.slice(0, 8),
    summaryText: buildSummaryText({ platform, metrics, catalogScore: totalScore, catalogGrade, issues }),
  };
}

export function gradeForScore(score) {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

export function buildSummaryText({ platform, metrics, catalogScore, catalogGrade, issues }) {
  const platformLabel = platform === 'woocommerce' ? 'WooCommerce' : platform === 'shopify' ? 'Shopify' : String(platform || 'Unknown');
  const top = issues.slice(0, 3).map((i) => (i.sharePercent !== undefined ? `${i.title} (${i.sharePercent}%)` : i.title));
  const parts = [
    `${platformLabel} store`,
    `${metrics.productCount} product${metrics.productCount === 1 ? '' : 's'}`,
    `Catalog Health ${catalogScore}/100 (${catalogGrade})`,
  ];
  if (top.length > 0) parts.push(`Top issues: ${top.join('; ')}`);
  else parts.push('No major issues found');
  return parts.join(' · ');
}

export const WEIGHT_TOTALS = Object.freeze({
  catalog: DATA_WEIGHT_TOTAL,
  seo: SEO_WEIGHT_TOTAL,
  trust: TRUST_WEIGHT_TOTAL,
});
