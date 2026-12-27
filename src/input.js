/**
 * Input normalization for the Actor.
 *
 * Accepts the Apify "Start URLs" editor format (array of { url } objects) as
 * well as a plain array of strings or a newline-separated string, and clamps
 * every numeric option.
 */

import { DEFAULT_AUDIT_OPTIONS } from './auditor.js';

export const LIMITS = Object.freeze({
  maxStores: 2000,
  maxProductsPerStore: { min: 1, max: 5000, default: DEFAULT_AUDIT_OPTIONS.maxProductsPerStore },
  sampleProductPages: { min: 0, max: 3, default: DEFAULT_AUDIT_OPTIONS.sampleProductPages },
  thinDescriptionWords: { min: 5, max: 200, default: DEFAULT_AUDIT_OPTIONS.thinDescriptionWords },
  requestTimeoutSecs: { min: 3, max: 60, default: 15 },
  maxResponseKb: { min: 64, max: 10240, default: 2048 },
  maxConcurrency: { min: 1, max: 20, default: DEFAULT_AUDIT_OPTIONS.maxConcurrency },
});

function clampInt(value, { min, max, default: fallback }) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function candidateFromEntry(entry) {
  if (typeof entry === 'string') return entry.trim();
  if (entry && typeof entry === 'object') {
    if (typeof entry.url === 'string') return entry.url.trim();
    if (typeof entry.href === 'string') return entry.href.trim();
  }
  return '';
}

/**
 * Dedupe key: scheme-less hostname (www stripped) + path (trailing slashes removed).
 */
function dedupeKey(candidate) {
  const normalized = /^[a-z][a-z0-9+.-]*:/i.test(candidate) ? candidate : `https://${candidate}`;
  const url = new URL(normalized);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw Object.assign(new Error('Only http(s) URLs are supported'), { code: 'BLOCKED_PROTOCOL' });
  }
  if (url.username || url.password) {
    throw Object.assign(new Error('URLs containing credentials are not allowed'), { code: 'URL_HAS_CREDENTIALS' });
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let path = url.pathname.replace(/\/+$/, '');
  if (path === '/') path = '';
  return `${host}${url.port ? `:${url.port}` : ''}${path}`;
}

/**
 * @param {object} rawInput Actor input object (may be null/undefined)
 * @returns {{stores: string[], options: object, errors: Array<{url: string, error: {code: string, message: string}}>}}
 */
export function normalizeInput(rawInput) {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const stores = [];
  const errors = [];
  const seen = new Set();

  const addEntry = (entry, where) => {
    const candidate = candidateFromEntry(entry);
    if (!candidate) {
      errors.push({
        url: typeof entry === 'string' ? entry : JSON.stringify(entry ?? null),
        error: { code: 'INVALID_URL', message: `Empty or invalid store entry in ${where}` },
      });
      return;
    }
    let key;
    try {
      key = dedupeKey(candidate);
    } catch (err) {
      const code =
        err && (err.code === 'BLOCKED_PROTOCOL' || err.code === 'URL_HAS_CREDENTIALS') ? err.code : 'INVALID_URL';
      errors.push({
        url: candidate,
        error: { code, message: code === 'INVALID_URL' ? 'Not a valid store URL' : err.message },
      });
      return;
    }
    if (seen.has(key)) return;
    if (stores.length >= LIMITS.maxStores) {
      errors.push({ url: candidate, error: { code: 'TOO_MANY_STORES', message: `More than ${LIMITS.maxStores} stores were provided; this entry was skipped.` } });
      return;
    }
    seen.add(key);
    stores.push(candidate);
  };

  const source = input.storeUrls ?? input.stores ?? input.startUrls ?? [];
  if (Array.isArray(source)) {
    for (const entry of source) addEntry(entry, 'storeUrls');
  } else if (typeof source === 'string') {
    for (const part of source.split(/[\n,]/)) {
      if (part.trim()) addEntry(part, 'storeUrls');
    }
  } else if (source !== null && source !== undefined) {
    errors.push({ url: JSON.stringify(source), error: { code: 'INVALID_URL', message: 'storeUrls must be an array of store URLs/domains or { url } objects' } });
  }

  const maxProductsPerStore = clampInt(input.maxProductsPerStore, LIMITS.maxProductsPerStore);
  const sampleProductPages = clampInt(input.sampleProductPages, LIMITS.sampleProductPages);
  const thinDescriptionWords = clampInt(input.thinDescriptionWords, LIMITS.thinDescriptionWords);
  const requestTimeoutSecs = clampInt(input.requestTimeoutSecs, LIMITS.requestTimeoutSecs);
  const maxResponseKb = clampInt(input.maxResponseKb, LIMITS.maxResponseKb);
  const maxConcurrency = clampInt(input.maxConcurrency, LIMITS.maxConcurrency);
  const checkStorefront = input.checkStorefront !== false;
  const trackChanges = input.trackChanges !== false;
  const respectRobotsTxt = input.respectRobotsTxt !== false;
  const stateStoreName =
    typeof input.stateStoreName === 'string' && input.stateStoreName.trim()
      ? input.stateStoreName.trim().slice(0, 63)
      : 'catalog-auditor-state';

  const options = {
    ...DEFAULT_AUDIT_OPTIONS,
    maxProductsPerStore,
    sampleProductPages,
    thinDescriptionWords,
    checkStorefront,
    trackChanges,
    respectRobotsTxt,
    timeoutMs: requestTimeoutSecs * 1000,
    maxResponseBytes: maxResponseKb * 1024,
    maxConcurrency,
    stateStoreName,
  };

  return { stores, options, errors };
}
