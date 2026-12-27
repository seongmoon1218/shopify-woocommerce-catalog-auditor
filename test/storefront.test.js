import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import {
  decodeBody,
  extractJsonLd,
  analyzeProductStructuredData,
  detectPolicyLinks,
  analyzeHomepage,
  analyzeProductPage,
  parseSitemap,
} from '../src/storefront.js';

test('decodeBody honours the charset header and falls back to UTF-8', () => {
  const utf8 = Buffer.from('<title>한글</title>', 'utf8');
  assert.match(decodeBody(utf8, 'text/html; charset=utf-8'), /한글/);
  assert.match(decodeBody(utf8, ''), /한글/);
});

test('extractJsonLd flattens @graph and arrays and counts parse errors', () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"A"},{"@type":"WebSite"}]}</script>
  <script type="application/ld+json">[{"@type":"Product","name":"P"},{"@type":["Product","Thing"]}]</script>
  <script type="application/ld+json">{not json</script>`;
  const $ = cheerio.load(html);
  const { nodes, parseErrors } = extractJsonLd($);
  assert.equal(parseErrors, 1);
  const types = nodes.flatMap((n) => (Array.isArray(n['@type']) ? n['@type'] : [n['@type']])).filter(Boolean);
  assert.ok(types.includes('Organization'));
  assert.ok(types.includes('WebSite'));
  assert.ok(types.includes('Product'));
  assert.ok(types.includes('Thing'));
});

const completeProductLd = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Runner',
  image: 'https://shop.example/img/runner.jpg',
  sku: 'RUN-1',
  brand: { '@type': 'Brand', name: 'Allbirds' },
  offers: { '@type': 'Offer', price: '50.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
};

test('analyzeProductStructuredData detects a complete Product and lists missing fields otherwise', () => {
  const complete = analyzeProductStructuredData([completeProductLd]);
  assert.equal(complete.found, true);
  assert.equal(complete.count, 1);
  assert.deepEqual(complete.missingFields, []);

  const partial = analyzeProductStructuredData([
    { '@type': 'Product', name: 'Runner', offers: { '@type': 'AggregateOffer', lowPrice: '50', priceCurrency: 'EUR' } },
  ]);
  assert.equal(partial.found, true);
  assert.equal(partial.fields.name, true);
  assert.equal(partial.fields.price, true);
  assert.equal(partial.fields.currency, true);
  assert.equal(partial.fields.availability, false);
  assert.deepEqual(partial.missingFields.sort(), ['availability', 'brand', 'identifier', 'image'].sort());

  const none = analyzeProductStructuredData([{ '@type': 'Organization', name: 'X' }]);
  assert.equal(none.found, false);
  assert.equal(none.missingFields.length, 8);
});

test('detectPolicyLinks prefers URL-path matches over anchor-text matches', () => {
  const html = `
    <a href="/collections/sale">Free shipping this week</a>
    <a href="/pages/returns">Returns</a>
    <a href="/pages/shipping-policy">Shipping</a>
    <a href="/pages/privacy">Privacy</a>
    <a href="/terms">Terms &amp; Conditions</a>
    <a href="/contact-us">Talk to us</a>
    <a href="https://other.example/privacy">External privacy</a>`;
  const $ = cheerio.load(html);
  const links = detectPolicyLinks($, 'https://shop.example/');
  assert.equal(links.refundPolicy, 'https://shop.example/pages/returns');
  assert.equal(links.shippingPolicy, 'https://shop.example/pages/shipping-policy');
  assert.equal(links.privacyPolicy, 'https://shop.example/pages/privacy');
  assert.equal(links.termsOfService, 'https://shop.example/terms');
  assert.equal(links.contactPage, 'https://shop.example/contact-us');
});

test('detectPolicyLinks returns nulls when no policy links exist', () => {
  const $ = cheerio.load('<a href="/shop">Shop</a><a href="#top">Top</a><a href="mailto:x@y.com">Mail</a>');
  const links = detectPolicyLinks($, 'https://shop.example/');
  assert.deepEqual(links, { refundPolicy: null, shippingPolicy: null, privacyPolicy: null, termsOfService: null, contactPage: null });
});

test('analyzeHomepage extracts SEO fields, JSON-LD types and noindex', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title>Mock Store — Shoes and Apparel Online</title>
    <meta name="description" content="Shop shoes and apparel from Mock Store.">
    <link rel="canonical" href="/">
    <meta property="og:image" content="https://shop.example/og.jpg">
    <meta name="robots" content="noindex,follow">
    <script type="application/ld+json">{"@type":"Organization","name":"Mock"}</script>
  </head><body><h1>Hi</h1><img src="a.jpg" alt=""></body></html>`;
  const home = analyzeHomepage(html, 'https://shop.example/', {});
  assert.equal(home.title, 'Mock Store — Shoes and Apparel Online');
  assert.equal(home.titleLength, 37);
  assert.equal(home.metaDescriptionLength, 39);
  assert.equal(home.canonical, 'https://shop.example/');
  assert.equal(home.ogImage, 'https://shop.example/og.jpg');
  assert.equal(home.lang, 'en');
  assert.equal(home.noindex, true);
  assert.equal(home.h1Count, 1);
  assert.ok(home.jsonLdTypes.includes('Organization'));

  const fromHeader = analyzeHomepage('<title>X</title>', 'https://shop.example/', { 'x-robots-tag': 'noindex' });
  assert.equal(fromHeader.noindex, true);
});

test('analyzeProductPage counts images missing alt and reads structured data', () => {
  const html = `<!doctype html><html><head><title>Runner | Shop</title>
    <script type="application/ld+json">${JSON.stringify(completeProductLd)}</script></head>
    <body><h1>Runner</h1><h1>Second heading</h1>
    <img src="a.jpg" alt="Runner front"><img src="b.jpg"><img src="c.jpg" alt="  ">
    <p>${Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ')}</p></body></html>`;
  const page = analyzeProductPage(html, 'https://shop.example/products/runner', {});
  assert.equal(page.h1Count, 2);
  assert.equal(page.imagesCount, 3);
  assert.equal(page.imagesMissingAlt, 2);
  assert.equal(page.structuredData.found, true);
  assert.deepEqual(page.structuredData.missingFields, []);
  assert.ok(page.wordCount >= 30);
});

test('parseSitemap distinguishes urlset and sitemapindex', () => {
  const urlset = parseSitemap('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://a.com/1</loc></url><url><loc>https://a.com/2</loc></url></urlset>');
  assert.equal(urlset.type, 'urlset');
  assert.equal(urlset.urlCount, 2);
  assert.equal(urlset.childSitemapCount, 0);

  const index = parseSitemap('<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap><sitemap><loc>https://a.com/s2.xml</loc></sitemap></sitemapindex>');
  assert.equal(index.type, 'sitemapindex');
  assert.equal(index.urlCount, 0);
  assert.equal(index.childSitemapCount, 2);

  const html = parseSitemap('<html><body>not a sitemap</body></html>');
  assert.equal(html.type, 'unknown');
});
