import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { verifyBytes, RETRY_DELAYS_MS, REQUEST_TIMEOUT_MS } from './cloudflare-verify-response.mjs';

const url = 'https://example.invalid/sitemap.xml';
const expected = Buffer.from('new release');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(replies) {
  const calls = [], waits = [], logs = [];
  return {
    calls, waits, logs,
    options: {
      fetchImpl: async (target, options) => {
        calls.push({ target, options });
        assert.equal(target, url);
        assert.ok(options.signal instanceof AbortSignal);
        const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
        if (reply instanceof Error) throw reply;
        return new Response(reply.body, { status: reply.status ?? 200 });
      },
      wait: async (delay) => { waits.push(delay); },
      onRetry: (message) => { logs.push(message); },
    },
  };
}
function bounded(f) {
  assert.equal(f.calls.length, 6);
  assert.deepEqual(f.waits, RETRY_DELAYS_MS);
  assert.equal(f.logs.length, 5);
  assert.equal(new Set(f.calls.map((call) => call.options.signal)).size, 6);
}

test('matching bytes pass immediately with the original response and exact hash', async () => {
  const f = fixture([{ body: expected }]);
  const result = await verifyBytes(url, expected, 'sitemap.xml', f.options);
  assert.equal(result.response.status, 200);
  assert.equal(result.sha256, sha256(expected));
  assert.equal(result.response.bodyUsed, true);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.waits, []);
  assert.deepEqual(f.logs, []);
});

test('a stale first response is rejected and matching second response succeeds', async () => {
  const f = fixture([{ body: 'old release' }, { body: expected }]);
  const result = await verifyBytes(url, expected, 'sitemap.xml', f.options);
  assert.equal(result.sha256, sha256(expected));
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.waits, [5000]);
  assert.match(f.logs[0], /sitemap.xml: verification attempt 1\/6 failed.*deployed hash/s);
});

test('persistent equal-size stale bytes fail with exact expected and actual hashes within the bound', async () => {
  const stale = Buffer.from('old release');
  assert.equal(stale.length, expected.length);
  const f = fixture([{ body: stale }]);
  await assert.rejects(verifyBytes(url, expected, 'sitemap.xml', f.options), (error) => {
    assert.match(error.message, /sitemap.xml: deployed hash/);
    assert.equal(error.expected, sha256(expected));
    assert.equal(error.actual, sha256(stale));
    return true;
  });
  bounded(f);
  assert.equal(RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) + f.calls.length * REQUEST_TIMEOUT_MS, 215000);
});

for (const status of [404, 503]) {
  test(`persistent HTTP ${status} fails within the bound even with matching body bytes`, async () => {
    const f = fixture([{ status, body: expected }]);
    await assert.rejects(verifyBytes(url, expected, 'sitemap.xml', f.options), (error) => {
      assert.match(error.message, /HTTP status/);
      assert.equal(error.actual, status);
      assert.equal(error.expected, 200);
      return true;
    });
    bounded(f);
  });
}

test('a transient HTTP error retries and only accepts a subsequent 200 with matching bytes', async () => {
  const f = fixture([{ status: 503, body: expected }, { body: expected }]);
  const result = await verifyBytes(url, expected, 'sitemap.xml', f.options);
  assert.equal(result.response.status, 200);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.waits, [5000]);
});

test('persistent network errors are bounded and preserve the final error', async () => {
  const error = new TypeError('fetch failed');
  const f = fixture([error]);
  await assert.rejects(verifyBytes(url, expected, 'sitemap.xml', f.options), (actual) => actual === error);
  bounded(f);
});

test('a transient network error can recover without accepting unchecked bytes', async () => {
  const f = fixture([new TypeError('connection reset'), { body: expected }]);
  const result = await verifyBytes(url, expected, 'sitemap.xml', f.options);
  assert.equal(result.sha256, sha256(expected));
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.waits, [5000]);
});

test('real fetch aborts a stalled response body on every attempt and fails within the bound', { timeout: 5000 }, async () => {
  let requests = 0;
  const methods = [], waits = [];
  const server = createServer((request, response) => {
    requests++;
    methods.push(request.method);
    response.writeHead(200);
    response.write('incomplete body'); // Never ends: timeout must cover arrayBuffer(), not just headers.
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(verifyBytes(`http://127.0.0.1:${server.address().port}/sitemap.xml`, expected, 'sitemap.xml', {
      requestTimeoutMs: 50,
      wait: async (delay) => { waits.push(delay); },
      onRetry: () => {},
    }), (error) => /TimeoutError|AbortError/.test(error.name));
    assert.equal(requests, 6);
    assert.deepEqual(methods, Array(6).fill('GET'));
    assert.deepEqual(waits, RETRY_DELAYS_MS);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
