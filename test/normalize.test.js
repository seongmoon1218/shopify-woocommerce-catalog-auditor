import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripHtmlToText,
  countWords,
  parsePrice,
  normalizeShopifyProduct,
  normalizeWooProduct,
  normalizeCatalogItems,
} from '../src/normalize.js';

test('stripHtmlToText removes tags, scripts and styles and decodes entities', () => {
  const html = '<style>.a{color:red}</style><script>alert(1)</script><p>Men&#8217;s <b>Runner</b> &amp; friends&nbsp;&nbsp;now</p><!-- hidden -->';
  assert.equal(stripHtmlToText(html), "Men’s Runner & friends now");
  assert.equal(stripHtmlToText(null), '');
  assert.equal(stripHtmlToText(''), '');
});

test('countWords counts latin words and CJK characters', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('one two three'), 3);
  assert.equal(countWords('  spaced   out\nwords '), 3);
  assert.equal(countWords('안녕하세요 세계'), 7);
  assert.equal(countWords('hello 세계'), 3);
});

test('parsePrice handles strings, currency symbols, thousands separators and invalid values', () => {
  assert.equal(parsePrice('50.00'), 50);
  assert.equal(parsePrice('$1,299.99'), 1299.99);
  assert.equal(parsePrice('0'), 0);
  assert.equal(parsePrice(12.5), 12.5);
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice(null), null);
  assert.equal(parsePrice(undefined), null);
  assert.equal(parsePrice('free'), null);
});

test('normalizeShopifyProduct maps a variant product to the internal shape', () => {
  const p = normalizeShopifyProduct({
    id: 123,
    title: ' Runner NZ ',
    handle: 'runner-nz',
    body_html: `<p>${Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')}</p>`,
    vendor: 'Allbirds',
    product_type: 'Shoes',
    tags: 'shoes, wool, ',
    variants: [
      { id: 1, title: '8', sku: 'A-8', price: '50.00', compare_at_price: '60.00', available: true },
      { id: 2, title: '9', sku: 'A-9', price: '55.00', compare_at_price: null, available: false },
    ],
    images: [
      { id: 11, src: 'https://cdn.example.com/a.jpg' },
      { id: 12, src: 'https://cdn.example.com/b.jpg' },
    ],
  });
  assert.equal(p.id, '123');
  assert.equal(p.title, 'Runner NZ');
  assert.equal(p.urlPath, '/products/runner-nz');
  assert.equal(p.productType, 'Shoes');
  assert.equal(p.vendor, 'Allbirds');
  assert.deepEqual(p.tags, ['shoes', 'wool']);
  assert.equal(p.descriptionWords, 40);
  assert.equal(p.imagesCount, 2);
  assert.equal(p.altKnown, false);
  assert.equal(p.imagesMissingAlt, null);
  assert.equal(p.variantCount, 2);
  assert.equal(p.priceMin, 50);
  assert.equal(p.priceMax, 55);
  assert.equal(p.onSale, true);
  assert.equal(p.zeroPrice, false);
  assert.equal(p.invalidCompareAt, false);
  assert.equal(p.available, true);
  assert.equal(p.missingSku, false);
  assert.equal(p.skuCheckable, true);
  assert.equal(p.variants[0].compareAtPrice, 60);
  assert.equal(p.variants[1].compareAtPrice, null);
});

test('normalizeShopifyProduct flags zero prices, invalid compare-at prices, missing SKU and alt text when present', () => {
  const p = normalizeShopifyProduct({
    id: 9,
    title: 'Bad',
    handle: 'bad',
    body_html: '',
    variants: [
      { id: 1, sku: '', price: '0.00', compare_at_price: null, available: true },
      { id: 2, sku: 'S-2', price: '50.00', compare_at_price: '40.00', available: false },
    ],
    images: [{ src: 'a.jpg', alt: '' }, { src: 'b.jpg', alt: 'ok' }],
  });
  assert.equal(p.descriptionWords, 0);
  assert.equal(p.zeroPrice, true);
  assert.equal(p.invalidCompareAt, true);
  assert.equal(p.onSale, false);
  assert.equal(p.missingSku, true);
  assert.equal(p.available, true);
  assert.equal(p.altKnown, true);
  assert.equal(p.imagesMissingAlt, 1);
  assert.equal(p.productType, null);
  assert.equal(p.urlPath, '/products/bad');
});

