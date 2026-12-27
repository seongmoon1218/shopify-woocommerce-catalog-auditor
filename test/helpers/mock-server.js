/**
 * Local mock HTTP server used by the automated tests.
 * Listens on 127.0.0.1 with an ephemeral port (never touches the public internet).
 *
 * Each path prefix simulates one store:
 *   /shopify            good Shopify store (300 products → 2 pages, good SEO)
 *   /shopify-bad        Shopify store with catalog / SEO problems
 *   /woo                good WooCommerce store (3 products, mixed issues)
 *   /woo-rest           WooCommerce store that only works via ?rest_route=
 *   /not-store          no e-commerce catalog (all 404)
 *   /beta               Shopify store with an empty (password-protected) catalog
 *   /slowshop           Shopify store that answers slower than the timeout
 *   /redirectshop       catalog feed redirects to the cloud metadata address
 * A numeric suffix (-1, -2, ...) creates distinct store URLs with the same data.
 */

import http from 'node:http';

function words(n, seed = 'word') {
  return Array.from({ length: n }, (_, i) => `${seed}${i + 1}`).join(' ');
}

export function defaultShopifyProducts(count = 300) {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return {
      id: 1000 + n,
      title: `Mock Product ${n}`,
      handle: `product-${n}`,
      body_html: `<p>${words(40, 'quality')}</p>`,
      published_at: '2026-01-10T00:00:00Z',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
      vendor: 'Mock Vendor',
      product_type: 'Shoes',
      tags: 'shoes, mock',
      variants: [
        {
          id: 5000 + n * 2,
          title: 'M',
          sku: `SKU-${n}-M`,
          price: '50.00',
          compare_at_price: n % 5 === 0 ? '60.00' : null,
          available: n % 10 !== 0,
        },
        {
          id: 5001 + n * 2,
          title: 'L',
          sku: `SKU-${n}-L`,
          price: '55.00',
          compare_at_price: null,
          available: n % 10 !== 0,
        },
      ],
      images: [
        { id: 9000 + n, position: 1, src: `https://cdn.example.com/mock-${n}.jpg`, width: 1000, height: 1000 },
        { id: 9500 + n, position: 2, src: `https://cdn.example.com/mock-${n}-b.jpg`, width: 1000, height: 1000 },
      ],
      options: [{ name: 'Size', values: ['M', 'L'] }],
    };
  });
}

/**
 * Six products with deliberate problems (for exact issue tests):
 *  1. dup-title:  empty description, no images, no SKU, price 0, no product type
 *  2. dup-title:  5-word description, 1 image, invalid compare-at price,
 *                 no vendor, title > 70 chars, SKU OK
 *  3-6. good products (2 images, SKU, 40-word description, product type)
 */
export function badShopifyProducts() {
  const base = (n) => ({
    id: 2000 + n,
    title: `Healthy Product ${n}`,
    handle: `healthy-${n}`,
    body_html: `<p>${words(40, 'good')}</p>`,
    vendor: 'Mock Vendor',
    product_type: 'Shoes',
    tags: 'shoes',
    variants: [{ id: 6000 + n, title: 'M', sku: `BAD-${n}`, price: '45.00', compare_at_price: null, available: true }],
    images: [
      { id: 7000 + n, position: 1, src: `https://cdn.example.com/bad-${n}.jpg`, width: 800, height: 800 },
      { id: 7500 + n, position: 2, src: `https://cdn.example.com/bad-${n}-b.jpg`, width: 800, height: 800 },
    ],
  });
  return [
    {
      id: 2101,
      title: 'Duplicate Title',
      handle: 'dup-1',
      body_html: '',
      vendor: 'Mock Vendor',
      product_type: '',
      tags: '',
      variants: [{ id: 6101, title: 'Default', sku: '', price: '0.00', compare_at_price: null, available: true }],
      images: [],
    },
    {
      id: 2102,
      title: 'Duplicate Title',
      handle: 'dup-2',
      body_html: '<p>short five words only</p>',
      vendor: '',
      product_type: 'Hats',
      tags: '',
      variants: [{ id: 6102, title: 'Default', sku: 'BAD-2', price: '50.00', compare_at_price: '40.00', available: true }],
      images: [{ id: 7202, position: 1, src: 'https://cdn.example.com/dup-2.jpg', width: 800, height: 800 }],
    },
    {
      id: 2103,
      title: `Very Long Product Title That Goes On And On Beyond Seventy Characters Easily ${'x'.repeat(30)}`,
      handle: 'healthy-3',
      body_html: `<p>${words(40, 'good')}</p>`,
      vendor: 'Mock Vendor',
      product_type: 'Shoes',
      tags: 'shoes',
      variants: [{ id: 6103, title: 'M', sku: 'BAD-3', price: '45.00', compare_at_price: null, available: true }],
      images: [{ id: 7203, position: 1, src: 'https://cdn.example.com/bad-3.jpg', width: 800, height: 800 }],
    },
    base(4),
    base(5),
    base(6),
  ];
}

