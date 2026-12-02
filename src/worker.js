// Cloudflare Worker entrypoint for FaceRecognition.
// Serves static assets via env.ASSETS and streams immutable ML model shards
// with edge caching, strict path allowlisting, and hardened security headers.

const MODEL_CDN_ORIGIN =
  'https://cdn.jsdelivr.net/gh/zis3c/Face-recognition@60ca0ad9df92a9307a5b3d226a508b25fb6d1b35';

const MODEL_FILES = new Map([
  ['/models/ssd-face/model.json', 'application/json; charset=utf-8'],
  ['/models/ssd-face/group1-shard1of1.bin', 'application/octet-stream'],
]);

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' https://cdn.jsdelivr.net https://static.cloudflareinsights.com; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://cloudflareinsights.com blob:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

function withSecurityHeaders(response, extraHeaders = {}) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function serveAllowlistedModel(request, pathname, contentType, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(request.url, { method: 'GET' });

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return request.method === 'HEAD'
        ? new Response(null, { status: cached.status, headers: cached.headers })
        : cached;
    }
  }

  const upstream = await fetch(`${MODEL_CDN_ORIGIN}${pathname}`, {
    method: 'GET',
    cf: { cacheEverything: true, cacheTtl: 31536000 },
  });

  if (!upstream.ok) {
    console.error(
      JSON.stringify({
        message: 'upstream model fetch failed',
        pathname,
        upstreamStatus: upstream.status,
      }),
    );
    return withSecurityHeaders(
      new Response(JSON.stringify({ error: 'Model artifact unavailable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
      { 'Cache-Control': 'no-store' },
    );
  }

  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  const contentLength = upstream.headers.get('Content-Length');
  const etag = upstream.headers.get('ETag');
  if (contentLength) headers.set('Content-Length', contentLength);
  if (etag) headers.set('ETag', etag);

  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }

  // Stream the model weights directly without buffering 4 MB in Worker memory.
  const fullResponse = new Response(upstream.body, { status: 200, headers });

  if (cache && ctx?.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, fullResponse.clone()));
  }

  if (request.method === 'HEAD') {
    await fullResponse.body?.cancel();
    return new Response(null, { status: 200, headers });
  }

  return fullResponse;
}

export default {
  async fetch(request, env, ctx) {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return withSecurityHeaders(
          new Response('Method Not Allowed', {
            status: 405,
            headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' },
          }),
          { 'Cache-Control': 'no-store' },
        );
      }

      const url = new URL(request.url);
      if (env?.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        if (assetResponse.status !== 404) {
          return assetResponse;
        }
      }

      const modelContentType = MODEL_FILES.get(url.pathname);
      if (modelContentType) {
        return await serveAllowlistedModel(request, url.pathname, modelContentType, ctx);
      }

      return withSecurityHeaders(
        new Response('Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }),
        { 'Cache-Control': 'no-store' },
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          message: 'unhandled worker error',
          path: new URL(request.url).pathname,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return withSecurityHeaders(
        new Response(JSON.stringify({ error: 'Internal server error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }),
        { 'Cache-Control': 'no-store' },
      );
    }
  },
};
