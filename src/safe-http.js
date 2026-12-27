/**
 * SSRF-safe HTTP client built on Node's http/https modules.
 * Used by the Shopify & WooCommerce Catalog Auditor for every outbound request
 * (catalog feeds, robots.txt, homepage, product pages, sitemap).
 *
 * Safety guards
 *  - Only http:// and https:// URLs; credentials in URLs are rejected.
 *  - Loopback, private, link-local (cloud metadata), CGNAT, multicast,
 *    documentation and other non-public IP ranges are rejected.
 *  - Hostnames are resolved once, every resolved address is checked, and the
 *    connection is pinned to the validated address (blocks DNS rebinding).
 *  - Every redirect hop is re-validated with the same rules.
 *  - Hard timeout across redirects plus a byte cap on the (decompressed) body.
 *  - `allowLoopback` relaxes ONLY 127.0.0.0/8 and ::1 (for local mock servers
 *    in tests). Private ranges, link-local and cloud metadata stay blocked.
 */

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';
import zlib from 'node:zlib';
import { BOT_USER_AGENT } from './pricing.js';

export class SafeFetchError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
    this.details = details;
    this.redirectChain = details.redirectChain;
  }
}

const DEFAULT_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

/* -------------------------------------------------------------------------- */
/* IP classification                                                          */
/* -------------------------------------------------------------------------- */

function parseIPv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip).trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts;
}

function ipv4ToInt([a, b, c, d]) {
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

// [network, prefixLength, reason, loopback?]
const IPV4_BLOCKED = [
  ['0.0.0.0', 8, 'unspecified/this-network'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'shared-address-space (CGNAT)'],
  ['127.0.0.0', 8, 'loopback', true],
  ['169.254.0.0', 16, 'link-local / cloud metadata'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'IETF protocol assignments'],
  ['192.0.2.0', 24, 'documentation (TEST-NET-1)'],
  ['192.88.99.0', 24, '6to4 relay anycast'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'benchmarking'],
  ['198.51.100.0', 24, 'documentation (TEST-NET-2)'],
  ['203.0.113.0', 24, 'documentation (TEST-NET-3)'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved / broadcast'],
].map(([network, prefix, reason, loopback]) => ({
  network: ipv4ToInt(parseIPv4(network)),
  prefix,
  reason,
  loopback: Boolean(loopback),
}));

function classifyIPv4Parts(parts, allowLoopback) {
  const value = ipv4ToInt(parts);
  for (const range of IPV4_BLOCKED) {
    const mask = range.prefix === 0 ? 0 : (0xffffffff << (32 - range.prefix)) >>> 0;
    if (((value & mask) >>> 0) === ((range.network & mask) >>> 0)) {
      if (range.loopback && allowLoopback) {
        return { blocked: false, loopback: true, reason: range.reason };
      }
      return { blocked: true, loopback: false, reason: range.reason };
    }
  }
  return { blocked: false, loopback: false, reason: null };
}

function parseIPv6Groups(ip) {
  let s = String(ip).trim().toLowerCase();
  const zone = s.indexOf('%');
  if (zone !== -1) s = s.slice(0, zone);
  if (!s.includes(':')) return null;

  // Convert an embedded dotted IPv4 suffix (e.g. ::ffff:127.0.0.1) to hex groups.
  const lastColon = s.lastIndexOf(':');
  const lastPart = s.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    const v4 = parseIPv4(lastPart);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  let groups;
  const dbl = s.indexOf('::');
  if (dbl !== -1) {
    const head = s.slice(0, dbl) ? s.slice(0, dbl).split(':') : [];
    const tail = s.slice(dbl + 2) ? s.slice(dbl + 2).split(':') : [];
    if (head.length + tail.length > 7) return null;
    groups = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  } else {
    groups = s.split(':');
  }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums;
}

function classifyIPv6Groups(g, allowLoopback) {
  const zeroPrefix = (count) => g.slice(0, count).every((n) => n === 0);

  // :: (unspecified) and ::1 (loopback)
  if (zeroPrefix(7) && g[7] <= 1) {
    if (g[7] === 0) return { blocked: true, loopback: false, reason: 'unspecified' };
    return allowLoopback
      ? { blocked: false, loopback: true, reason: 'loopback' }
      : { blocked: true, loopback: false, reason: 'loopback' };
  }

  // ::ffff:0:0/96 (IPv4-mapped) and ::/96 (IPv4-compatible, deprecated)
  if (zeroPrefix(5) && (g[5] === 0xffff || g[5] === 0)) {
    const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];
    return classifyIPv4Parts(embedded, allowLoopback);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) {
    const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];
    return classifyIPv4Parts(embedded, allowLoopback);
  }

  // 2002::/16 (6to4) — embedded IPv4 in groups 1-2
  if (g[0] === 0x2002) {
    const embedded = [g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff];
    const inner = classifyIPv4Parts(embedded, allowLoopback);
    if (inner.blocked) return { blocked: true, loopback: false, reason: `6to4 ${inner.reason}` };
  }

  if ((g[0] & 0xfe00) === 0xfc00) return { blocked: true, loopback: false, reason: 'unique-local' };
  if ((g[0] & 0xffc0) === 0xfe80) return { blocked: true, loopback: false, reason: 'link-local' };
  if ((g[0] & 0xffc0) === 0xfec0) return { blocked: true, loopback: false, reason: 'site-local' };
  if ((g[0] & 0xff00) === 0xff00) return { blocked: true, loopback: false, reason: 'multicast' };
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return { blocked: true, loopback: false, reason: 'discard-only' };
  if (g[0] === 0x2001 && g[1] === 0x0db8) return { blocked: true, loopback: false, reason: 'documentation' };
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0x0000) return { blocked: true, loopback: false, reason: 'benchmarking' };
  if (g[0] === 0x2001 && (g[1] & 0xfff0) === 0x0010) return { blocked: true, loopback: false, reason: 'ORCHID' };
  if (g[0] === 0x2001 && g[1] === 0x0000 && g[2] === 0x0000) return { blocked: true, loopback: false, reason: 'Teredo' };

  return { blocked: false, loopback: false, reason: null };
}

