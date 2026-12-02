import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { SECURITY_HEADERS } from '../src/worker.js';

function makeAssets(map) {
  return {
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (map[path]) return map[path]();
      return new Response('Not Found', { status: 404 });
    },
  };
}

test('worker rejects non-GET/HEAD methods with 405 and security headers', async () => {
  const req = new Request('https://example.workers.dev/', { method: 'POST' });
  const res = await worker.fetch(req, { ASSETS: makeAssets({}) }, {});
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('Allow'), 'GET, HEAD');
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('worker serves static assets directly when present in env.ASSETS', async () => {
  const req = new Request('https://example.workers.dev/index.html', { method: 'GET' });
  const env = {
    ASSETS: makeAssets({
      '/index.html': () => new Response('<h1>ok</h1>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    }),
  };
  const res = await worker.fetch(req, env, {});
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<h1>ok</h1>');
});

test('worker blocks arbitrary paths outside allowlist with 404 and security headers', async () => {
  const req = new Request('https://example.workers.dev/package.json', { method: 'GET' });
  const res = await worker.fetch(req, { ASSETS: makeAssets({}) }, {});
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Content-Security-Policy'), SECURITY_HEADERS['Content-Security-Policy']);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('worker security headers permit self camera and disallow framing', () => {
  assert.match(SECURITY_HEADERS['Permissions-Policy'], /camera=\(self\)/);
  assert.match(SECURITY_HEADERS['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(SECURITY_HEADERS['Content-Security-Policy'], /unsafe-eval/);
  assert.doesNotMatch(SECURITY_HEADERS['Content-Security-Policy'], /unsafe-inline/);
});
