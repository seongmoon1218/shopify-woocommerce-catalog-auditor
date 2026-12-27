import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockServer } from './helpers/mock-server.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Run src/main.js as a real child process with a temporary (or given) local Apify storage. */
async function runActor({ input, env = {}, storageDir: existingStorageDir = null }) {
  const storageDir = existingStorageDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'cataudit-actor-')));
  const kvDir = path.join(storageDir, 'key_value_stores', 'default');
  await fs.mkdir(kvDir, { recursive: true });
  await fs.writeFile(path.join(kvDir, 'INPUT.json'), JSON.stringify(input ?? {}), 'utf8');

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/main.js'], {
      cwd: projectRoot,
      env: {
        ...process.env,
        CRAWLEE_STORAGE_DIR: storageDir,
        AUDIT_ALLOW_LOOPBACK: '1',
        APIFY_IS_AT_HOME: '',
        APIFY_TOKEN: '',
        APIFY_USER_IS_PAYING: '1',
        ACTOR_TEST_PAY_PER_EVENT: '1',
        ACTOR_USE_CHARGING_LOG_DATASET: '1',
        ACTOR_MAX_TOTAL_CHARGE_USD: '100',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('exit', async (code) => {
      const readJsonDir = async (dir) => {
        try {
          const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
          const out = [];
          for (const f of files) out.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
          return out;
        } catch {
          return [];
        }
      };
      try {
        const items = await readJsonDir(path.join(storageDir, 'datasets', 'default'));
        const chargingLog = await readJsonDir(path.join(storageDir, 'datasets', 'charging_log'));
        let summary = null;
        try {
          summary = JSON.parse(await fs.readFile(path.join(kvDir, 'SUMMARY.json'), 'utf8'));
        } catch {
          summary = null;
        }
        resolve({ code, stdout, stderr, items, chargingLog, summary, storageDir });
      } catch (err) {
        reject(err);
      }
    });
  });
}

test('main.js end-to-end: audits stores, writes dataset + SUMMARY + state store, charges one event per audited store', async () => {
  const mock = await startMockServer();
  try {
    const input = {
      storeUrls: [
        { url: `${mock.baseUrl}/shopify` },
        `${mock.baseUrl}/shopify`, // duplicate → skipped by input normalization
        `${mock.baseUrl}/woo`,
        `${mock.baseUrl}/not-store`,
        `${mock.baseUrl}/beta`,
        'http://[bad-url',
      ],
      maxProductsPerStore: 20,
      sampleProductPages: 0,
      maxConcurrency: 2,
    };
    const run = await runActor({ input });

    assert.equal(run.code, 0, `actor exited with ${run.code}\n${run.stderr}`);
    assert.equal(run.items.length, 5, '4 valid stores + 1 invalid store error record');

    const byUrl = Object.fromEntries(run.items.map((i) => [i.storeUrl, i]));
    assert.equal(byUrl[`${mock.baseUrl}/shopify`].auditStatus, 'audited');
    assert.equal(byUrl[`${mock.baseUrl}/shopify`].platform, 'shopify');
    assert.equal(byUrl[`${mock.baseUrl}/shopify`].productCount, 20);
    assert.equal(byUrl[`${mock.baseUrl}/shopify`].chargeable, true);
    assert.equal(byUrl[`${mock.baseUrl}/shopify`].changes.status, 'baseline');

    assert.equal(byUrl[`${mock.baseUrl}/woo`].auditStatus, 'audited');
    assert.equal(byUrl[`${mock.baseUrl}/woo`].platform, 'woocommerce');
    assert.equal(byUrl[`${mock.baseUrl}/woo`].productCount, 3);

    assert.equal(byUrl[`${mock.baseUrl}/not-store`].auditStatus, 'not_supported');
    assert.equal(byUrl[`${mock.baseUrl}/not-store`].chargeable, false);
    assert.equal(byUrl[`${mock.baseUrl}/beta`].skipReason, 'EMPTY_CATALOG');
    assert.equal(byUrl['http://[bad-url'].auditStatus, 'error');
    assert.equal(byUrl['http://[bad-url'].chargeable, false);

    // Paying user: exactly one store-audited charge per audited store
    assert.equal(run.chargingLog.length, 2);
    assert.ok(run.chargingLog.every((c) => c.eventName === 'store-audited' && c.chargedCount === 1));

    assert.equal(run.summary.audited, 2);
    assert.equal(run.summary.notSupported, 2);
    assert.equal(run.summary.failed, 1);
    assert.equal(run.summary.skipped, 0);
    assert.equal(run.summary.chargedEvents, 2);
    assert.equal(run.summary.freeEventsUsed, 0);
    assert.equal(run.summary.totalStores, 4);
    assert.equal(run.summary.pricing.event, 'store-audited');
    assert.equal(run.summary.pricing.priceUsd, 0.004);
    assert.equal(run.summary.pricing.freeTierEventsPerRun, 25);
    assert.equal(run.summary.stateStoreName, 'catalog-auditor-state');
    assert.ok(run.summary.averageCatalogScore > 0);

    // Named state store holds one snapshot per audited store
    const stateDir = path.join(run.storageDir, 'key_value_stores', 'catalog-auditor-state');
    const files = (await fs.readdir(stateDir)).filter((f) => f.endsWith('.json'));
    assert.equal(files.length, 2);
    assert.ok(files.every((f) => f.startsWith('store-')));

    // Second run: reading the saved snapshot turns the result into a comparison
    const run2 = await runActor({ input, storageDir: run.storageDir });
    assert.equal(run2.code, 0, run2.stderr);
    const again = run2.items.find((i) => i.storeUrl === `${mock.baseUrl}/shopify`);
    assert.equal(again.changes.status, 'compared');
    assert.ok(again.changes.baselineCapturedAt);
    assert.equal(again.changes.counts.totalChanges, 0);
  } finally {
    await mock.close();
  }
});

