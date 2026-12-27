import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCatalogMetrics,
  evaluateStore,
  gradeForScore,
  severityFor,
  THRESHOLDS,
  WEIGHT_TOTALS,
  CATEGORY_POINTS,
} from '../src/scoring.js';
import { normalizeShopifyProduct, normalizeWooProduct } from '../src/normalize.js';
import { badShopifyProducts, defaultWooProducts } from './helpers/mock-server.js';

const badProducts = badShopifyProducts().map(normalizeShopifyProduct);
const wooProducts = defaultWooProducts('https://shop.example/woo').map(normalizeWooProduct);

test('computeCatalogMetrics counts Shopify catalog problems', () => {
  const m = computeCatalogMetrics(badProducts);
  assert.equal(m.productCount, 6);
  assert.equal(m.variantCount, 6);
  assert.equal(m.missingDescription, 1);
  assert.equal(m.thinDescription, 1);
  assert.equal(m.missingImages, 1);
  assert.equal(m.singleImage, 2);
  assert.equal(m.missingSku, 1);
  assert.equal(m.skuCheckableProducts, 6);
  assert.equal(m.zeroPrice, 1);
  assert.equal(m.invalidCompareAt, 1);
  assert.equal(m.duplicateTitleGroups, 1);
  assert.equal(m.duplicateTitleProducts, 2);
  assert.equal(m.missingCategory, 1);
  assert.equal(m.titleTooLong, 1);
  assert.equal(m.onSaleProducts, 0);
  assert.equal(m.outOfStockProducts, 0);
  assert.equal(m.priceMin, 0);
  assert.equal(m.priceMax, 50);
  assert.equal(m.priceMedian, 45);
  assert.equal(m.altText.known, false);
});

test('computeCatalogMetrics reads WooCommerce alt text, SKU checkability and duplicates', () => {
  const m = computeCatalogMetrics(wooProducts);
  assert.equal(m.productCount, 3);
  assert.equal(m.variantCount, 4);
  assert.equal(m.missingDescription, 1);
  assert.equal(m.thinDescription, 0);
  assert.equal(m.missingImages, 1);
  assert.equal(m.singleImage, 1);
  assert.equal(m.altText.known, true);
  assert.equal(m.altText.productsChecked, 2);
  assert.equal(m.altText.productsMissingAlt, 1);
  assert.equal(m.altText.imagesMissingAlt, 1);
  assert.equal(m.skuCheckableProducts, 2);
  assert.equal(m.missingSku, 1);
  assert.equal(m.zeroPrice, 1);
  assert.equal(m.duplicateTitleGroups, 1);
  assert.equal(m.duplicateTitleProducts, 2);
  assert.equal(m.missingCategory, 1);
  assert.equal(m.onSaleProducts, 1);
  assert.equal(m.outOfStockProducts, 1);
  assert.equal(m.priceMin, 0);
  assert.equal(m.priceMax, 50);
  assert.equal(m.priceMedian, 40);
});

test('computeCatalogMetrics detects duplicate SKUs across products', () => {
  const a = normalizeShopifyProduct({ id: 1, title: 'A', variants: [{ id: 1, sku: 'DUP' }, { id: 2, sku: 'X' }] });
  const b = normalizeShopifyProduct({ id: 2, title: 'B', variants: [{ id: 3, sku: 'dup ' }] });
  const m = computeCatalogMetrics([a, b]);
  assert.equal(m.duplicateSkuGroups, 1);
  assert.equal(m.duplicateSkuProducts, 2);
});

test('gradeForScore thresholds', () => {
  assert.equal(gradeForScore(100), 'A');
  assert.equal(gradeForScore(85), 'A');
  assert.equal(gradeForScore(84), 'B');
  assert.equal(gradeForScore(70), 'B');
  assert.equal(gradeForScore(69), 'C');
  assert.equal(gradeForScore(55), 'C');
  assert.equal(gradeForScore(54), 'D');
  assert.equal(gradeForScore(40), 'D');
  assert.equal(gradeForScore(39), 'F');
  assert.equal(gradeForScore(0), 'F');
});

test('severityFor downgrades tiny shares', () => {
  assert.equal(severityFor(12, 0.5), 'high');
  assert.equal(severityFor(12, 0.01), 'medium');
  assert.equal(severityFor(8, 0.5), 'medium');
  assert.equal(severityFor(8, 0.01), 'low');
  assert.equal(severityFor(2, 1), 'low');
  assert.equal(severityFor(12, null), 'high');
});

