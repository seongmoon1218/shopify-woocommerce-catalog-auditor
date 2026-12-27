/**
 * Live smoke test against real public stores (needs internet).
 * Writes examples/live-output.json and docs/sample-output.json.
 *
 * Run: npm run live
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditStore, auditStores } from '../src/auditor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const TARGETS = [
  { url: 'https://www.allbirds.com', maxProductsPerStore: 500 },
  { url: 'https://demo.woostify.com', maxProductsPerStore: 500 },
];

async function main() {
  const options = { sampleProductPages: 1, checkStorefront: true, trackChanges: false, maxConcurrency: 2, timeoutMs: 20000 };
  const records = [];
  for (const t of TARGETS) {
    const started = Date.now();
    const rec = await auditStore(t.url, { ...options, maxProductsPerStore: t.maxProductsPerStore });
    records.push(rec);
    console.log(
      `- ${rec.auditStatus} ${rec.platform ?? '-'} ${rec.storeUrl} products=${rec.productCount} score=${rec.catalogScore} (${rec.catalogGrade}) issues=${rec.issues.length} in ${Date.now() - started}ms`,
    );
  }
  const output = `${JSON.stringify(records, null, 2)}\n`;
  await fs.writeFile(path.join(root, 'examples', 'live-output.json'), output, 'utf8');
  await fs.mkdir(path.join(root, 'docs'), { recursive: true });
  await fs.writeFile(path.join(root, 'docs', 'sample-output.json'), output, 'utf8');
  console.log('Wrote examples/live-output.json and docs/sample-output.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