test('main.js free tier: non-paying users get the first 25 audited stores free, then events are charged', async () => {
  const mock = await startMockServer();
  try {
    const storeUrls = Array.from({ length: 27 }, (_, i) => `${mock.baseUrl}/shopify-${i + 1}`);
    const run = await runActor({
      input: { storeUrls, maxProductsPerStore: 1, sampleProductPages: 0, checkStorefront: false, trackChanges: false, maxConcurrency: 5 },
      env: { APIFY_USER_IS_PAYING: '0' },
    });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.items.length, 27);
    assert.equal(run.summary.audited, 27);
    assert.equal(run.summary.freeEventsUsed, 25);
    assert.equal(run.summary.chargedEvents, 2);
    assert.equal(run.chargingLog.length, 2);
    assert.equal(run.summary.stateStoreName, null);
  } finally {
    await mock.close();
  }
});

test('main.js: robots-skipped and SSRF-blocked stores are recorded but never charged', async () => {
  const disallowMock = await startMockServer({ robotsTxt: 'User-agent: *\nDisallow: /\n' });
  const mock = await startMockServer();
  try {
    const run = await runActor({
      input: {
        storeUrls: [
          `${disallowMock.baseUrl}/shopify`,
          'http://169.254.169.254/latest/meta-data/',
          `${mock.baseUrl}/shopify`,
        ],
        maxProductsPerStore: 5,
        sampleProductPages: 0,
        checkStorefront: false,
      },
    });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.items.length, 3);
    const byStatus = run.items.reduce((acc, item) => {
      acc[item.auditStatus] = (acc[item.auditStatus] || 0) + 1;
      return acc;
    }, {});
    assert.deepEqual(byStatus, { skipped: 1, error: 1, audited: 1 });

    const skipped = run.items.find((i) => i.auditStatus === 'skipped');
    assert.equal(skipped.skipReason, 'robots_disallowed');
    assert.equal(skipped.chargeable, false);
    const blocked = run.items.find((i) => i.auditStatus === 'error');
    assert.equal(blocked.error.code, 'SSRF_BLOCKED');
    assert.equal(blocked.chargeable, false);

    assert.equal(run.chargingLog.length, 1);
    assert.equal(run.summary.audited, 1);
    assert.equal(run.summary.skipped, 1);
    assert.equal(run.summary.failed, 1);
    assert.equal(run.summary.chargedEvents, 1);
  } finally {
    await disallowMock.close();
    await mock.close();
  }
});

test('main.js: empty / invalid input exits cleanly with a helpful message and no charges', async () => {
  const run = await runActor({ input: { storeUrls: ['not a valid url'] } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].auditStatus, 'error');
  assert.equal(run.summary.audited, 0);
  assert.equal(run.summary.chargedEvents, 0);
  assert.equal(run.chargingLog.length, 0);
  assert.match(run.summary.exitMessage, /No valid store URLs/);
});
