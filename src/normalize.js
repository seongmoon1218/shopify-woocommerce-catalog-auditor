/**
 * Normalizes Shopify `/products.json` items and WooCommerce Store API items
 * into one internal product shape used by the catalog checks.
 *
 * Pure functions only (no I/O) so they are easy to unit-test.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  times: '×',
  euro: '€',
  pound: '£',
  yen: '¥',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
  });
}

/** Convert an HTML fragment to plain text (scripts/styles removed, entities decoded). */
export function stripHtmlToText(html) {
  let s = String(html ?? '');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|template)[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/\s+/g, ' ').trim();
}

/** Count words in plain text (CJK characters count as individual words). */
export function countWords(text) {
  const s = String(text ?? '').trim();
  if (!s) return 0;
  const cjk = (s.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length;
  const rest = s.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g, ' ');
  const latin = rest.split(/\s+/).filter(Boolean).length;
  return cjk + latin;
}

/** Parse a price value into a finite number or null. */
export function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[^0-9.,-]/g, '').replace(/,/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseCompareAt(value) {
  const n = parsePrice(value);
  return n !== null && n > 0 ? n : null;
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags
      .map((t) => (typeof t === 'string' ? t : t && typeof t === 'object' ? t.name : String(t ?? '')))
      .map((t) => String(t).trim())
      .filter(Boolean);
  }
  if (typeof tags === 'string') {
    return tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/* -------------------------------------------------------------------------- */
/* Shopify                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} p One object from a Shopify `/products.json` `products` array.
 */
export function normalizeShopifyProduct(p) {
  const product = p && typeof p === 'object' ? p : {};
  const title = String(product.title ?? '').trim();
  const handle = String(product.handle ?? '').trim();
  const html = product.body_html ?? product.body ?? '';
  const descriptionText = stripHtmlToText(html);

  const images = Array.isArray(product.images) ? product.images : [];
  const altKnown = images.some((img) => img && Object.prototype.hasOwnProperty.call(img, 'alt'));
  const imagesMissingAlt = altKnown ? images.filter((img) => !String(img?.alt ?? '').trim()).length : null;

  const rawVariants = Array.isArray(product.variants) && product.variants.length > 0 ? product.variants : [{}];
  const variants = rawVariants.map((v) => ({
    id: v?.id != null ? String(v.id) : null,
    title: v?.title != null ? String(v.title) : null,
    sku: String(v?.sku ?? '').trim(),
    price: parsePrice(v?.price),
    compareAtPrice: parseCompareAt(v?.compare_at_price),
    available: Boolean(v?.available),
  }));

  const prices = variants.map((v) => v.price).filter((n) => n !== null);
  const priceMin = prices.length ? Math.min(...prices) : null;
  const priceMax = prices.length ? Math.max(...prices) : null;
  const zeroPrice = variants.some((v) => v.price !== null && v.price <= 0);
  const invalidCompareAt = variants.some(
    (v) => v.compareAtPrice !== null && v.price !== null && v.compareAtPrice <= v.price,
  );
  const missingSku = variants.some((v) => !v.sku);
  const onSale = variants.some((v) => v.compareAtPrice !== null && v.price !== null && v.compareAtPrice > v.price);
  const available = variants.some((v) => v.available);

  return {
    id: product.id != null ? String(product.id) : handle || title || 'unknown',
    title,
    urlPath: handle ? `/products/${handle}` : null,
    url: null,
    productType: String(product.product_type ?? '').trim() || null,
    categories: [],
    vendor: String(product.vendor ?? '').trim() || null,
    tags: normalizeTags(product.tags),
    descriptionWords: countWords(descriptionText),
    descriptionChars: descriptionText.length,
    imagesCount: images.length,
    imagesMissingAlt,
    altKnown,
    variants,
    variantCount: variants.length,
    priceMin,
    priceMax,
    onSale,
    zeroPrice,
    invalidCompareAt,
    available,
    missingSku,
    skuCheckable: true,
    createdAt: product.created_at ? String(product.created_at) : null,
    updatedAt: product.updated_at ? String(product.updated_at) : null,
    publishedAt: product.published_at ? String(product.published_at) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* WooCommerce (Store API)                                                    */
/* -------------------------------------------------------------------------- */

function wooPrice(value, minorUnit) {
  const n = parsePrice(value);
  if (n === null) return null;
  const factor = 10 ** (Number.isFinite(minorUnit) ? minorUnit : 2);
  return round2(n / factor);
}

/**
 * @param {object} p One item from the WooCommerce Store API products endpoint.
 */
export function normalizeWooProduct(p) {
  const product = p && typeof p === 'object' ? p : {};
  const title = String(product.name ?? '').trim();
  const descriptionText = stripHtmlToText(product.description ?? '');
  const shortText = stripHtmlToText(product.short_description ?? '');
  const effectiveText = descriptionText || shortText;

  const images = Array.isArray(product.images) ? product.images : [];
  const altKnown = images.some((img) => img && Object.prototype.hasOwnProperty.call(img, 'alt'));
  const imagesMissingAlt = altKnown ? images.filter((img) => !String(img?.alt ?? '').trim()).length : null;

  const money = product.prices && typeof product.prices === 'object' ? product.prices : {};
  const minor = Number(money.currency_minor_unit ?? 2);
  const price = wooPrice(money.price, minor);
  const regularPrice = wooPrice(money.regular_price, minor);
  const salePrice = wooPrice(money.sale_price, minor);
  const onSale = Boolean(product.on_sale) && salePrice !== null && regularPrice !== null && salePrice < regularPrice;
  const compareAtPrice = onSale ? regularPrice : regularPrice !== null && price !== null && regularPrice > price ? regularPrice : null;
  const invalidCompareAt = Boolean(product.on_sale) && salePrice !== null && regularPrice !== null && salePrice >= regularPrice;

  const sku = String(product.sku ?? '').trim();
  const type = String(product.type ?? '').trim() || 'simple';
  const variations = Array.isArray(product.variations) ? product.variations : [];
  const isVariable = type === 'variable' || variations.length > 1;
  const available = product.is_in_stock !== undefined ? Boolean(product.is_in_stock) : true;

  const categories = (Array.isArray(product.categories) ? product.categories : [])
    .map((c) => String(c?.name ?? '').trim())
    .filter(Boolean);
  const brands = (Array.isArray(product.brands) ? product.brands : [])
    .map((b) => String(b?.name ?? (typeof b === 'string' ? b : '')).trim())
    .filter(Boolean);

  const variants = [
    {
      id: product.id != null ? String(product.id) : null,
      title: null,
      sku,
      price,
      compareAtPrice,
      available,
    },
  ];

  return {
    id: product.id != null ? String(product.id) : String(product.slug ?? title ?? 'unknown'),
    title,
    urlPath: null,
    url: product.permalink ? String(product.permalink) : null,
    productType: null,
    categories,
    vendor: brands.length ? brands.join(', ') : null,
    tags: normalizeTags(product.tags),
    descriptionWords: countWords(effectiveText),
    descriptionChars: effectiveText.length,
    imagesCount: images.length,
    imagesMissingAlt,
    altKnown,
    variants,
    variantCount: isVariable ? Math.max(variations.length, 1) : 1,
    priceMin: price,
    priceMax: price,
    onSale,
    zeroPrice: price !== null && price <= 0,
    invalidCompareAt,
    available,
    missingSku: !isVariable && !sku,
    skuCheckable: !isVariable || Boolean(sku),
    createdAt: null,
    updatedAt: null,
    publishedAt: null,
  };
}

export function normalizeCatalogItems(platform, items) {
  if (!Array.isArray(items)) return [];
  if (platform === 'shopify') return items.map(normalizeShopifyProduct);
  if (platform === 'woocommerce') return items.map(normalizeWooProduct);
  return [];
}
