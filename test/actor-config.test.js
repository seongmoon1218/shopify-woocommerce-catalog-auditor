import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTOR_NAME,
  ACTOR_VERSION,
  STORE_AUDITED_EVENT,
  STORE_AUDITED_PRICE_USD,
  FREE_TIER_EVENTS_PER_RUN,
  PRICING_PLAN,
} from '../src/pricing.js';
import { DEFAULT_AUDIT_OPTIONS } from '../src/auditor.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const readJson = (p) => JSON.parse(read(p));
const exists = (p) => fs.existsSync(path.join(root, p));

test('required Apify Store project files exist', () => {
  for (const file of [
    'Dockerfile',
    '.actor/actor.json',
    '.actor/input_schema.json',
    '.actor/dataset_schema.json',
    '.actor/output_schema.json',
    'README.md',
    'LICENSE',
    'package.json',
    'src/main.js',
    'src/auditor.js',
    'src/platform.js',
    'src/normalize.js',
    'src/storefront.js',
    'src/scoring.js',
    'src/diff.js',
    'src/safe-http.js',
    'src/robots.js',
    'src/input.js',
    'src/pricing.js',
    'examples/sample-output.json',
    'examples/sample-output.csv',
    'examples/live-output.json',
    'docs/DEPLOYMENT.md',
    'docs/MONETIZATION.md',
    'docs/TEST_RESULTS.txt',
    'docs/sample-output.json',
  ]) {
    assert.ok(exists(file), `${file} is missing`);
  }
  assert.match(read('Dockerfile'), /FROM apify\/actor-node:22/);
  assert.match(read('Dockerfile'), /npm install --omit=dev/);
  assert.match(read('Dockerfile'), /CMD \["npm", "start", "--silent"\]/);
  assert.match(read('LICENSE'), /MIT License/);
});

test('actor.json is a valid Actor definition wired to input, dataset and output schemas', () => {
  const actor = readJson('.actor/actor.json');
  assert.equal(actor.actorSpecification, 1);
  assert.equal(actor.name, ACTOR_NAME);
  assert.equal(ACTOR_NAME, 'shopify-woocommerce-catalog-auditor');
  assert.match(actor.version, /^\d+\.\d+$/);
  assert.ok(actor.title.includes('Shopify'));
  assert.ok(actor.title.includes('WooCommerce'));
  assert.ok(actor.description.includes('WooCommerce'));
  assert.equal(actor.input, './input_schema.json');
  assert.equal(actor.output, './output_schema.json');
  assert.equal(actor.storages.dataset, './dataset_schema.json');
  assert.equal(actor.dockerfile, '../Dockerfile');
  assert.equal(actor.readme, '../README.md');
  assert.ok(actor.minMemoryMbytes >= 128 && actor.maxMemoryMbytes <= 4096);
  assert.equal(actor.usesStandbyMode, false);
});

test('output_schema.json declares dataset + summary, each property typed string with a template', () => {
  const out = readJson('.actor/output_schema.json');
  assert.equal(out.actorOutputSchemaVersion, 1);
  assert.ok(out.title && out.description);
  const entries = Object.entries(out.properties);
  assert.ok(entries.length >= 2);
  for (const [name, prop] of entries) {
    assert.equal(prop.type, 'string', `${name}.type must be "string"`);
    assert.equal(typeof prop.template, 'string', `${name}.template missing`);
    assert.match(prop.template, /\{\{links\.(apiDefaultDatasetUrl|apiDefaultKeyValueStoreUrl)\}\}/, `${name}.template should use an Apify link variable`);
  }
  assert.ok(out.properties.dataset.template.includes('{{links.apiDefaultDatasetUrl}}/items'));
  assert.ok(out.properties.summary.template.includes('{{links.apiDefaultKeyValueStoreUrl}}/records/SUMMARY'));
});

