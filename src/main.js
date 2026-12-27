/**
 * Apify Actor entry point: Shopify & WooCommerce Catalog Auditor.
 *
 * Flow
 *   1. Read & normalize input (storeUrls + audit options).
 *   2. Audit each store with bounded concurrency (SSRF guard, timeouts, size cap,
 *      robots.txt respected by default): public catalog feed, catalog data
 *      quality checks, storefront SEO & policy checks, sampled product page
 *      structured data, and price/stock change detection.
 *   3. Push one dataset item per store.
 *   4. Charge `store-audited` ($0.004) per audited store (unsupported,
 *      robots-disallowed and unreachable stores are free; non-paying users get
 *      the first 25 events of a run free).
 *   5. Save a run SUMMARY to the default key-value store.
 */

import { Actor, log } from 'apify';
import { auditStores, buildErrorRecord } from './auditor.js';
import { normalizeInput } from './input.js';
import {
  ACTOR_VERSION,
  STORE_AUDITED_EVENT,
  STORE_AUDITED_PRICE_USD,
  FREE_TIER_EVENTS_PER_RUN,
} from './pricing.js';

const isPayingUser = () => process.env.APIFY_USER_IS_PAYING === '1';
// Test-only: lets local mock-server tests hit 127.0.0.1. Never enabled on the platform.
const loopbackAllowedForTests = () => process.env.AUDIT_ALLOW_LOOPBACK === '1' && process.env.APIFY_IS_AT_HOME !== '1';

await Actor.init();

let exitCode = 0;
let exitMessage = 'OK';

try {
  const rawInput = (await Actor.getInput()) ?? {};
  const { stores, options, errors } = normalizeInput(rawInput);
  const startedAt = new Date().toISOString();

  const stats = {
    totalStores: stores.length,
    inputErrors: errors.length,
    audited: 0,
    notSupported: 0,
    skipped: 0,
    failed: 0,
    totalProducts: 0,
    totalCatalogScore: 0,
    chargedEvents: 0,
    freeEventsUsed: 0,
    totalChangesDetected: 0,
  };
  let chargeLimitReached = false;

  // Named key-value store in the user's own account holds the per-store snapshots.
  let stateStore = null;
  if (options.trackChanges) {
    try {
      stateStore = await Actor.openKeyValueStore(options.stateStoreName);
    } catch (err) {
      log.warning(`Could not open state store "${options.stateStoreName}": ${err.message}`);
    }
  }

  // Invalid store entries become error records (never charged).
  for (const bad of errors) {
    await Actor.pushData(
      buildErrorRecord({
        rawUrl: bad.url,
        error: { code: bad.error.code, message: bad.error.message },
        auditedAt: startedAt,
      }),
    );
    stats.failed += 1;
  }

  if (stores.length === 0) {
    exitMessage = 'No valid store URLs provided. Add at least one Shopify or WooCommerce store to "storeUrls".';
  } else {
    await auditStores(
      stores,
      { ...options, stateStore, allowLoopback: loopbackAllowedForTests() },
      async (result) => {
        await Actor.pushData(result);

        if (result.auditStatus === 'audited') {
          stats.audited += 1;
          stats.totalProducts += result.productCount ?? 0;
          stats.totalCatalogScore += result.catalogScore ?? 0;
          stats.totalChangesDetected += result.changes?.counts?.totalChanges ?? 0;
        } else if (result.auditStatus === 'not_supported') {
          stats.notSupported += 1;
        } else if (result.auditStatus === 'skipped') {
          stats.skipped += 1;
        } else {
          stats.failed += 1;
        }

        if (!result.chargeable) return false;

        // Free tier: non-paying users get the first 25 audited stores of each run free.
        if (!isPayingUser() && stats.freeEventsUsed < FREE_TIER_EVENTS_PER_RUN) {
          stats.freeEventsUsed += 1;
          return false;
        }

        try {
          const charge = await Actor.charge({ eventName: STORE_AUDITED_EVENT, count: 1 });
          if (charge?.chargedCount > 0) stats.chargedEvents += charge.chargedCount;
          if (charge?.eventChargeLimitReached) {
            chargeLimitReached = true;
            return true; // stop scheduling further stores
          }
        } catch (err) {
          // Billing errors must not fail an otherwise successful audit run.
          log.warning(`Could not charge "${STORE_AUDITED_EVENT}": ${err.message}`);
        }
        return false;
      },
    );
  }

  const summary = {
    actorVersion: ACTOR_VERSION,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalStores: stores.length,
    inputErrors: errors.length,
    audited: stats.audited,
    notSupported: stats.notSupported,
    skipped: stats.skipped,
    failed: stats.failed,
    totalProducts: stats.totalProducts,
    averageCatalogScore: stats.audited > 0 ? Math.round((stats.totalCatalogScore / stats.audited) * 10) / 10 : null,
    totalChangesDetected: stats.totalChangesDetected,
    chargedEvents: stats.chargedEvents,
    freeEventsUsed: stats.freeEventsUsed,
    chargeLimitReached,
    stateStoreName: options.trackChanges ? options.stateStoreName : null,
    pricing: {
      model: 'PAY_PER_EVENT',
      event: STORE_AUDITED_EVENT,
      priceUsd: STORE_AUDITED_PRICE_USD,
      freeTierEventsPerRun: FREE_TIER_EVENTS_PER_RUN,
    },
    exitMessage,
  };

  await Actor.setValue('SUMMARY', summary);

  log.info(
    `Done: ${stats.audited} audited, ${stats.notSupported} not supported, ${stats.skipped} skipped (robots.txt), ${stats.failed} failed. Charged events: ${stats.chargedEvents}, free tier used: ${stats.freeEventsUsed}.`,
  );
} catch (err) {
  exitCode = 1;
  exitMessage = `Actor failed: ${err?.message || err}`;
  log.exception(err, 'Actor run failed');
} finally {
  await Actor.exit({ exitCode, statusMessage: exitMessage });
}
