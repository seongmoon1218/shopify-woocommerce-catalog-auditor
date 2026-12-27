import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyIp,
  blockedHostnameReason,
  normalizeTargetUrl,
  resolveTargetAddresses,
  createSafeFetcher,
  SafeFetchError,
} from '../src/safe-http.js';
import { startMockServer } from './helpers/mock-server.js';

test('classifyIp blocks loopback, private, link-local, metadata and special IPv4 ranges', () => {
  const blocked = [
    '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255',
    '192.168.0.1', '192.168.255.255', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0',
    '224.0.0.1', '240.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1', '198.51.100.7', '203.0.113.9',
  ];
  for (const ip of blocked) {
    const verdict = classifyIp(ip);
    assert.equal(verdict.blocked, true, `${ip} should be blocked`);
    assert.ok(verdict.reason, `${ip} should carry a reason`);
  }
});

test('classifyIp blocks loopback, ULA, link-local, multicast, documentation and mapped IPv6', () => {
  const blocked = [
    '::1', '::', 'fc00::1', 'fd12:3456:789a::1', 'fe80::1', 'fec0::1', 'ff02::1', '::ffff:127.0.0.1',
    '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '0100::1',
  ];
  for (const ip of blocked) {
    assert.equal(classifyIp(ip).blocked, true, `${ip} should be blocked`);
  }
});

test('classifyIp allows public IPv4/IPv6 addresses', () => {
  const allowed = [
    '8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '172.15.255.255', '192.169.0.1', '11.0.0.1',
    '2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '::ffff:8.8.8.8',
  ];
  for (const ip of allowed) {
    assert.equal(classifyIp(ip).blocked, false, `${ip} should be allowed`);
  }
});

test('allowLoopback relaxes only loopback; private and metadata stay blocked', () => {
  assert.equal(classifyIp('127.0.0.1', { allowLoopback: true }).blocked, false);
  assert.equal(classifyIp('127.0.0.1', { allowLoopback: true }).loopback, true);
  assert.equal(classifyIp('::1', { allowLoopback: true }).blocked, false);
  assert.equal(classifyIp('::ffff:127.0.0.1', { allowLoopback: true }).blocked, false);
  for (const ip of ['10.0.0.1', '192.168.1.5', '169.254.169.254', '172.16.0.1', 'fc00::1', 'fe80::1']) {
    assert.equal(classifyIp(ip, { allowLoopback: true }).blocked, true, `${ip} must stay blocked for loopback tests`);
  }
});

test('blockedHostnameReason rejects localhost, internal suffixes and metadata hostnames', () => {
  for (const host of ['localhost', 'app.localhost', 'printer.local', 'db.internal', 'x.home.arpa', 'metadata.google.internal', 'abc.onion', 'localhost.localdomain']) {
    assert.ok(blockedHostnameReason(host), `${host} should be rejected`);
  }
  for (const host of ['example.com', 'shop.kr', 'sub.domain.co.uk']) {
    assert.equal(blockedHostnameReason(host), null, `${host} should pass`);
  }
});