test('normalizeWooProduct decodes minor units, alt text, sale prices, categories and variable products', () => {
  const shirt = normalizeWooProduct({
    id: 101,
    name: 'Woo Shirt',
    slug: 'woo-shirt',
    type: 'simple',
    permalink: 'https://shop.example/product/woo-shirt/',
    sku: 'WS-1',
    description: `<p>${Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')}</p>`,
    short_description: '',
    on_sale: true,
    prices: { price: '5000', regular_price: '6000', sale_price: '5000', currency_code: 'USD', currency_minor_unit: 2 },
    images: [{ id: 1, src: 'a.jpg', alt: 'front' }, { id: 2, src: 'b.jpg', alt: '' }],
    categories: [{ id: 1, name: 'Clothing' }],
    tags: [{ id: 1, name: 'shirts' }],
    variations: [],
    is_in_stock: true,
  });
  assert.equal(shirt.id, '101');
  assert.equal(shirt.url, 'https://shop.example/product/woo-shirt/');
  assert.equal(shirt.descriptionWords, 40);
  assert.equal(shirt.priceMin, 50);
  assert.equal(shirt.onSale, true);
  assert.equal(shirt.variants[0].compareAtPrice, 60);
  assert.equal(shirt.altKnown, true);
  assert.equal(shirt.imagesMissingAlt, 1);
  assert.deepEqual(shirt.categories, ['Clothing']);
  assert.equal(shirt.variantCount, 1);
  assert.equal(shirt.skuCheckable, true);
  assert.equal(shirt.missingSku, false);
  assert.equal(shirt.available, true);

  const variable = normalizeWooProduct({
    id: 103,
    name: 'Hoodie',
    type: 'variable',
    sku: '',
    description: '',
    short_description: '<p>short fallback text used for the description</p>',
    on_sale: false,
    prices: { price: '4000', regular_price: '4000', sale_price: '4000', currency_code: 'USD', currency_minor_unit: 2 },
    images: [{ src: 'x.jpg', alt: '' }],
    categories: [{ name: 'Clothing' }],
    variations: [{ id: 1 }, { id: 2 }],
    is_in_stock: false,
  });
  assert.equal(variable.priceMin, 40);
  assert.equal(variable.variantCount, 2);
  assert.equal(variable.skuCheckable, false);
  assert.equal(variable.missingSku, false);
  assert.equal(variable.descriptionWords, 7);
  assert.equal(variable.available, false);
  assert.equal(variable.imagesMissingAlt, 1);

  const zero = normalizeWooProduct({
    id: 102,
    name: 'Zero',
    type: 'simple',
    sku: '',
    prices: { price: '0', regular_price: '0', sale_price: '0', currency_minor_unit: 2 },
    images: [],
    categories: [],
    is_in_stock: true,
  });
  assert.equal(zero.zeroPrice, true);
  assert.equal(zero.missingSku, true);
  assert.equal(zero.altKnown, false);
  assert.equal(zero.imagesMissingAlt, null);
  assert.equal(zero.priceMin, 0);
});

test('normalizeCatalogItems dispatches by platform and tolerates junk', () => {
  assert.equal(normalizeCatalogItems('shopify', [{ id: 1, title: 'A', variants: [] }]).length, 1);
  assert.equal(normalizeCatalogItems('woocommerce', [{ id: 2, name: 'B' }]).length, 1);
  assert.deepEqual(normalizeCatalogItems('unknown', [{ id: 1 }]), []);
  assert.deepEqual(normalizeCatalogItems('shopify', null), []);
});