test('input schema prefill is real working store URLs (never helloWorld) and defaults match the code', () => {
  const schema = readJson('.actor/input_schema.json');
  assert.equal(schema.schemaVersion, 1);
  assert.equal(schema.type, 'object');
  assert.ok(schema.required.includes('storeUrls'));

  const storeUrls = schema.properties.storeUrls;
  assert.equal(storeUrls.type, 'array');
  assert.equal(storeUrls.editor, 'requestListSources');
  assert.ok(Array.isArray(storeUrls.prefill) && storeUrls.prefill.length === 2);
  for (const entry of storeUrls.prefill) {
    const u = new URL(entry.url);
    assert.equal(u.protocol, 'https:');
    assert.ok(u.hostname.includes('.'), 'prefill should be a real domain');
  }
  assert.deepEqual(storeUrls.prefill.map((p) => new URL(p.url).hostname).sort(), ['demo.woostify.com', 'www.allbirds.com']);
  assert.ok(!/helloWorld|example\.invalid|localhost|127\.0\.0\.1/i.test(JSON.stringify(storeUrls.prefill)));

  for (const file of ['.actor/actor.json', '.actor/input_schema.json', '.actor/dataset_schema.json', '.actor/output_schema.json', 'examples/sample-output.json']) {
    assert.ok(!/helloWorld/.test(read(file)), `${file} must not contain helloWorld`);
  }

  const p = schema.properties;
  assert.equal(p.maxProductsPerStore.default, DEFAULT_AUDIT_OPTIONS.maxProductsPerStore);
  assert.equal(p.sampleProductPages.default, DEFAULT_AUDIT_OPTIONS.sampleProductPages);
  assert.equal(p.thinDescriptionWords.default, DEFAULT_AUDIT_OPTIONS.thinDescriptionWords);
  assert.equal(p.checkStorefront.default, DEFAULT_AUDIT_OPTIONS.checkStorefront);
  assert.equal(p.trackChanges.default, DEFAULT_AUDIT_OPTIONS.trackChanges);
  assert.equal(p.stateStoreName.default, 'catalog-auditor-state');
  assert.equal(p.respectRobotsTxt.default, true);
  assert.equal(p.requestTimeoutSecs.default * 1000, DEFAULT_AUDIT_OPTIONS.timeoutMs);
  assert.equal(p.maxResponseKb.default * 1024, DEFAULT_AUDIT_OPTIONS.maxResponseBytes);
  assert.equal(p.maxConcurrency.default, DEFAULT_AUDIT_OPTIONS.maxConcurrency);
});

test('dataset schema is draft-07, covers every record field and defines valid views', () => {
  const schema = readJson('.actor/dataset_schema.json');
  assert.equal(schema.actorSpecification, 1);
  assert.equal(schema.fields.$schema, 'http://json-schema.org/draft-07/schema#');
  assert.equal(schema.fields.type, 'object');
  const props = new Set(Object.keys(schema.fields.properties));

  for (const required of [
    'storeUrl', 'finalUrl', 'domain', 'platform', 'currency', 'auditStatus', 'ok', 'statusCode', 'isHttps', 'responseTimeMs',
    'pagesFetched', 'productCount', 'variantCount', 'productsTruncated', 'catalogScore', 'catalogGrade', 'scoreBreakdown',
    'priceSummary', 'metrics', 'issues', 'topIssues', 'storefront', 'sampleProductPages', 'changes', 'rejectedFeeds',
    'catalogHealthSummary', 'warnings', 'error', 'skipped', 'skipReason', 'chargeable', 'auditedAt', 'actorVersion',
  ]) {
    assert.ok(props.has(required), `dataset schema missing ${required}`);
    assert.ok(schema.fields.properties[required].type, `${required} must declare a type`);
  }
  for (const view of ['stores', 'issues', 'changes', 'catalog']) {
    assert.ok(schema.views[view], `missing view ${view}`);
    assert.ok(Array.isArray(schema.views[view].transformation.fields));
    for (const field of schema.views[view].transformation.fields) {
      if (field !== '*') assert.ok(props.has(field), `view ${view} references unknown field ${field}`);
    }
  }

  for (const file of ['examples/sample-output.json', 'examples/live-output.json']) {
    const records = readJson(file);
    assert.ok(Array.isArray(records) && records.length >= 2, file);
    for (const record of records) {
      for (const key of Object.keys(record)) {
        assert.ok(props.has(key), `${file}: record key ${key} is not in the dataset schema`);
      }
      assert.equal(record.actorVersion, ACTOR_VERSION);
      assert.ok(!Number.isNaN(Date.parse(record.auditedAt)));
      assert.ok(Number.isInteger(record.catalogScore) && record.catalogScore >= 0 && record.catalogScore <= 100);
      assert.ok(['A', 'B', 'C', 'D', 'F'].includes(record.catalogGrade));
    }
  }
});