export function defaultWooProducts(base) {
  return [
    {
      id: 101,
      name: 'Woo Shirt',
      slug: 'woo-shirt',
      type: 'simple',
      permalink: `${base}/product/woo-shirt/`,
      sku: 'WS-1',
      short_description: '',
      description: `<p>${words(40, 'woo')}</p>`,
      on_sale: true,
      prices: { price: '5000', regular_price: '6000', sale_price: '5000', currency_code: 'USD', currency_minor_unit: 2 },
      images: [
        { id: 1, src: `${base}/img/shirt-front.jpg`, alt: 'Woo Shirt front' },
        { id: 2, src: `${base}/img/shirt-back.jpg`, alt: 'Woo Shirt back' },
      ],
      categories: [{ id: 1, name: 'Clothing', slug: 'clothing' }],
      tags: [{ id: 1, name: 'shirts' }],
      variations: [],
      is_in_stock: true,
      is_purchasable: true,
    },
    {
      id: 102,
      name: 'Woo Shirt',
      slug: 'woo-shirt-2',
      type: 'simple',
      permalink: `${base}/product/woo-shirt-2/`,
      sku: '',
      short_description: '',
      description: '',
      on_sale: false,
      prices: { price: '0', regular_price: '0', sale_price: '0', currency_code: 'USD', currency_minor_unit: 2 },
      images: [],
      categories: [],
      tags: [],
      variations: [],
      is_in_stock: false,
      is_purchasable: true,
    },
    {
      id: 103,
      name: 'Woo Variable Hoodie',
      slug: 'woo-variable-hoodie',
      type: 'variable',
      permalink: `${base}/product/woo-variable-hoodie/`,
      sku: '',
      short_description: '',
      description: `<p>${words(40, 'woo')}</p>`,
      on_sale: false,
      prices: { price: '4000', regular_price: '4000', sale_price: '4000', currency_code: 'USD', currency_minor_unit: 2 },
      images: [{ id: 3, src: `${base}/img/hoodie.jpg`, alt: '' }],
      categories: [{ id: 1, name: 'Clothing', slug: 'clothing' }],
      tags: [],
      variations: [
        { id: 201, attributes: [{ name: 'Size', value: 'M' }] },
        { id: 202, attributes: [{ name: 'Size', value: 'L' }] },
      ],
      is_in_stock: true,
      is_purchasable: true,
    },
  ];
}

export function goodHomepage(base) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Mock Store — Shoes and Apparel Online</title>
  <meta name="description" content="Shop shoes, apparel and accessories from Mock Store. Free shipping over $50 and easy 30-day returns.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="${base}/">
  <meta property="og:title" content="Mock Store">
  <meta property="og:image" content="${base}/og.jpg">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Mock Store"}</script>
</head>
<body>
  <h1>Welcome to Mock Store</h1>
  <footer>
    <a href="${base}/pages/refund-policy">Refund policy</a>
    <a href="${base}/pages/shipping-policy">Shipping policy</a>
    <a href="${base}/pages/privacy-policy">Privacy policy</a>
    <a href="${base}/pages/terms-of-service">Terms of service</a>
    <a href="${base}/pages/contact">Contact us</a>
  </footer>
