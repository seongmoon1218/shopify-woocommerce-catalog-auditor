import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditStore,
  auditStores,
  normalizeStoreBase,
  DEFAULT_AUDIT_OPTIONS,
} from '../src/auditor.js';
import { stateKeyFor } from '../src/diff.js';
import { startMockServer, defaultShopifyProducts } from './helpers/mock-server.js';

function memoryStore() {
  const map = new Map();
  return {
    map,
    async getValue(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setValue(key, value) {
      map.set(key, value);
    },
  };
}

const baseOptions = {
  allowLoopback: true,
  maxProductsPerStore: 500,
  sampleProductPages: 1,
  trackChanges: false,
};

test('normalizeStoreBase accepts bare domains, homepages and store folders', () => {
  assert.equal(normalizeStoreBase('allbirds.com'), 'https://allbirds.com');
  assert.equal(normalizeStoreBase('https://www.allbirds.com/'), 'https://www.allbirds.com');
  assert.equal(normalizeStoreBase('https://shop.example.com/shop/?utm=x#top'), 'https://shop.example.com/shop');
  assert.equal(normalizeStoreBase('http://127.0.0.1:8080/woo/'), 'http://127.0.0.1:8080/woo');
  assert.throws(() => normalizeStoreBase('ftp://example.com'), (err) => err.code === 'BLOCKED_PROTOCOL');
  assert.throws(() => normalizeStoreBase('http://localhost:3000'), (err) => err.code === 'SSRF_BLOCKED');
});

test('audits a good Shopify store: pagination, score, storefront and sample product page', async () => {
  const mock = await startMockServer();
  try {
    const rec = await auditStore(`${mock.baseUrl}/shopify`, baseOptions);
    assert.equal(rec.auditStatus, 'audited');
    assert.equal(rec.platform, 'shopify');
    assert.equal(rec.currency, 'USD');
    assert.equal(rec.chargeable, true);
    assert.equal(rec.productCount, 300);
    assert.equal(rec.variantCount, 600);
    assert.equal(rec.pagesFetched, 2);
    assert.equal(rec.productsTruncated, false);
    assert.equal(rec.catalogScore, 98);
    assert.equal(rec.catalogGrade, 'A');
    assert.deepEqual(rec.scoreBreakdown, {
      dataQualityScore: 70,
      seoScore: 17.6,
      trustScore: 10,
      maxPoints: { dataQuality: 70, seo: 20, trust: 10 },
      total: 98,
    });
    // the only issue on the http mock is NO_HTTPS (weight 4 / 34 * 20 = 2.4)
    assert.deepEqual(rec.issues.map((i) => i.code), ['NO_HTTPS']);
    assert.equal(rec.issues[0].impact, 2.4);

    assert.equal(rec.priceSummary.currency, 'USD');
    assert.equal(rec.priceSummary.min, 50);
    assert.equal(rec.priceSummary.max, 55);
    assert.equal(rec.priceSummary.onSaleProducts, 60);
    assert.equal(rec.priceSummary.onSalePercent, 20);
    assert.equal(rec.priceSummary.outOfStockProducts, 30);
    assert.equal(rec.priceSummary.outOfStockPercent, 10);

    assert.ok(rec.storefront.checked);
    assert.equal(rec.storefront.homepage.ok, true);
    assert.equal(rec.storefront.homepage.title, 'Mock Store — Shoes and Apparel Online');
    assert.equal(rec.storefront.homepage.policies.refundPolicy, `${mock.baseUrl}/shopify/pages/refund-policy`);
    assert.equal(rec.storefront.homepage.policies.contactPage, `${mock.baseUrl}/shopify/pages/contact`);
    assert.equal(rec.storefront.sitemap.exists, true);
    assert.equal(rec.storefront.sitemap.type, 'urlset');
    assert.equal(rec.storefront.sitemap.urlCount, 3);
    assert.equal(rec.storefront.robotsTxt.exists, false);
    assert.ok(rec.warnings.some((w) => w.code === 'ROBOTS_TXT_MISSING'));

    assert.equal(rec.sampleProductPages.length, 1);
    const sample = rec.sampleProductPages[0];
    assert.equal(sample.ok, true);
    assert.equal(sample.url, `${mock.baseUrl}/shopify/products/product-1`);
    assert.equal(sample.structuredData.found, true);
    assert.deepEqual(sample.structuredData.missingFields, []);
    assert.equal(sample.imagesCount, 2);
    assert.equal(sample.imagesMissingAlt, 0);
    assert.equal(rec.metrics.altText.known, false);
    assert.equal(rec.changes.status, 'disabled');
    assert.equal(rec.actorVersion, '0.1.0');
    assert.ok(!Number.isNaN(Date.parse(rec.auditedAt)));
    assert.match(rec.catalogHealthSummary, /Shopify store · 300 products · Catalog Health 98\/100 \(A\)/);
  } finally {
    await mock.close();
  }
});

test('maxProductsPerStore caps the catalog and marks it truncated', async () => {
  const mock = await startMockServer();
  try {
    const rec = await auditStore(`${mock.baseUrl}/shopify`, { ...baseOptions, maxProductsPerStore: 260, sampleProductPages: 0, checkStorefront: false });
    assert.equal(rec.productCount, 260);
    assert.equal(rec.pagesFetched, 2);
    assert.equal(rec.productsTruncated, true);
    assert.ok(rec.warnings.some((w) => w.code === 'CATALOG_TRUNCATED'));
    assert.equal(rec.storefront, null);
    assert.equal(rec.sampleProductPages.length, 0);
    assert.equal(rec.scoreBreakdown.seoScore, null);
    assert.equal(rec.scoreBreakdown.trustScore, null);
  } finally {
    await mock.close();
  }
});

test('audits a problem Shopify store and reports every catalog and storefront issue', async () => {
  const mock = await startMockServer();
  try {
    const rec = await auditStore(`${mock.baseUrl}/shopify-bad`, baseOptions);
    assert.equal(rec.auditStatus, 'audited');
    assert.equal(rec.platform, 'shopify');
    assert.equal(rec.productCount, 6);
    const byCode = Object.fromEntries(rec.issues.map((i) => [i.code, i]));
    assert.equal(byCode.MISSING_DESCRIPTION.affectedProducts, 1);
    assert.equal(byCode.THIN_DESCRIPTION.affectedProducts, 1);
    assert.equal(byCode.MISSING_IMAGES.affectedProducts, 1);
    assert.equal(byCode.SINGLE_IMAGE.affectedProducts, 2);
    assert.equal(byCode.MISSING_SKU.affectedProducts, 1);
    assert.equal(byCode.ZERO_PRICE.affectedProducts, 1);
    assert.equal(byCode.INVALID_COMPARE_AT_PRICE.affectedProducts, 1);
    assert.equal(byCode.DUPLICATE_TITLE.affectedProducts, 2);
    assert.equal(byCode.MISSING_CATEGORY.affectedProducts, 1);
    assert.equal(byCode.TITLE_TOO_LONG.affectedProducts, 1);
    // sampled product page (dup-1) has no Product JSON-LD and no alt text on its 2 images
    assert.equal(byCode.IMAGES_MISSING_ALT.affectedProducts, null);
    assert.equal(byCode.IMAGES_MISSING_ALT.sharePercent, 100);
    assert.ok(byCode.NO_PRODUCT_STRUCTURED_DATA);
    for (const code of ['MISSING_TITLE', 'MISSING_META_DESCRIPTION', 'MISSING_CANONICAL', 'MISSING_OG_IMAGE', 'MISSING_SITEMAP', 'MISSING_REFUND_POLICY', 'MISSING_SHIPPING_POLICY', 'MISSING_PRIVACY_POLICY', 'MISSING_TERMS_OF_SERVICE', 'MISSING_CONTACT_PAGE', 'NO_HTTPS']) {
      assert.ok(byCode[code], `expected ${code}`);
    }
    assert.equal(rec.catalogGrade, 'C');
    assert.equal(rec.catalogScore, 61);
    assert.ok(rec.topIssues.length <= 8);
    assert.equal(rec.topIssues[0].code, 'IMAGES_MISSING_ALT');
    assert.ok(rec.issues.every((i) => typeof i.fix === 'string' && i.fix.length > 10));
  } finally {
    await mock.close();
  }
});

test('audits a WooCommerce store via the Store API and reads alt text from the feed', async () => {
  const mock = await startMockServer();
  try {
    const rec = await auditStore(`${mock.baseUrl}/woo`, baseOptions);
    assert.equal(rec.auditStatus, 'audited');
    assert.equal(rec.platform, 'woocommerce');
    assert.equal(rec.currency, 'USD');
    assert.equal(rec.productCount, 3);
    assert.equal(rec.variantCount, 4);
    assert.equal(rec.catalogScore, 79);
    assert.equal(rec.catalogGrade, 'B');
    const byCode = Object.fromEntries(rec.issues.map((i) => [i.code, i]));
    assert.equal(byCode.MISSING_DESCRIPTION.affectedProducts, 1);
    assert.equal(byCode.MISSING_IMAGES.affectedProducts, 1);
    assert.equal(byCode.SINGLE_IMAGE.affectedProducts, 1);
    assert.equal(byCode.IMAGES_MISSING_ALT.affectedProducts, 1);
    assert.equal(byCode.IMAGES_MISSING_ALT.sharePercent, 50);
    assert.equal(byCode.MISSING_SKU.affectedProducts, 1);
    assert.equal(byCode.MISSING_SKU.sharePercent, 50);
    assert.equal(byCode.DUPLICATE_TITLE.affectedProducts, 2);
    assert.equal(byCode.ZERO_PRICE.affectedProducts, 1);
    assert.equal(byCode.MISSING_CATEGORY.affectedProducts, 1);
    assert.ok(!byCode.THIN_DESCRIPTION);
    assert.ok(!byCode.DUPLICATE_SKU);
    assert.equal(rec.metrics.altText.known, true);
    assert.equal(rec.metrics.altText.source, 'catalog');
    assert.equal(rec.priceSummary.onSaleProducts, 1);
    assert.equal(rec.priceSummary.outOfStockProducts, 1);
    assert.equal(rec.sampleProductPages[0].url, `${mock.baseUrl}/woo/product/woo-shirt/`);
    assert.equal(rec.sampleProductPages[0].structuredData.found, true);
  } finally {
    await mock.close();
  }
});

test('detects WooCommerce through the ?rest_route= fallback when pretty permalinks are off', async () => {
  const mock = await startMockServer();
  try {
    const rec = await auditStore(`${mock.baseUrl}/woo-rest`, baseOptions);
    assert.equal(rec.auditStatus, 'audited');
    assert.equal(rec.platform, 'woocommerce');
    assert.equal(rec.productCount, 3);
    assert.ok(mock.requests.some((r) => r.path.includes('rest_route=/wc/store/v1/products')));
  } finally {
    await mock.close();
  }
});

test('non-ecommerce sites and empty catalogs are not_supported and never chargeable', async () => {
  const mock = await startMockServer();
  try {
    const notStore = await auditStore(`${mock.baseUrl}/not-store`, baseOptions);
    assert.equal(notStore.auditStatus, 'not_supported');
    assert.equal(notStore.chargeable, false);
    assert.equal(notStore.skipReason, 'NOT_ECOMMERCE_FEED');
    assert.equal(notStore.error.code, 'NOT_ECOMMERCE_FEED');
    assert.equal(notStore.rejectedFeeds.length, 3);
    assert.ok(notStore.rejectedFeeds.every((r) => r.statusCode === 404));

    const beta = await auditStore(`${mock.baseUrl}/beta`, baseOptions);
    assert.equal(beta.auditStatus, 'not_supported');
    assert.equal(beta.skipReason, 'EMPTY_CATALOG');
    assert.equal(beta.chargeable, false);
  } finally {
    await mock.close();
  }
});

test('robots.txt disallow skips the store (free) and respectRobotsTxt=false overrides it', async () => {
  const mock = await startMockServer({ robotsTxt: 'User-agent: *\nDisallow: /\n' });
  try {
    const skipped = await auditStore(`${mock.baseUrl}/shopify`, baseOptions);
    assert.equal(skipped.auditStatus, 'skipped');
    assert.equal(skipped.skipReason, 'robots_disallowed');
    assert.equal(skipped.chargeable, false);
    assert.equal(skipped.skipped, true);
    assert.ok(!mock.requests.some((r) => r.pathname.endsWith('/products.json')), 'catalog feed must not be requested');

    const allowed = await auditStore(`${mock.baseUrl}/shopify`, { ...baseOptions, respectRobotsTxt: false, maxProductsPerStore: 5 });
    assert.equal(allowed.auditStatus, 'audited');
    assert.equal(allowed.productCount, 5);
  } finally {
    await mock.close();
  }
});

test('timeouts, SSRF blocks and redirect-to-metadata become free error records', async () => {
  const mock = await startMockServer({ slowMs: 1500 });
  try {
    const slow = await auditStore(`${mock.baseUrl}/slowshop`, { ...baseOptions, timeoutMs: 300, sampleProductPages: 0, checkStorefront: false });
    assert.equal(slow.auditStatus, 'error');
    assert.equal(slow.error.code, 'TIMEOUT');
    assert.equal(slow.chargeable, false);

    const redirected = await auditStore(`${mock.baseUrl}/redirectshop`, baseOptions);
    assert.equal(redirected.auditStatus, 'error');
    assert.equal(redirected.error.code, 'SSRF_BLOCKED');
    assert.equal(redirected.chargeable, false);

    const metadata = await auditStore('http://169.254.169.254/latest/meta-data/', baseOptions);
    assert.equal(metadata.auditStatus, 'error');
    assert.equal(metadata.error.code, 'SSRF_BLOCKED');
    assert.equal(metadata.chargeable, false);

    const invalid = await auditStore('http://[bad-url', baseOptions);
    assert.equal(invalid.auditStatus, 'error');
    assert.equal(invalid.error.code, 'INVALID_URL');
  } finally {
    await mock.close();
  }
});

test('change tracking stores a baseline, then reports new/removed/price/stock changes', async () => {
  const list = defaultShopifyProducts(4);
  const mock = await startMockServer({ shopifyProducts: list });
  const store = memoryStore();
  const opts = { ...baseOptions, maxProductsPerStore: 500, sampleProductPages: 0, checkStorefront: false, trackChanges: true, stateStore: store };
  try {
    const first = await auditStore(`${mock.baseUrl}/shopify`, opts);
    assert.equal(first.changes.status, 'baseline');
    assert.equal(first.changes.counts.totalChanges, 0);
    const key = stateKeyFor(`${mock.baseUrl}/shopify`);
    assert.equal(store.map.has(key), true);
    assert.equal(store.map.get(key).productCount, 4);

    const second = await auditStore(`${mock.baseUrl}/shopify`, opts);
    assert.equal(second.changes.status, 'compared');
    assert.equal(second.changes.counts.totalChanges, 0);

    const next = defaultShopifyProducts(4).filter((p) => p.id !== 1004);
    next[0].variants[0].price = '55.00'; // 50 -> 55 (+10%)
    next[0].variants[1].available = false; // variant out of stock, product stays available
    next[1].variants.forEach((v) => {
      v.available = false; // product out of stock
    });
    next.push({
      id: 1999,
      title: 'Brand New Product',
      handle: 'brand-new',
      body_html: `<p>${'word '.repeat(40)}</p>`,
      vendor: 'Mock Vendor',
      product_type: 'Shoes',
      tags: 'new',
      variants: [{ id: 9999, title: 'M', sku: 'NEW-1', price: '70.00', compare_at_price: null, available: true }],
      images: [{ id: 9998, position: 1, src: 'https://cdn.example.com/new.jpg', width: 800, height: 800 }],
    });
    mock.setShopifyProducts(next);

    const third = await auditStore(`${mock.baseUrl}/shopify`, opts);
    assert.equal(third.changes.status, 'compared');
    assert.equal(third.changes.counts.newProducts, 1);
    assert.equal(third.changes.newProducts[0].title, 'Brand New Product');
    assert.equal(third.changes.counts.removedProducts, 1);
    assert.equal(third.changes.removedProducts[0].id, '1004');
    assert.equal(third.changes.counts.priceChanges, 1);
    assert.equal(third.changes.priceChanges[0].oldPrice, 50);
    assert.equal(third.changes.priceChanges[0].newPrice, 55);
    assert.equal(third.changes.priceChanges[0].changePercent, 10);
    assert.equal(third.changes.counts.stockChanges, 2);
    assert.ok(third.changes.stockChanges.some((s) => s.scope === 'product' && s.change === 'out_of_stock'));
    assert.ok(third.changes.stockChanges.some((s) => s.scope === 'variant' && s.change === 'out_of_stock'));
    assert.equal(third.changes.counts.totalChanges, 5);
  } finally {
    await mock.close();
  }
});

test('a failing state store never fails the audit (warning only)', async () => {
  const mock = await startMockServer();
  const brokenStore = {
    async getValue() {
      throw new Error('kv down');
    },
    async setValue() {
      throw new Error('kv down');
    },
  };
  try {
    const rec = await auditStore(`${mock.baseUrl}/shopify`, { ...baseOptions, trackChanges: true, stateStore: brokenStore, maxProductsPerStore: 5 });
    assert.equal(rec.auditStatus, 'audited');
    assert.equal(rec.chargeable, true);
    assert.equal(rec.changes.status, 'error');
    assert.ok(rec.warnings.some((w) => w.code === 'STATE_STORE_FAILED'));
  } finally {
    await mock.close();
  }
});

test('auditStores honours maxConcurrency', async () => {
  const mock = await startMockServer({ delayMs: 80 });
  try {
    const stores = Array.from({ length: 6 }, (_, i) => `${mock.baseUrl}/shopify-${i + 1}`);
    const results = await auditStores(stores, { ...baseOptions, maxProductsPerStore: 1, sampleProductPages: 0, checkStorefront: false, maxConcurrency: 3 });
    assert.equal(results.length, 6);
    assert.ok(results.every((r) => r.auditStatus === 'audited'));
    assert.ok(mock.peakInFlight <= 3, `peak in-flight ${mock.peakInFlight} should not exceed 3`);
    assert.ok(mock.peakInFlight >= 2, `peak in-flight ${mock.peakInFlight} should show parallelism`);
  } finally {
    await mock.close();
  }
});

test('auditStores stops scheduling once onResult returns true (charge limit reached)', async () => {
  const mock = await startMockServer();
  try {
    const stores = Array.from({ length: 6 }, (_, i) => `${mock.baseUrl}/shopify-${i + 1}`);
    let calls = 0;
    const results = await auditStores(
      stores,
      { ...baseOptions, maxProductsPerStore: 1, sampleProductPages: 0, checkStorefront: false, maxConcurrency: 1 },
      async () => {
        calls += 1;
        return calls >= 2;
      },
    );
    assert.equal(results.length, 2);
  } finally {
    await mock.close();
  }
});

test('DEFAULT_AUDIT_OPTIONS exposes safe defaults', () => {
  assert.equal(DEFAULT_AUDIT_OPTIONS.maxProductsPerStore, 500);
  assert.equal(DEFAULT_AUDIT_OPTIONS.sampleProductPages, 1);
  assert.equal(DEFAULT_AUDIT_OPTIONS.checkStorefront, true);
  assert.equal(DEFAULT_AUDIT_OPTIONS.trackChanges, true);
  assert.equal(DEFAULT_AUDIT_OPTIONS.respectRobotsTxt, true);
  assert.equal(DEFAULT_AUDIT_OPTIONS.allowLoopback, false);
});