test('sample output demonstrates every audit status, scoring, issues and change detection', () => {
  const records = readJson('examples/sample-output.json');
  assert.equal(records.length, 10);
  const statuses = new Set(records.map((r) => r.auditStatus));
  assert.deepEqual([...statuses].sort(), ['audited', 'error', 'not_supported', 'skipped']);

  const good = records.find((r) => r.storeUrl.endsWith('/shopify'));
  assert.equal(good.auditStatus, 'audited');
  assert.equal(good.platform, 'shopify');
  assert.equal(good.productCount, 300);
  assert.equal(good.catalogScore, 98);
  assert.equal(good.catalogGrade, 'A');
  assert.deepEqual(good.issues.map((i) => i.code), ['NO_HTTPS']);
  assert.equal(good.sampleProductPages[0].structuredData.found, true);

  const bad = records.find((r) => r.storeUrl.endsWith('/shopify-bad'));
  assert.equal(bad.catalogScore, 61);
  assert.equal(bad.catalogGrade, 'C');
  assert.ok(bad.topIssues.length === 8);
  assert.ok(bad.issues.every((i) => i.code && i.title && i.fix && i.severity && i.impact >= 0));

  const woo = records.find((r) => r.storeUrl.endsWith('/woo'));
  assert.equal(woo.platform, 'woocommerce');
  assert.equal(woo.productCount, 3);
  assert.equal(woo.catalogScore, 79);
  assert.equal(woo.catalogGrade, 'B');
  assert.equal(woo.metrics.altText.known, true);

  const compared = records.find((r) => r.changes.status === 'compared');
  assert.ok(compared, 'expected a compared change-tracking record');
  assert.equal(compared.changes.counts.newProducts, 1);
  assert.equal(compared.changes.counts.removedProducts, 1);
  assert.equal(compared.changes.counts.priceChanges, 1);
  assert.equal(compared.changes.counts.stockChanges, 2);
  assert.equal(compared.changes.counts.totalChanges, 5);

  const notSupported = records.filter((r) => r.auditStatus === 'not_supported');
  assert.equal(notSupported.length, 2);
  assert.deepEqual(notSupported.map((r) => r.skipReason).sort(), ['EMPTY_CATALOG', 'NOT_ECOMMERCE_FEED']);
  assert.ok(notSupported.every((r) => r.chargeable === false));

  const skipped = records.find((r) => r.auditStatus === 'skipped');
  assert.equal(skipped.skipReason, 'robots_disallowed');
  assert.equal(skipped.chargeable, false);

  const errors = records.filter((r) => r.auditStatus === 'error');
  assert.deepEqual(errors.map((e) => e.error.code).sort(), ['INVALID_URL', 'SSRF_BLOCKED', 'TIMEOUT']);
  assert.ok(errors.every((e) => e.chargeable === false));
  assert.ok(records.filter((r) => r.auditStatus === 'audited').every((r) => r.chargeable === true));

  const csv = read('examples/sample-output.csv').trim().split('\n');
  assert.equal(csv.length, records.length + 1);
  const header = csv[0].split(',');
  for (const column of ['storeUrl', 'platform', 'auditStatus', 'productCount', 'catalogScore', 'catalogGrade', 'topIssue', 'changesStatus', 'chargeable', 'errorCode']) {
    assert.ok(header.includes(column), `CSV missing column ${column}`);
  }
});

test('live output contains real Shopify and WooCommerce runs', () => {
  const records = readJson('examples/live-output.json');
  assert.ok(records.length >= 2);
  const shopify = records.find((r) => r.platform === 'shopify');
  const woo = records.find((r) => r.platform === 'woocommerce');
  assert.ok(shopify && shopify.auditStatus === 'audited' && shopify.productCount > 0);
  assert.ok(woo && woo.auditStatus === 'audited' && woo.productCount > 0);
  assert.ok(shopify.catalogScore >= 0 && shopify.catalogScore <= 100);
  assert.ok(woo.catalogScore >= 0 && woo.catalogScore <= 100);
  assert.ok(Array.isArray(shopify.topIssues));

  const docsSample = readJson('docs/sample-output.json');
  assert.equal(docsSample.length, records.length);
});

test('pricing constants and main.js implement the documented pay-per-event design', () => {
  assert.equal(STORE_AUDITED_EVENT, 'store-audited');
  assert.equal(STORE_AUDITED_PRICE_USD, 0.004);
  assert.equal(FREE_TIER_EVENTS_PER_RUN, 25);
  assert.equal(PRICING_PLAN.pricingModel, 'PAY_PER_EVENT');
  assert.equal(PRICING_PLAN.primaryEvent, 'store-audited');
  assert.equal(PRICING_PLAN.events[0].priceUsd, 0.004);
  assert.equal(PRICING_PLAN.freeTierEventsPerRun, 25);

  const main = read('src/main.js');
  assert.match(main, /Actor\.charge\(\s*\{\s*eventName:\s*STORE_AUDITED_EVENT/);
  assert.match(main, /FREE_TIER_EVENTS_PER_RUN/);
  assert.match(main, /APIFY_USER_IS_PAYING/);
  assert.match(main, /APIFY_IS_AT_HOME/); // loopback test env cannot enable itself on the platform
  assert.match(main, /Actor\.openKeyValueStore\(options\.stateStoreName\)/);

  const readme = read('README.md');
  for (const keyword of [
    'Shopify', 'WooCommerce', 'Catalog Health Score', 'store-audited', '$0.004', '1,000 stores = $4.00',
    'robots.txt', 'SSRF', 'Legal', '25 `store-audited`', 'products.json', 'Store API', 'trackChanges', 'not affiliated',
  ]) {
    assert.ok(readme.includes(keyword), `README should mention "${keyword}"`);
  }
});