</body>
</html>`;
}

export function badHomepage() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body>
  <h1>Welcome</h1>
  <a href="/somewhere">Shop now</a>
</body>
</html>`;
}

export function goodProductPage({ base, title, url, price = '50.00' }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title} | Mock Store</title>
  <meta name="description" content="${title} from Mock Store — free shipping over $50 and 30-day returns.">
  <link rel="canonical" href="${url}">
  <script type="application/ld+json">
  {"@context":"https://schema.org","@type":"Product","name":"${title}","image":"${base}/img/p.jpg","sku":"SKU-1","brand":{"@type":"Brand","name":"Mock Vendor"},"offers":{"@type":"Offer","price":"${price}","priceCurrency":"USD","availability":"https://schema.org/InStock"}}
  </script>
</head>
<body>
  <h1>${title}</h1>
  <img src="${base}/img/p-1.jpg" alt="${title} front">
  <img src="${base}/img/p-2.jpg" alt="${title} side">
  <p>${words(50, 'detail')}</p>
</body>
</html>`;
}

export function badProductPage({ title }) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body>
  <h1>${title}</h1>
  <img src="/img/a.jpg">
  <img src="/img/b.jpg" alt="">
  <p>${words(10, 'short')}</p>
</body>
</html>`;
}

/**
 * Start a mock HTTP server on 127.0.0.1.
 *
 * @param {object} [options]
 * @param {string|null} [options.robotsTxt]   null/undefined = 404; string = exact body for /robots.txt
 * @param {number} [options.delayMs]          artificial delay on every store request (concurrency tests)
 * @param {number} [options.slowMs]           delay for /slowshop (default 2500)
 * @param {number} [options.shopifyCount]     number of products in the good Shopify store (default 300)
 */