test('normalizeTargetUrl enforces http(s), rejects credentials and non-public hostnames', () => {
  assert.equal(normalizeTargetUrl('example.com').href, 'https://example.com/');
  assert.equal(normalizeTargetUrl('https://example.com/a?b=1').href, 'https://example.com/a?b=1');

  for (const bad of ['ftp://example.com/file', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi']) {
    assert.throws(() => normalizeTargetUrl(bad), (err) => err instanceof SafeFetchError && err.code === 'BLOCKED_PROTOCOL', bad);
  }
  assert.throws(() => normalizeTargetUrl('http://user:pass@example.com/'), (err) => err.code === 'URL_HAS_CREDENTIALS');
  assert.throws(() => normalizeTargetUrl('http://localhost:8080/'), (err) => err.code === 'SSRF_BLOCKED');
  assert.throws(() => normalizeTargetUrl('http://service.internal/'), (err) => err.code === 'SSRF_BLOCKED');
});

test('resolveTargetAddresses rejects IP literals, decimal/hex-encoded loopback and any private DNS answer', async () => {
  assert.equal(normalizeTargetUrl('http://2130706433/').hostname, '127.0.0.1');
  await assert.rejects(
    resolveTargetAddresses(new URL('http://2130706433/')),
    (err) => err.code === 'SSRF_BLOCKED' && err.details.address === '127.0.0.1',
  );
  await assert.rejects(resolveTargetAddresses(new URL('http://0x7f000001/')), (err) => err.code === 'SSRF_BLOCKED');
  await assert.rejects(
    resolveTargetAddresses(new URL('http://169.254.169.254/latest/meta-data/')),
    (err) => err.code === 'SSRF_BLOCKED' && err.details.reason.includes('metadata'),
  );
  await assert.rejects(resolveTargetAddresses(new URL('http://[::1]/')), (err) => err.code === 'SSRF_BLOCKED');
  await assert.rejects(resolveTargetAddresses(new URL('http://10.0.0.5/')), (err) => err.code === 'SSRF_BLOCKED');

  const mixedLookup = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ];
  await assert.rejects(
    resolveTargetAddresses(new URL('http://rebind.example/'), { lookup: mixedLookup }),
    (err) => err.code === 'SSRF_BLOCKED' && err.details.address === '127.0.0.1',
  );

  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const pinned = await resolveTargetAddresses(new URL('https://shop.example/'), { lookup: publicLookup });
  assert.deepEqual(pinned, [{ address: '93.184.216.34', family: 4 }]);

  const failingLookup = async () => {
    throw new Error('ENOTFOUND');
  };
  await assert.rejects(resolveTargetAddresses(new URL('http://nope.example/'), { lookup: failingLookup }), (err) => err.code === 'DNS_ERROR');
});

test('safe fetcher blocks loopback by default and makes no request to the server', async () => {
  const mock = await startMockServer();
  try {
    const fetchSafe = createSafeFetcher({ timeoutMs: 2000 });
    await assert.rejects(fetchSafe(`${mock.baseUrl}/shopify/products.json`), (err) => err instanceof SafeFetchError && err.code === 'SSRF_BLOCKED');
    assert.equal(mock.requests.length, 0, 'no HTTP request should reach a blocked address');
  } finally {
    await mock.close();
  }
});

test('safe fetcher with allowLoopback fetches and blocks redirects to metadata / private addresses and loops', async () => {
  const mock = await startMockServer();
  try {
    const fetchSafe = createSafeFetcher({ timeoutMs: 3000, allowLoopback: true, maxRedirects: 3 });

    const direct = await fetchSafe(`${mock.baseUrl}/shopify/products.json?limit=1&page=1`);
    assert.equal(direct.statusCode, 200);
    assert.match(direct.body.toString('utf8'), /Mock Product 1/);
    assert.equal(direct.truncated, false);

    await assert.rejects(fetchSafe(`${mock.baseUrl}/redirectshop/products.json`), (err) => {
      assert.equal(err.code, 'SSRF_BLOCKED');
      assert.equal(err.details.address, '169.254.169.254');
      assert.equal(err.redirectChain.length, 1);
      return true;
    });
  } finally {
    await mock.close();
  }
});

test('safe fetcher enforces timeout and response size cap', async () => {
  const mock = await startMockServer({ slowMs: 2000 });
  try {
    const fetchSafe = createSafeFetcher({ timeoutMs: 3000, allowLoopback: true });

    const started = Date.now();
    await assert.rejects(fetchSafe(`${mock.baseUrl}/slowshop/products.json`, { timeoutMs: 250 }), (err) => err.code === 'TIMEOUT');
    assert.ok(Date.now() - started < 1500, 'timeout must abort the request promptly');

    const capped = await fetchSafe(`${mock.baseUrl}/huge`, { maxBytes: 1024 });
    assert.equal(capped.truncated, true);
    assert.equal(capped.bytes, 1024);
  } finally {
    await mock.close();
  }
});
