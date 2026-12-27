/**
 * Change detection between runs (new products, removed products, price
 * changes and stock changes). Stored in a named key-value store in the user's
 * own Apify account, one snapshot per store.
 */

import crypto from 'node:crypto';

export const SNAPSHOT_VERSION = 1;
export const LIST_LIMIT = 25;
export const DEFAULT_STATE_STORE_NAME = 'catalog-auditor-state';
export const MAX_SNAPSHOT_PRODUCTS = 5000;

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function stateKeyFor(storeUrl) {
  const hash = crypto.createHash('sha1').update(String(storeUrl)).digest('hex').slice(0, 16);
  return `store-${hash}`;
}

function variantKey(variant, index) {
  if (variant && variant.id) return `id:${variant.id}`;
  if (variant && variant.sku) return `sku:${variant.sku}`;
  return `i:${index}`;
}

/**
 * Build a compact snapshot of the catalog for later comparison.
 * @param {object[]} products normalized products
 * @param {object} meta { storeUrl, platform, truncated }
 */
export function buildSnapshot(products, meta = {}) {
  const items = {};
  let count = 0;
  for (const p of Array.isArray(products) ? products : []) {
    if (count >= MAX_SNAPSHOT_PRODUCTS) break;
    const id = String(p.id);
    items[id] = {
      t: p.title,
      a: p.available ? 1 : 0,
      p: p.priceMin,
      v: (p.variants || []).map((variant, idx) => [
        variantKey(variant, idx),
        variant.sku || null,
        variant.price,
        variant.compareAtPrice,
        variant.available ? 1 : 0,
      ]),
    };
    count += 1;
  }
  return {
    version: SNAPSHOT_VERSION,
    storeUrl: meta.storeUrl || null,
    platform: meta.platform || null,
    capturedAt: meta.capturedAt || new Date().toISOString(),
    truncated: Boolean(meta.truncated),
    productCount: count,
    items,
  };
}

function pctChange(oldPrice, newPrice) {
  if (oldPrice === null || oldPrice === undefined || newPrice === null || newPrice === undefined) return null;
  if (oldPrice === 0) return null;
  return round2(((newPrice - oldPrice) / oldPrice) * 100);
}

function pushCapped(list, item, limit) {
  if (list.length < limit) list.push(item);
}

/**
 * Compare the previous snapshot with the current one.
 *
 * @param {object|null} previous snapshot from an earlier run (or null)
 * @param {object} current snapshot built for this run
 * @param {object} [opts] { listLimit=25 }
 */
export function diffSnapshots(previous, current, opts = {}) {
  const limit = opts.listLimit ?? LIST_LIMIT;
  const nextItems = current?.items || {};
  const result = {
    status: previous ? 'compared' : 'baseline',
    baselineCapturedAt: previous?.capturedAt || null,
    comparedAt: current?.capturedAt || null,
    newProducts: [],
    removedProducts: [],
    priceChanges: [],
    stockChanges: [],
    counts: { newProducts: 0, removedProducts: 0, priceChanges: 0, stockChanges: 0, totalChanges: 0 },
    listsTruncated: false,
    removedOmitted: false,
  };

  if (!previous) {
    result.counts = { newProducts: 0, removedProducts: 0, priceChanges: 0, stockChanges: 0, totalChanges: 0 };
    return result;
  }

  const prevItems = previous.items || {};
  const removedOmitted = Boolean(current?.truncated || previous?.truncated);
  result.removedOmitted = removedOmitted;

  // New products
  for (const [id, item] of Object.entries(nextItems)) {
    if (!Object.prototype.hasOwnProperty.call(prevItems, id)) {
      result.counts.newProducts += 1;
      pushCapped(result.newProducts, { id, title: item.t, price: item.p, available: Boolean(item.a) }, limit);
      if (result.newProducts.length === limit) result.listsTruncated = true;
    }
  }

  // Removed products (only when both snapshots cover the full catalog)
  if (!removedOmitted) {
    for (const [id, item] of Object.entries(prevItems)) {
      if (!Object.prototype.hasOwnProperty.call(nextItems, id)) {
        result.counts.removedProducts += 1;
        pushCapped(result.removedProducts, { id, title: item.t, price: item.p }, limit);
        if (result.removedProducts.length === limit) result.listsTruncated = true;
      }
    }
  }

  // Price and stock changes
  for (const [id, item] of Object.entries(nextItems)) {
    const prev = prevItems[id];
    if (!prev) continue;
    const title = item.t;

    // Stock changes (product-level first)
    if (Boolean(prev.a) !== Boolean(item.a)) {
      result.counts.stockChanges += 1;
      pushCapped(
        result.stockChanges,
        {
          id,
          title,
          scope: 'product',
          variant: null,
          change: item.a ? 'back_in_stock' : 'out_of_stock',
          price: item.p,
        },
        limit,
      );
      if (result.stockChanges.length === limit) result.listsTruncated = true;
    }

    // Variant-level price + stock changes
    const prevVariants = new Map((Array.isArray(prev.v) ? prev.v : []).map((v) => [v[0], v]));
    for (const nextVariant of Array.isArray(item.v) ? item.v : []) {
      const [key, sku, price, compareAt, available] = nextVariant;
      const old = prevVariants.get(key);
      if (!old) continue;
      const [, oldSku, oldPrice, oldCompareAt, oldAvailable] = old;
      const label = sku || oldSku || null;
      if (oldPrice !== price) {
        result.counts.priceChanges += 1;
        pushCapped(
          result.priceChanges,
          {
            id,
            title,
            variant: label,
            oldPrice,
            newPrice: price,
            changePercent: pctChange(oldPrice, price),
            direction: price !== null && oldPrice !== null ? (price > oldPrice ? 'up' : 'down') : 'changed',
            oldCompareAtPrice: oldCompareAt,
            newCompareAtPrice: compareAt,
          },
          limit,
        );
        if (result.priceChanges.length === limit) result.listsTruncated = true;
      }
      // Variant stock change only when the product overall stayed available (avoid double reporting)
      if (Boolean(prev.a) === Boolean(item.a) && Boolean(oldAvailable) !== Boolean(available)) {
        result.counts.stockChanges += 1;
        pushCapped(
          result.stockChanges,
          {
            id,
            title,
            scope: 'variant',
            variant: label,
            change: available ? 'back_in_stock' : 'out_of_stock',
            price,
          },
          limit,
        );
        if (result.stockChanges.length === limit) result.listsTruncated = true;
      }
    }
  }

  result.counts.totalChanges =
    result.counts.newProducts + result.counts.removedProducts + result.counts.priceChanges + result.counts.stockChanges;
  return result;
}

export function disabledChanges() {
  return {
    status: 'disabled',
    baselineCapturedAt: null,
    comparedAt: null,
    newProducts: [],
    removedProducts: [],
    priceChanges: [],
    stockChanges: [],
    counts: { newProducts: 0, removedProducts: 0, priceChanges: 0, stockChanges: 0, totalChanges: 0 },
    listsTruncated: false,
    removedOmitted: false,
  };
}