/**
 * Classify an IP address literal.
 * @returns {{blocked: boolean, loopback: boolean, reason: string|null, family: 0|4|6}}
 */
export function classifyIp(address, { allowLoopback = false } = {}) {
  const raw = String(address ?? '').trim();
  const unbracketed = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  let family = net.isIP(unbracketed);

  if (family === 0) {
    // IP-like strings that net.isIP does not accept (e.g. leading zeros) are unsafe.
    const looksLikeIp = /^[0-9.]+$/.test(unbracketed) || unbracketed.includes(':');
    if (looksLikeIp) return { blocked: true, loopback: false, reason: 'unparseable-ip', family: 0 };
    return { blocked: false, loopback: false, reason: null, family: 0 };
  }

  if (family === 4) {
    const parts = parseIPv4(unbracketed);
    if (!parts) return { blocked: true, loopback: false, reason: 'invalid-ipv4', family: 4 };
    return { ...classifyIPv4Parts(parts, allowLoopback), family: 4 };
  }

  const groups = parseIPv6Groups(unbracketed);
  if (!groups) return { blocked: true, loopback: false, reason: 'invalid-ipv6', family: 6 };
  return { ...classifyIPv6Groups(groups, allowLoopback), family: 6 };
}

/** Hostname-level blocklist applied before (and alongside) DNS resolution. */
export function blockedHostnameReason(hostname) {
  const h = String(hostname ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!h) return 'empty-hostname';
  if (h === 'localhost' || h.endsWith('.localhost') || h === 'localhost.localdomain' || h === 'ip6-localhost' || h === 'ip6-loopback') {
    return 'localhost';
  }
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localdomain') || h.endsWith('.home.arpa')) {
    return 'non-public hostname suffix';
  }
  if (h === 'metadata.google.internal' || h === 'metadata' || h === 'instance-data' || h === 'metadata.goog') {
    return 'cloud metadata hostname';
  }
  if (h.endsWith('.onion')) return 'tor hidden service';
  return null;
}

function stripBrackets(hostname) {
  const h = String(hostname ?? '');
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}

/**
 * Validate the URL shape (protocol, credentials, hostname blocklist) and return a URL object.
 * Does not perform DNS resolution.
 */
