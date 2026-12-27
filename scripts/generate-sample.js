/**
 * Generates examples/sample-output.json and examples/sample-output.csv by running
 * the real audit engine against local mock stores (no public internet needed).
 *
 * Run: npm run sample
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditStore } from '../src/auditor.js';
import { startMockServer, defaultShopifyProducts } from '../test/helpers/mock-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const examplesDir = path.resolve(__dirname, '../examples');

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(records) {
  const columns = [
    ['storeUrl', (r) => r.storeUrl],
    ['finalUrl', (r) => r.finalUrl],
    ['domain', (r) => r.domain],
    ['platform', (r) => r.platform],
    ['currency', (r) => r.currency],
    ['auditStatus', (r) => r.auditStatus],
    ['ok', (r) => r.ok],
    ['statusCode', (r) => r.statusCode],
    ['productCount', (r) => r.productCount],
    ['variantCount', (r) => r.variantCount],
    ['catalogScore', (r) => r.catalogScore],
    ['catalogGrade', (r) => r.catalogGrade],
    ['topIssue', (r) => r.topIssues?.[0]?.code ?? ''],
    ['topIssues', (r) => (r.topIssues || []).map((i) => i.title).join(' | ')],
    ['issueCount', (r) => (r.issues || []).length],
    ['priceMin', (r) => r.priceSummary?.min ?? ''],
    ['priceMax', (r) => r.priceSummary?.max ?? ''],
    ['priceMedian', (r) => r.priceSummary?.median ?? ''],
    ['onSalePercent', (r) => r.priceSummary?.onSalePercent ?? ''],
    ['outOfStockPercent', (r) => r.priceSummary?.outOfStockPercent ?? ''],
    ['changesStatus', (r) => r.changes?.status ?? ''],
    ['changesTotal', (r) => r.changes?.counts?.totalChanges ?? ''],
    ['chargeable', (r) => r.chargeable],
    ['catalogHealthSummary', (r) => r.catalogHealthSummary],
    ['errorCode', (r) => r.error?.code ?? ''],
    ['auditedAt', (r) => r.auditedAt],
  ];
  const header = columns.map(([name]) => name).join(',');
  const rows = records.map((r) => columns.map(([, get]) => csvEscape(get(r))).join(','));
  return `${header}\n${rows.join('\n')}\n`;
}

async function main() {
  const records = [];
  const opts = { allowLoopback: true, maxProductsPerStore: 500, sampleProductPages: 1, trackChanges: false };

  /* ---- 1. Main mock server: good Shopify, problem Shopify, WooCommerce, non-store, beta ---- */
  const mock = await startMockServer();
  try {
    records.push(await auditStore(`${mock.baseUrl}/shopify`, opts));
    records.push(await auditStore(`${mock.baseUrl}/shopify-bad`, opts));
    records.push(await auditStore(`${mock.baseUrl}/woo`, opts));
    records.push(await auditStore(`${mock.baseUrl}/not-store`, opts));
    records.push(await auditStore(`${mock.baseUrl}/beta`, opts));
    records.push(await auditStore(`${mock.baseUrl}/redirectshop`, opts));
    records.push(await auditStore('http://[bad-url', opts));
  } finally {
    await mock.close();
  }

  /* ---- 2. robots.txt disallowed store → skipped ---- */
  const disallowMock = await startMockServer({ robotsTxt: 'User-agent: *\nDisallow: /\n' });
  try {
    records.push(await auditStore(`${disallowMock.baseUrl}/shopify`, opts));
  } finally {
    await disallowMock.close();
  }

  /* ---- 3. Slow store → TIMEOUT error ---- */
  const slowMock = await startMockServer({ slowMs: 1500 });
  try {
    records.push(await auditStore(`${slowMock.baseUrl}/slowshop`, { ...opts, timeoutMs: 300, sampleProductPages: 0 }));
  } finally {
    await slowMock.close();
  }

  /* ---- 4. Change tracking: baseline, then a compared run with new/removed/price/stock changes ---- */
  const changeMock = await startMockServer({ shopifyProducts: defaultShopifyProducts(4) });
  const memory = new Map();
  const stateStore = {
    async getValue(key) {
      return memory.has(key) ? memory.get(key) : null;
    },
    async setValue(key, value) {
      memory.set(key, value);
    },
  };
  try {
    const changeOpts = { ...opts, sampleProductPages: 0, checkStorefront: false, trackChanges: true, stateStore };
    await auditStore(`${changeMock.baseUrl}/shopify`, changeOpts); // baseline (not written to the sample)
    const next = defaultShopifyProducts(4).filter((p) => p.id !== 1004);
    next[0].variants[0].price = '55.00';
    next[0].variants[1].available = false;
    next[1].variants.forEach((v) => {
      v.available = false;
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
    changeMock.setShopifyProducts(next);
    records.push(await auditStore(`${changeMock.baseUrl}/shopify`, changeOpts));
  } finally {
    await changeMock.close();
  }

  await fs.mkdir(examplesDir, { recursive: true });
  await fs.writeFile(path.join(examplesDir, 'sample-output.json'), `${JSON.stringify(records, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(examplesDir, 'sample-output.csv'), toCsv(records), 'utf8');

  const statuses = records.reduce((acc, r) => {
    acc[r.auditStatus] = (acc[r.auditStatus] || 0) + 1;
    return acc;
  }, {});
  console.log(`Wrote ${records.length} sample records: ${JSON.stringify(statuses)}`);
  for (const r of records) {
    console.log(`- ${r.auditStatus.padEnd(13)} ${r.platform ?? '-'} score=${r.catalogScore} grade=${r.catalogGrade} ${r.storeUrl}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
