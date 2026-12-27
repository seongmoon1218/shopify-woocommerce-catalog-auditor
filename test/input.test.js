import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput, LIMITS } from '../src/input.js';

test('normalizeInput accepts Apify requestListSources objects and plain strings, deduping stores', () => {
  const { stores, errors, options } = normalizeInput({
    storeUrls: [
      { url: 'https://shop-a.com' },
      'https://shop-b.com/',
      'https://www.shop-a.com/',
      { url: 'https://shop-c.com/shop?x=1' },
      'shop-d.com',
    ],
  });
  assert.deepEqual(stores, ['https://shop-a.com', 'https://shop-b.com/', 'https://shop-c.com/shop?x=1', 'shop-d.com']);
  assert.equal(errors.length, 0);
  assert.equal(options.maxProductsPerStore, 500);
  assert.equal(options.sampleProductPages, 1);
  assert.equal(options.thinDescriptionWords, 30);
  assert.equal(options.checkStorefront, true);
  assert.equal(options.trackChanges, true);
  assert.equal(options.respectRobotsTxt, true);
  assert.equal(options.timeoutMs, 15000);
  assert.equal(options.maxResponseBytes, 2048 * 1024);
  assert.equal(options.maxConcurrency, 5);
  assert.equal(options.stateStoreName, 'catalog-auditor-state');
  assert.equal(options.allowLoopback, false);
});

test('normalizeInput reports invalid entries as errors without dropping valid ones', () => {
  const { stores, errors } = normalizeInput({
    storeUrls: ['https://ok.com', 'http://[bad', '', null, { foo: 'bar' }, { url: '   ' }, 'ftp://files.example.com/store'],
  });
  assert.deepEqual(stores, ['https://ok.com']);
  assert.equal(errors.length, 6);
  assert.ok(errors.slice(0, 5).every((e) => e.error.code === 'INVALID_URL'));
  assert.equal(errors[5].error.code, 'BLOCKED_PROTOCOL');
});

test('normalizeInput accepts the stores/startUrls aliases, strings and comma/newline separated values', () => {
  assert.deepEqual(normalizeInput({ stores: ['https://a.com', 'https://b.com'] }).stores, ['https://a.com', 'https://b.com']);
  assert.deepEqual(normalizeInput({ startUrls: ['https://a.com'] }).stores, ['https://a.com']);
  assert.deepEqual(normalizeInput({ storeUrls: 'https://a.com\nhttps://b.com, https://c.com' }).stores, ['https://a.com', 'https://b.com', 'https://c.com']);
  assert.deepEqual(normalizeInput({}).stores, []);
  assert.deepEqual(normalizeInput(null).stores, []);
});

test('normalizeInput clamps numeric options and honours boolean flags', () => {
  const { options } = normalizeInput({
    storeUrls: ['https://a.com'],
    maxProductsPerStore: 999999,
    sampleProductPages: 99,
    thinDescriptionWords: 2,
    requestTimeoutSecs: 999,
    maxResponseKb: 1,
    maxConcurrency: 100,
    respectRobotsTxt: false,
    checkStorefront: false,
    trackChanges: false,
    stateStoreName: '  my-watchlist  ',
  });
  assert.equal(options.maxProductsPerStore, LIMITS.maxProductsPerStore.max);
  assert.equal(options.sampleProductPages, LIMITS.sampleProductPages.max);
  assert.equal(options.thinDescriptionWords, LIMITS.thinDescriptionWords.min);
  assert.equal(options.timeoutMs, LIMITS.requestTimeoutSecs.max * 1000);
  assert.equal(options.maxResponseBytes, LIMITS.maxResponseKb.min * 1024);
  assert.equal(options.maxConcurrency, LIMITS.maxConcurrency.max);
  assert.equal(options.respectRobotsTxt, false);
  assert.equal(options.checkStorefront, false);
  assert.equal(options.trackChanges, false);
  assert.equal(options.stateStoreName, 'my-watchlist');

  const low = normalizeInput({ storeUrls: ['https://a.com'], maxProductsPerStore: 0, sampleProductPages: -5, requestTimeoutSecs: 0, maxResponseKb: 999999, maxConcurrency: 0 }).options;
  assert.equal(low.maxProductsPerStore, 1);
  assert.equal(low.sampleProductPages, 0);
  assert.equal(low.timeoutMs, LIMITS.requestTimeoutSecs.min * 1000);
  assert.equal(low.maxResponseBytes, LIMITS.maxResponseKb.max * 1024);
  assert.equal(low.maxConcurrency, 1);

  const badNumbers = normalizeInput({ storeUrls: ['https://a.com'], maxProductsPerStore: 'abc', maxConcurrency: null, stateStoreName: '' }).options;
  assert.equal(badNumbers.maxProductsPerStore, 500);
  assert.equal(badNumbers.maxConcurrency, 5);
  assert.equal(badNumbers.stateStoreName, 'catalog-auditor-state');
});

test('normalizeInput rejects non-array/non-string storeUrls and caps store count', () => {
  const bad = normalizeInput({ storeUrls: { url: 'https://a.com' } });
  assert.equal(bad.stores.length, 0);
  assert.equal(bad.errors[0].error.code, 'INVALID_URL');
});