export function normalizeTargetUrl(rawUrl, baseUrl) {
  let str = String(rawUrl ?? '').trim();
  if (!str) throw new SafeFetchError('INVALID_URL', 'Empty URL');
  if (baseUrl) {
    try {
      str = new URL(str, baseUrl).href;
    } catch {
      throw new SafeFetchError('INVALID_URL', `Invalid URL: ${rawUrl}`);
    }
  } else if (!/^[a-z][a-z0-9+.-]*:/i.test(str)) {
    // Allow bare domains like "example.com" by defaulting to HTTPS.
    str = `https://${str}`;
  }

  let url;
  try {
    url = new URL(str);
  } catch {
    throw new SafeFetchError('INVALID_URL', `Invalid URL: ${rawUrl}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SafeFetchError('BLOCKED_PROTOCOL', `Only http:// and https:// are allowed (got ${url.protocol})`);
  }
  if (url.username || url.password) {
    throw new SafeFetchError('URL_HAS_CREDENTIALS', 'URLs containing credentials are not allowed');
  }

  const host = stripBrackets(url.hostname);
  const hostReason = blockedHostnameReason(host);
  if (hostReason) {
    throw new SafeFetchError('SSRF_BLOCKED', `Blocked hostname "${host}" (${hostReason})`, { reason: hostReason, host });
  }
  return url;
}

const defaultLookup = (hostname, options) => dns.lookup(hostname, options);

/**
 * Resolve a URL's hostname and verify that every resolved address is public.
 * Returns the pinned address list to connect to.
 */
export async function resolveTargetAddresses(url, { allowLoopback = false, lookup = defaultLookup } = {}) {
  const host = stripBrackets(url.hostname);
  let addresses;
  const literalFamily = net.isIP(host);
  if (literalFamily) {
    addresses = [{ address: host, family: literalFamily }];
  } else {
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch (err) {
      throw new SafeFetchError('DNS_ERROR', `DNS lookup failed for ${host}: ${err.message}`, { host, causeCode: err.code });
    }
  }
  if (!Array.isArray(addresses)) addresses = [addresses];
  const normalized = addresses
    .filter(Boolean)
    .map((a) => (typeof a === 'string' ? { address: a, family: net.isIP(a) } : { address: a.address, family: a.family || net.isIP(a.address) }))
    .filter((a) => a.address);

  if (normalized.length === 0) {
    throw new SafeFetchError('DNS_ERROR', `No addresses found for ${host}`, { host });
  }

  for (const addr of normalized) {
    const verdict = classifyIp(addr.address, { allowLoopback });
    if (verdict.blocked) {
      throw new SafeFetchError('SSRF_BLOCKED', `Blocked non-public address ${addr.address} (${verdict.reason}) for ${host}`, {
        host,
        address: addr.address,
        reason: verdict.reason,
      });
    }
  }
  return normalized;
}

/* -------------------------------------------------------------------------- */
/* Low-level HTTP request with pinned address                                 */
/* -------------------------------------------------------------------------- */

function pinnedLookup(addresses) {
  return (hostname, options, callback) => {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    const wantFamily = opts && opts.family ? Number(opts.family) : 0;
    const pick = (wantFamily && addresses.find((a) => a.family === wantFamily)) || addresses[0];
    if (opts && opts.all) {
      cb(null, addresses.map((a) => ({ address: a.address, family: a.family })));
      return;
    }
    cb(null, pick.address, pick.family);
  };
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function requestOnce(url, addresses, { timeoutMs, maxBytes, userAgent, accept = DEFAULT_ACCEPT }) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const startedAt = Date.now();
    const host = stripBrackets(url.hostname);
    let settled = false;
    let timer = null;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    const fail = (error) => finish(reject, error);

    let req;
    try {
      req = transport.request(
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || (isHttps ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: {
            'User-Agent': userAgent,
            Accept: accept,
            'Accept-Encoding': 'gzip, deflate, br',
            'Accept-Language': 'en-US,en;q=0.9,ko;q=0.8',
            Connection: 'close',
          },
          lookup: pinnedLookup(addresses),
          autoSelectFamily: false,
          rejectUnauthorized: true,
        },
      );
    } catch (err) {
      fail(new SafeFetchError('NETWORK_ERROR', `Could not create request: ${err.message}`));
      return;
    }

    timer = setTimeout(() => {
      const err = new SafeFetchError('TIMEOUT', `Request timed out after ${timeoutMs} ms`, { timeoutMs });
      req.destroy(err);
      fail(err);
    }, Math.max(1, timeoutMs));

    req.on('error', (err) => {
      if (err instanceof SafeFetchError) {
        fail(err);
        return;
      }
      const code = err.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'NETWORK_ERROR';
      fail(new SafeFetchError(code, `Request failed: ${err.message}`, { causeCode: err.code }));
    });

    req.on('response', (res) => {
      const statusCode = res.statusCode ?? 0;
      const base = {
        statusCode,
        headers: res.headers,
        url,
        responseTimeMs: Date.now() - startedAt,
      };

      if (REDIRECT_STATUSES.has(statusCode) && res.headers.location) {
        res.resume();
        finish(resolve, { ...base, redirectTo: res.headers.location, body: Buffer.alloc(0), truncated: false });
        return;
      }

      const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase().trim();
      let stream = res;
      try {
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      } catch (err) {
        res.destroy();
        fail(new SafeFetchError('DECOMPRESSION_ERROR', `Could not decode response: ${err.message}`));
        return;
      }

      const chunks = [];
      let total = 0;
      let truncated = false;
      let done = false;

      const finalize = () => {
        if (done) return;
        done = true;
        finish(resolve, {
          ...base,
          responseTimeMs: Date.now() - startedAt,
          body: Buffer.concat(chunks),
          truncated,
        });
      };

      const onData = (chunk) => {
        if (done) return;
        const remaining = maxBytes - total;
        if (chunk.length > remaining) {
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
            total += remaining;
          }
          truncated = true;
          // Stop downloading; keep the first maxBytes for analysis.
          try {
            stream.destroy();
          } catch {
            /* ignore */
          }
          try {
            res.destroy();
          } catch {
            /* ignore */
          }
          finalize();
          return;
        }
        chunks.push(chunk);
        total += chunk.length;
      };

      stream.on('data', onData);
      stream.on('end', finalize);
      stream.on('error', (err) => {
        if (done || truncated) return;
        done = true;
        fail(new SafeFetchError('DECOMPRESSION_ERROR', `Response stream error: ${err.message}`, { causeCode: err.code }));
      });
      res.on('aborted', () => {
        if (done || truncated) return;
        done = true;
        fail(new SafeFetchError('NETWORK_ERROR', 'Connection closed before the response completed'));
      });
      res.on('error', (err) => {
        if (done || truncated) return;
        done = true;
        fail(new SafeFetchError('NETWORK_ERROR', `Response error: ${err.message}`, { causeCode: err.code }));
      });
    });

    req.end();
  });
}