test('evaluateStore without storefront scores catalog data quality only', () => {
  const result = evaluateStore({ platform: 'shopify', products: badProducts, storefront: null, samplePages: [], options: { thinDescriptionWords: 30 } });
  const codes = result.issues.map((i) => i.code);
  for (const code of ['MISSING_DESCRIPTION', 'THIN_DESCRIPTION', 'MISSING_IMAGES', 'SINGLE_IMAGE', 'MISSING_SKU', 'ZERO_PRICE', 'INVALID_COMPARE_AT_PRICE', 'DUPLICATE_TITLE', 'MISSING_CATEGORY', 'TITLE_TOO_LONG']) {
    assert.ok(codes.includes(code), `missing issue ${code}`);
  }
  assert.equal(result.scoreBreakdown.seoScore, null);
  assert.equal(result.scoreBreakdown.trustScore, null);

  const byCode = Object.fromEntries(result.issues.map((i) => [i.code, i]));
  assert.equal(byCode.MISSING_DESCRIPTION.affectedProducts, 1);
  assert.equal(byCode.MISSING_DESCRIPTION.sharePercent, 16.7);
  assert.equal(byCode.MISSING_DESCRIPTION.impact, 1.5);
  assert.equal(byCode.DUPLICATE_TITLE.affectedProducts, 2);
  assert.equal(byCode.DUPLICATE_TITLE.sharePercent, 33.3);
  assert.equal(byCode.THIN_DESCRIPTION.severity, 'medium');

  const penalty = Math.round(result.issues.reduce((s, i) => s + i.impact, 0) * 10) / 10;
  assert.equal(result.scoreBreakdown.dataQualityScore, Math.round((CATEGORY_POINTS.catalog - penalty) * 10) / 10);
  assert.equal(result.scoreBreakdown.total, Math.round((result.scoreBreakdown.dataQualityScore / CATEGORY_POINTS.catalog) * 100));
  assert.equal(result.catalogScore, result.scoreBreakdown.total);
  assert.equal(result.catalogGrade, gradeForScore(result.catalogScore));
  assert.match(result.summaryText, /Shopify store · 6 products · Catalog Health \d+\/100 \(.\)/);
  assert.ok(result.issues.every((i, idx) => i.rank === idx + 1));
});

test('evaluateStore with a healthy storefront only reports NO_HTTPS (http mock) and adds SEO/trust points', () => {
  const storefront = {
    checked: true,
    isHttps: false,
    homepage: {
      ok: true,
      isHttps: false,
      title: 'Mock Store — Shoes and Apparel Online',
      titleLength: 35,
      metaDescription: 'Shop shoes, apparel and accessories from Mock Store. Free shipping over $50 and easy returns.',
      metaDescriptionLength: 91,
      canonical: 'https://shop.example/',
      ogImage: 'https://shop.example/og.jpg',
      policies: {
        refundPolicy: 'https://shop.example/refund',
        shippingPolicy: 'https://shop.example/shipping',
        privacyPolicy: 'https://shop.example/privacy',
        termsOfService: 'https://shop.example/terms',
        contactPage: 'https://shop.example/contact',
      },
    },
    homepageError: null,
    sitemap: { exists: true, type: 'urlset', urlCount: 3 },
  };
  const samplePages = [{ url: 'https://shop.example/products/p-1', ok: true, imagesCount: 2, imagesMissingAlt: 0, structuredData: { found: true, missingFields: [] } }];
  const result = evaluateStore({ platform: 'shopify', products: badProducts, storefront, samplePages, options: {} });
  const codes = result.issues.map((i) => i.code);
  assert.ok(codes.includes('NO_HTTPS'));
  for (const code of ['MISSING_TITLE', 'MISSING_META_DESCRIPTION', 'MISSING_CANONICAL', 'MISSING_OG_IMAGE', 'MISSING_SITEMAP', 'NO_PRODUCT_STRUCTURED_DATA', 'INCOMPLETE_PRODUCT_STRUCTURED_DATA', 'MISSING_REFUND_POLICY', 'MISSING_PRIVACY_POLICY', 'PRODUCT_PAGE_ERROR', 'HOMEPAGE_ERROR']) {
    assert.ok(!codes.includes(code), `unexpected issue ${code}`);
  }
  assert.equal(result.scoreBreakdown.seoScore, 17.6); // 20 - 4/34*20
  assert.equal(result.scoreBreakdown.trustScore, 10);
  assert.equal(result.catalogScore, Math.round(result.scoreBreakdown.dataQualityScore + 17.6 + 10));
});

test('evaluateStore reports storefront SEO, policy and structured-data problems', () => {
  const storefront = {
    checked: true,
    isHttps: false,
    homepage: {
      ok: true,
      isHttps: false,
      title: '',
      titleLength: 0,
      metaDescription: null,
      metaDescriptionLength: 0,
      canonical: null,
      ogImage: null,
      policies: { refundPolicy: null, shippingPolicy: null, privacyPolicy: null, termsOfService: null, contactPage: null },
    },
    homepageError: null,
    sitemap: { exists: false, statusCode: 404 },
  };
  const samplePages = [
    { url: 'https://shop.example/p/1', ok: true, imagesCount: 2, imagesMissingAlt: 2, structuredData: { found: false, missingFields: ['name'] } },
  ];
  const result = evaluateStore({ platform: 'woocommerce', products: wooProducts, storefront, samplePages, options: {} });
  const codes = result.issues.map((i) => i.code);
  for (const code of ['MISSING_TITLE', 'MISSING_META_DESCRIPTION', 'MISSING_CANONICAL', 'MISSING_OG_IMAGE', 'MISSING_SITEMAP', 'NO_PRODUCT_STRUCTURED_DATA', 'MISSING_REFUND_POLICY', 'MISSING_SHIPPING_POLICY', 'MISSING_PRIVACY_POLICY', 'MISSING_TERMS_OF_SERVICE', 'MISSING_CONTACT_PAGE', 'NO_HTTPS']) {
    assert.ok(codes.includes(code), `missing issue ${code}`);
  }
  assert.equal(result.scoreBreakdown.trustScore, 0);
  const seoPenalty = result.issues.filter((i) => i.category === 'seo').reduce((s, i) => s + i.impact, 0);
  assert.equal(result.scoreBreakdown.seoScore, Math.round((20 - seoPenalty) * 10) / 10);
  assert.ok(WEIGHT_TOTALS.seo > 0);
});

