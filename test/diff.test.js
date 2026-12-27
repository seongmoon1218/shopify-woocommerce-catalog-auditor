import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, diffSnapshots, stateKeyFor, disabledChanges, LIST_LIMIT } from '../src/diff.js';

function product(id, title, variants, available = true) {
  return {
    id,
    title,
    available,
    priceMin: Math.min(...variants.map((v) => v.price)),
    variants: variants.map((v, i) => ({
      id: v.id ?? `${id}-v${i}`,
      sku: v.sku ?? null,
      price: v.price,
      compareAtPrice: v.compareAtPrice ?? null,
      available: v.available ?? true,
    })),
  };
}

test('stateKeyFor is deterministic and depends on the store URL', () => {
  assert.equal(stateKeyFor('https://a.com'), stateKeyFor('https://a.com'));
  assert.notEqual(stateKeyFor('https://a.com'), stateKeyFor('https://b.com'));
  assert.match(stateKeyFor('https://a.com'), /^store-[0-9a-f]{16}$/);
});

test('buildSnapshot stores compact product and variant state', () => {
  const snap = buildSnapshot([product('1', 'A', [{ sku: 'S1', price: 10 }, { sku: 'S2', price: 20, available: false }])], {
    storeUrl: 'https://a.com',
    platform: 'shopify',
    capturedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(snap.version, 1);
  assert.equal(snap.storeUrl, 'https://a.com');
  assert.equal(snap.platform, 'shopify');
  assert.equal(snap.productCount, 1);
  assert.equal(snap.truncated, false);
  assert.equal(snap.items['1'].t, 'A');
  assert.equal(snap.items['1'].a, 1);
  assert.equal(snap.items['1'].p, 10);
  assert.equal(snap.items['1'].v.length, 2);
  assert.deepEqual(snap.items['1'].v[1], ['id:1-v1', 'S2', 20, null, 0]);
});

test('first run is a baseline with no changes', () => {
  const snap = buildSnapshot([product('1', 'A', [{ price: 10 }])]);
  const diff = diffSnapshots(null, snap);
  assert.equal(diff.status, 'baseline');
  assert.equal(diff.counts.totalChanges, 0);
  assert.deepEqual(diff.newProducts, []);
});

test('diffSnapshots reports new, removed, price and stock changes', () => {
  const prev = buildSnapshot(
    [
      product('1', 'Shirt', [{ sku: 'S1', price: 10 }, { sku: 'S2', price: 20, available: true }], true),
      product('2', 'Hat', [{ sku: 'H1', price: 30 }], false),
      product('3', 'Socks', [{ sku: 'K1', price: 5 }], true),
    ],
    { capturedAt: '2026-01-01T00:00:00.000Z' },
  );
  const next = buildSnapshot(
    [
      product('1', 'Shirt', [{ sku: 'S1', price: 12 }, { sku: 'S2', price: 20, available: false }], true),
      product('2', 'Hat', [{ sku: 'H1', price: 30 }], true),
      product('4', 'Cap', [{ sku: 'C1', price: 15 }], true),
    ],
    { capturedAt: '2026-01-02T00:00:00.000Z' },
  );
  const diff = diffSnapshots(prev, next);
  assert.equal(diff.status, 'compared');
  assert.equal(diff.baselineCapturedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(diff.comparedAt, '2026-01-02T00:00:00.000Z');

  assert.equal(diff.counts.newProducts, 1);
  assert.equal(diff.newProducts[0].id, '4');
  assert.equal(diff.newProducts[0].title, 'Cap');
  assert.equal(diff.newProducts[0].price, 15);

  assert.equal(diff.counts.removedProducts, 1);
  assert.equal(diff.removedProducts[0].id, '3');

  assert.equal(diff.counts.priceChanges, 1);
  const pc = diff.priceChanges[0];
  assert.equal(pc.id, '1');
  assert.equal(pc.variant, 'S1');
  assert.equal(pc.oldPrice, 10);
  assert.equal(pc.newPrice, 12);
  assert.equal(pc.changePercent, 20);
  assert.equal(pc.direction, 'up');

  assert.equal(diff.counts.stockChanges, 2);
  const productStock = diff.stockChanges.find((s) => s.scope === 'product');
  assert.equal(productStock.id, '2');
  assert.equal(productStock.change, 'back_in_stock');
  const variantStock = diff.stockChanges.find((s) => s.scope === 'variant');
  assert.equal(variantStock.id, '1');
  assert.equal(variantStock.variant, 'S2');
  assert.equal(variantStock.change, 'out_of_stock');

  assert.equal(diff.counts.totalChanges, 5);
  assert.equal(diff.removedOmitted, false);
});

test('removed products are omitted when either snapshot is truncated', () => {
  const prev = buildSnapshot([product('1', 'A', [{ price: 1 }]), product('2', 'B', [{ price: 2 }])]);
  const next = buildSnapshot([product('1', 'A', [{ price: 1 }])], { truncated: true });
  const diff = diffSnapshots(prev, next);
  assert.equal(diff.removedOmitted, true);
  assert.equal(diff.counts.removedProducts, 0);
  assert.deepEqual(diff.removedProducts, []);

  const prevTrunc = buildSnapshot([product('1', 'A', [{ price: 1 }])], { truncated: true });
  const nextFull = buildSnapshot([product('1', 'A', [{ price: 1 }]), product('2', 'B', [{ price: 2 }])]);
  const diff2 = diffSnapshots(prevTrunc, nextFull);
  assert.equal(diff2.removedOmitted, true);
  assert.equal(diff2.counts.newProducts, 1);
});

test('change lists are capped while counts keep the true totals', () => {
  const prev = buildSnapshot([]);
  const many = Array.from({ length: 40 }, (_, i) => product(String(i), `P${i}`, [{ price: i }]));
  const next = buildSnapshot(many);
  const diff = diffSnapshots(prev, next);
  assert.equal(diff.counts.newProducts, 40);
  assert.equal(diff.newProducts.length, LIST_LIMIT);
  assert.equal(diff.listsTruncated, true);
});

test('disabledChanges returns a neutral disabled object', () => {
  const d = disabledChanges();
  assert.equal(d.status, 'disabled');
  assert.equal(d.counts.totalChanges, 0);
  assert.deepEqual(d.priceChanges, []);
});