function withTimeout(promise, ms, code, message) {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.reject(new SafeFetchError(code, message));
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SafeFetchError(code, message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Create a fetcher bound to the given safety limits.
 *
 * @param {object} [options]
 * @param {number} [options.timeoutMs=15000]   Total deadline per fetch (all redirect hops).
 * @param {number} [options.maxBytes=2097152]  Max decompressed body size kept.
 * @param {number} [options.maxRedirects=5]
 * @param {boolean} [options.allowLoopback=false] Test-only relaxation of loopback addresses.
 * @param {string} [options.userAgent]
 * @param {Function} [options.lookup] Custom DNS lookup (injectable for tests).
 */
export function createSafeFetcher(options = {}) {
  const cfg = {
    timeoutMs: options.timeoutMs ?? 15000,
    maxBytes: options.maxBytes ?? 2 * 1024 * 1024,
    maxRedirects: options.maxRedirects ?? 5,
    allowLoopback: options.allowLoopback ?? false,
    userAgent: options.userAgent ?? BOT_USER_AGENT,
    lookup: options.lookup ?? defaultLookup,
  };

  /**
   * @param {string} inputUrl
   * @param {object} [overrides] { timeoutMs?, maxBytes?, accept? }
   */
  return async function fetchSafe(inputUrl, overrides = {}) {
    const timeoutMs = overrides.timeoutMs ?? cfg.timeoutMs;
    const maxBytes = overrides.maxBytes ?? cfg.maxBytes;
    const deadline = Date.now() + timeoutMs;
    let current = normalizeTargetUrl(inputUrl);
    const redirectChain = [];

    for (let hop = 0; hop <= cfg.maxRedirects; hop += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        const err = new SafeFetchError('TIMEOUT', `Request timed out after ${timeoutMs} ms`, { timeoutMs, redirectChain });
        throw err;
      }

      let addresses;
      try {
        addresses = await withTimeout(
          resolveTargetAddresses(current, { allowLoopback: cfg.allowLoopback, lookup: cfg.lookup }),
          remaining,
          'TIMEOUT',
          `DNS resolution timed out after ${timeoutMs} ms`,
        );
      } catch (err) {
        if (err instanceof SafeFetchError) {
          err.redirectChain = redirectChain;
          throw err;
        }
        throw err;
      }

      let res;
      try {
        res = await requestOnce(current, addresses, {
          timeoutMs: Math.max(1, deadline - Date.now()),
          maxBytes,
          userAgent: cfg.userAgent,
          accept: overrides.accept,
        });
      } catch (err) {
        if (err instanceof SafeFetchError) {
          err.redirectChain = redirectChain;
          throw err;
        }
        throw err;
      }

      if (res.redirectTo) {
        let nextUrl;
        try {
          nextUrl = new URL(res.redirectTo, current);
        } catch {
          throw new SafeFetchError('INVALID_REDIRECT', `Invalid redirect target: ${res.redirectTo}`, { redirectChain });
        }
        redirectChain.push({ from: current.href, to: nextUrl.href, statusCode: res.statusCode });
        if (hop === cfg.maxRedirects) {
          throw new SafeFetchError('TOO_MANY_REDIRECTS', `Exceeded ${cfg.maxRedirects} redirects`, { redirectChain });
        }
        current = normalizeTargetUrl(nextUrl.href);
        continue;
      }

      return {
        url: current.href,
        statusCode: res.statusCode,
        headers: res.headers,
        body: res.body,
        truncated: res.truncated,
        bytes: res.body.length,
        responseTimeMs: res.responseTimeMs,
        redirectChain,
      };
    }

    throw new SafeFetchError('TOO_MANY_REDIRECTS', `Exceeded ${cfg.maxRedirects} redirects`, { redirectChain });
  };
}