test('evaluateStore flags incomplete product structured data and product page errors', () => {
  const storefront = {
    checked: true,
    isHttps: true,
    homepage: {
      ok: true,
      isHttps: true,
      title: 'A reasonably sized store title for testing',
      titleLength: 40,
      metaDescription: 'x'.repeat(90),
      metaDescriptionLength: 90,
      canonical: 'https://shop.example/',
      ogImage: 'https://shop.example/og.jpg',
      policies: { refundPolicy: 'r', shippingPolicy: 's', privacyPolicy: 'p', termsOfService: 't', contactPage: 'c' },
    },
    homepageError: null,
    sitemap: { exists: true },
  };
  const samplePages = [
    { url: 'https://shop.example/p/1', ok: true, imagesCount: 1, imagesMissingAlt: 0, structuredData: { found: true, missingFields: ['brand', 'availability'] } },
  ];
  const result = evaluateStore({ platform: 'woocommerce', products: wooProducts, storefront, samplePages, options: {} });
  const incomplete = result.issues.find((i) => i.code === 'INCOMPLETE_PRODUCT_STRUCTURED_DATA');
  assert.ok(incomplete);
  assert.match(incomplete.detail, /brand/);
  const seoPenalty = result.issues.filter((i) => i.category === 'seo').reduce((s, i) => s + i.impact, 0);
  assert.equal(result.scoreBreakdown.seoScore, Math.round((20 - seoPenalty) * 10) / 10);
  assert.equal(seoPenalty, 1.8);

  const failed = evaluateStore({
    platform: 'woocommerce',
    products: wooProducts,
    storefront,
    samplePages: [{ url: 'https://shop.example/p/9', ok: false, statusCode: 404, error: 'HTTP 404' }],
    options: {},
  });
  const pageError = failed.issues.find((i) => i.code === 'PRODUCT_PAGE_ERROR');
  assert.ok(pageError);
  assert.match(pageError.detail, /HTTP 404/);

  // When the homepage itself fails, policies cannot be verified and trust is left out (null)
  const homeDown = evaluateStore({
    platform: 'woocommerce',
    products: wooProducts,
    storefront: { checked: true, isHttps: false, homepage: null, homepageError: { code: 'TIMEOUT', message: 'timed out' }, sitemap: { exists: true } },
    samplePages: [],
    options: {},
  });
  assert.ok(homeDown.issues.some((i) => i.code === 'HOMEPAGE_ERROR'));
  assert.ok(homeDown.issues.some((i) => i.code === 'NO_HTTPS'));
  assert.equal(homeDown.scoreBreakdown.trustScore, null);
  assert.equal(
    homeDown.catalogScore,
    Math.round(homeDown.scoreBreakdown.dataQualityScore + homeDown.scoreBreakdown.seoScore),
  );
});

test('evaluateStore respects thinDescriptionWords option and empty catalogs', () => {
  const products = [
    normalizeWooProduct({
      id: 1,
      name: 'Eight words product',
      type: 'simple',
      sku: 'X',
      description: 'one two three four five six seven eight',
      prices: { price: '1000', regular_price: '1000', sale_price: '1000', currency_minor_unit: 2 },
      images: [{ src: 'a', alt: 'a' }, { src: 'b', alt: 'b' }],
      categories: [{ name: 'C' }],
      is_in_stock: true,
    }),
  ];
  const strict = evaluateStore({ platform: 'woocommerce', products, storefront: null, samplePages: [], options: { thinDescriptionWords: 30 } });
  assert.ok(strict.issues.some((i) => i.code === 'THIN_DESCRIPTION'));
  const loose = evaluateStore({ platform: 'woocommerce', products, storefront: null, samplePages: [], options: { thinDescriptionWords: 5 } });
  assert.ok(!loose.issues.some((i) => i.code === 'THIN_DESCRIPTION'));
  assert.equal(loose.scoreBreakdown.dataQualityScore, 70);
  assert.equal(loose.catalogScore, 100);

  const empty = evaluateStore({ platform: 'woocommerce', products: [], storefront: null, samplePages: [], options: {} });
  assert.ok(empty.issues.some((i) => i.code === 'NO_PRODUCTS'));
  assert.equal(THRESHOLDS.titleMax, 70);
});
