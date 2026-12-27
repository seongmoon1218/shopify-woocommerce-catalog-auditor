import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRobotsTxt, isPathAllowedByRobots, robotsDisallowsEverything } from '../src/robots.js';

test('parseRobotsTxt collects groups, rules and sitemaps (comments and blank lines ignored)', () => {
  const parsed = parseRobotsTxt(`
# comment
User-agent: *
Disallow: /admin
Allow: /admin/public
Sitemap: https://example.com/sitemap.xml

User-agent: CatalogAuditBot
User-agent: OtherBot
Disallow: /private/
`);
  assert.equal(parsed.groups.length, 2);
  assert.deepEqual(parsed.groups[0].agents, ['*']);
  assert.deepEqual(parsed.groups[0].rules, [
    { allow: false, pattern: '/admin' },
    { allow: true, pattern: '/admin/public' },
  ]);
  assert.deepEqual(parsed.groups[1].agents, ['catalogauditbot', 'otherbot']);
  assert.deepEqual(parsed.sitemaps, ['https://example.com/sitemap.xml']);
});

test('longest match wins and Allow wins ties', () => {
  const parsed = parseRobotsTxt('User-agent: *\nDisallow: /\nAllow: /\n');
  assert.equal(isPathAllowedByRobots(parsed, '/anything').allowed, true);

  const parsed2 = parseRobotsTxt('User-agent: *\nDisallow: /shop\nAllow: /shop/public\n');
  assert.equal(isPathAllowedByRobots(parsed2, '/shop/cart').allowed, false);
  assert.equal(isPathAllowedByRobots(parsed2, '/shop/public/item').allowed, true);
  assert.equal(isPathAllowedByRobots(parsed2, '/about').allowed, true);
});

test('specific user-agent group overrides the * group', () => {
  const allowedForBot = parseRobotsTxt('User-agent: *\nDisallow: /\n\nUser-agent: CatalogAuditBot\nAllow: /\n');
  assert.equal(isPathAllowedByRobots(allowedForBot, '/').allowed, true);

  const blockedForBot = parseRobotsTxt('User-agent: *\nAllow: /\n\nUser-agent: CatalogAuditBot\nDisallow: /\n');
  assert.equal(isPathAllowedByRobots(blockedForBot, '/').allowed, false);
  assert.match(isPathAllowedByRobots(blockedForBot, '/').rule, /Disallow: \//);
});

test('wildcards, end anchor and empty Disallow are handled', () => {
  const parsed = parseRobotsTxt('User-agent: *\nDisallow: /*.pdf$\nDisallow: /search\nDisallow:\n');
  assert.equal(isPathAllowedByRobots(parsed, '/brochure.pdf').allowed, false);
  assert.equal(isPathAllowedByRobots(parsed, '/brochure.pdf?x=1').allowed, true);
  assert.equal(isPathAllowedByRobots(parsed, '/search/results').allowed, false);
  assert.equal(isPathAllowedByRobots(parsed, '/').allowed, true);

  const empty = parseRobotsTxt('User-agent: *\nDisallow:\n');
  assert.equal(isPathAllowedByRobots(empty, '/').allowed, true);
  assert.equal(robotsDisallowsEverything(empty), false);
});

test('no rules means everything is allowed', () => {
  const parsed = parseRobotsTxt('');
  assert.equal(isPathAllowedByRobots(parsed, '/').allowed, true);
  const disallowAll = parseRobotsTxt('User-agent: *\nDisallow: /\n');
  assert.equal(robotsDisallowsEverything(disallowAll), true);
});

test('catalog paths (products.json query strings, wp-json, rest_route) are matched', () => {
  const parsed = parseRobotsTxt('User-agent: *\nDisallow: /products.json\nDisallow: /wp-json/wc/store\n');
  assert.equal(isPathAllowedByRobots(parsed, '/products.json?limit=250&page=1').allowed, false);
  assert.equal(isPathAllowedByRobots(parsed, '/wp-json/wc/store/v1/products?per_page=100').allowed, false);
  assert.equal(isPathAllowedByRobots(parsed, '/?rest_route=/wc/store/v1/products').allowed, true);
  assert.equal(isPathAllowedByRobots(parsed, '/').allowed, true);
});