export async function startMockServer(options = {}) {
  const state = {
    requests: [],
    inFlight: 0,
    peakInFlight: 0,
    baseUrl: '',
  };

  let shopifyData = options.shopifyProducts ?? defaultShopifyProducts(options.shopifyCount ?? 300);
  const badShopifyData = badShopifyProducts();
  const delayMs = options.delayMs ?? 0;
  const slowMs = options.slowMs ?? 2500;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    state.requests.push({ method: req.method, path: pathname + url.search, pathname, headers: req.headers });
    state.inFlight += 1;
    state.peakInFlight = Math.max(state.peakInFlight, state.inFlight);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.inFlight -= 1;
    };
    res.on('finish', release);
    res.on('close', release);
    res.on('error', () => {});

    const base = state.baseUrl;

    const send = (status, body, contentType, extraHeaders = {}) => {
      if (res.writableEnded || res.destroyed) return;
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
      res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': buf.length, ...extraHeaders });
      res.end(buf);
    };
    const sendHtml = (body, status = 200) => send(status, body, 'text/html; charset=utf-8');
    const sendJson = (body, status = 200) => send(status, JSON.stringify(body), 'application/json; charset=utf-8');
    const sendText = (status, body) => send(status, body, 'text/plain; charset=utf-8');

    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

    /* ---- Origin-level files ---- */
    if (pathname === '/robots.txt') {
      if (typeof options.robotsTxt === 'string') return sendText(200, options.robotsTxt);
      return sendText(404, 'Not found');
    }
    if (pathname === '/huge') {
      const chunk = `data-${'x'.repeat(50000)}`;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      for (let i = 0; i < 20; i += 1) {
        if (res.destroyed || res.writableEnded) break;
        res.write(chunk);
      }
      return res.end();
    }

    /* ---- Path-based mock stores ---- */
    const m = /^\/(shopify-bad|shopify|woo-rest|woo|not-store|beta|slowshop|redirectshop)(?:-(\d+))?(\/.*)?$/.exec(pathname);
    if (!m) return sendText(404, 'Not found');
    const type = m[1];
    const sub = m[3] || '/';
    const storeBase = `${base}${pathname.slice(0, pathname.length - (m[3] || '').length)}`;

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${storeBase}/</loc></url>\n  <url><loc>${storeBase}/product-1</loc></url>\n  <url><loc>${storeBase}/product-2</loc></url>\n</urlset>\n`;

    if (type === 'not-store') return sendHtml('<!doctype html><html><head><title>Not found</title></head><body>404</body></html>', 404);

    if (type === 'redirectshop') {
      if (sub === '/products.json') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      return sendText(404, 'Not found');
    }

    if (type === 'slowshop') {
      await new Promise((r) => setTimeout(r, slowMs));
      if (sub === '/products.json') return sendJson({ products: shopifyData.slice(0, 2) });
      return sendHtml(goodHomepage(storeBase));
    }

    if (type === 'beta') {
      if (sub === '/products.json') return sendJson({ products: [] });
      if (sub === '/') return sendHtml(goodHomepage(storeBase));
      return sendText(404, 'Not found');
    }

    if (type === 'shopify' || type === 'shopify-bad') {
      const data = type === 'shopify' ? shopifyData : badShopifyData;
      if (sub === '/products.json') {
        const limit = Math.min(250, Math.max(1, Number(url.searchParams.get('limit') ?? 250)));
        const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
        const start = (page - 1) * limit;
        return sendJson({ products: data.slice(start, start + limit) });
      }
      if (sub === '/meta.json') return sendJson({ currency: 'USD' });
      if (sub === '/') return sendHtml(type === 'shopify' ? goodHomepage(storeBase) : badHomepage());
      if (sub === '/sitemap.xml') {
        if (type === 'shopify') return sendText(200, sitemapXml);
        return sendText(404, 'Not found');
      }
      const pm = /^\/products\/([^/]+)$/.exec(sub);
      if (pm) {
        const handle = pm[1];
        const product = data.find((p) => p.handle === handle) || data[0];
        if (!product) return sendText(404, 'Not found');
        const pageUrl = `${storeBase}/products/${handle}`;
        if (type === 'shopify') return sendHtml(goodProductPage({ base: storeBase, title: product.title, url: pageUrl }));
        return sendHtml(badProductPage({ title: product.title }));
      }
      return sendText(404, 'Not found');
    }

    if (type === 'woo' || type === 'woo-rest') {
      const wooData = defaultWooProducts(storeBase);
      if (sub === '/wp-json/wc/store/v1/products') {
        if (type === 'woo-rest') return sendText(404, 'Not found');
        const perPage = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 100)));
        const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
        const start = (page - 1) * perPage;
        return sendJson(wooData.slice(start, start + perPage));
      }
      if (type === 'woo-rest' && sub === '/' && url.searchParams.get('rest_route') === '/wc/store/v1/products') {
        const perPage = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 100)));
        const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
        const start = (page - 1) * perPage;
        return sendJson(wooData.slice(start, start + perPage));
      }
      if (sub === '/') return sendHtml(goodHomepage(storeBase));
      if (sub === '/sitemap.xml') return sendText(200, sitemapXml);
      const pm = /^\/product\/([^/]+)\/?$/.exec(sub);
      if (pm) {
        const slug = pm[1];
        const product = wooData.find((p) => p.slug === slug) || wooData[0];
        return sendHtml(
          goodProductPage({
            base: storeBase,
            title: product.name,
            url: product.permalink,
            price: '50.00',
          }),
        );
      }
      return sendText(404, 'Not found');
    }

    return sendText(404, 'Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  state.baseUrl = `http://127.0.0.1:${port}`;

  return {
    server,
    port,
    baseUrl: state.baseUrl,
    setShopifyProducts(list) {
      shopifyData = list;
    },
    get requests() {
      return state.requests;
    },
    get peakInFlight() {
      return state.peakInFlight;
    },
    resetStats() {
      state.requests = [];
      state.peakInFlight = 0;
      state.inFlight = 0;
    },
    async close() {
      await new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
