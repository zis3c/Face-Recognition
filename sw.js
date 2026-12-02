const OFFLINE_CACHE = 'facerecognition-offline-v2';
const MODEL_CACHE = 'facerecognition-models-v1';
const OFFLINE_FALLBACK_KEY = '/__facerecognition_offline_fallback__';

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="color-scheme" content="dark" />
  <meta name="theme-color" content="#07080a" />
  <title>FaceRecognition | Offline</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' fill='none'%3E%3Crect width='64' height='64' rx='14' fill='%23090B0E'/%3E%3Cpath d='M12 22V14a2 2 0 0 1 2-2h8M42 12h8a2 2 0 0 1 2 2v8M52 42v8a2 2 0 0 1-2 2h-8M22 52h-8a2 2 0 0 1-2-2v-8' stroke='%2322E568' stroke-width='4' stroke-linecap='round'/%3E%3Ccircle cx='32' cy='27' r='7.5' stroke='%23FFFFFF' stroke-width='3.6'/%3E%3Cpath d='M20 45.5a12.5 12.5 0 0 1 24 0' stroke='%23FFFFFF' stroke-width='3.6' stroke-linecap='round'/%3E%3C/svg%3E" />
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #07080a;
      color: #ffffff;
      font-family: "Segoe UI Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      position: relative;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
    }
    .brand {
      position: absolute;
      top: 20px;
      left: 20px;
      display: inline-flex;
      align-items: center;
      gap: 9px;
      text-decoration: none;
      z-index: 20;
    }
    .brand span {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #ffffff;
    }
    .brand .accent { color: #22e568; }
    .bg-grid {
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(to right, rgba(255, 255, 255, 0.04) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(255, 255, 255, 0.04) 1px, transparent 1px);
      background-size: 28px 28px;
      mask-image: radial-gradient(ellipse 65% 55% at 50% 50%, #000 55%, transparent 100%);
      -webkit-mask-image: radial-gradient(ellipse 65% 55% at 50% 50%, #000 55%, transparent 100%);
      pointer-events: none;
    }
    .card {
      position: relative;
      z-index: 10;
      width: 100%;
      max-width: 380px;
      border-radius: 22px;
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.05) 100%);
      padding: 32px 24px;
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.28),
        0 24px 48px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(24px) saturate(150%);
      -webkit-backdrop-filter: blur(24px) saturate(150%);
      text-align: center;
    }
    .icon-wrap {
      width: 54px;
      height: 54px;
      margin: 0 auto;
      display: grid;
      place-items: center;
      border-radius: 15px;
      border: 1px solid rgba(242, 85, 100, 0.34);
      background: rgba(242, 85, 100, 0.12);
      color: #ff8a96;
    }
    .title {
      margin-top: 14px;
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: #ffffff;
    }
    .message {
      margin: 8px auto 0;
      font-size: 13px;
      line-height: 1.55;
      color: rgba(255, 255, 255, 0.72);
      max-width: 300px;
    }
    .actions {
      margin-top: 24px;
      display: flex;
      gap: 8px;
      flex-direction: column;
    }
    .btn-primary,
    .btn-secondary {
      height: 44px;
      min-height: 44px;
      width: 100%;
      border-radius: 12px;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      text-decoration: none;
      cursor: pointer;
      transition: background 140ms ease, transform 110ms ease;
    }
    .btn-primary {
      background: #22e568;
      color: #06140c;
      border: 1px solid rgba(255, 255, 255, 0.16);
    }
    .btn-primary:hover { background: #38ee79; }
    .btn-primary:active { transform: scale(0.97); }
    .btn-secondary {
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
    }
    .btn-secondary:hover { background: rgba(255, 255, 255, 0.15); }
    .btn-secondary:active { transform: scale(0.97); }
    @media (min-width: 480px) {
      .actions { flex-direction: row; }
      .btn-primary, .btn-secondary { flex: 1; width: auto; }
      .brand { top: 24px; left: 28px; }
      .brand span { font-size: 14px; }
      .card { padding: 36px 30px; }
    }
  </style>
</head>
<body>
  <a class="brand" href="/">
    <svg width="20" height="20" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#090B0E"/>
      <path d="M12 22V14a2 2 0 0 1 2-2h8M42 12h8a2 2 0 0 1 2 2v8M52 42v8a2 2 0 0 1-2 2h-8M22 52h-8a2 2 0 0 1-2-2v-8" stroke="#22E568" stroke-width="4" stroke-linecap="round"/>
      <circle cx="32" cy="27" r="7.5" stroke="#FFFFFF" stroke-width="3.6"/>
      <path d="M20 45.5a12.5 12.5 0 0 1 24 0" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round"/>
    </svg>
    <span>Face<span class="accent">Recognition</span></span>
  </a>

  <div class="bg-grid" aria-hidden="true"></div>

  <main class="card">
    <div class="icon-wrap" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 20h.01"/>
        <path d="M8.5 16.429a5 5 0 0 1 7 0"/>
        <path d="M5 12.859a10 10 0 0 1 5.17-2.69"/>
        <path d="M19 12.859a10 10 0 0 0-2.007-1.523"/>
        <path d="M2 8.82a15 15 0 0 1 4.177-2.643"/>
        <path d="M22 8.82a15 15 0 0 0-11.288-3.764"/>
        <line x1="2" y1="2" x2="22" y2="22"/>
      </svg>
    </div>
    <h1 class="title">No connection</h1>
    <p class="message">You appear to be offline. Reconnect to the internet and retry to start the camera feed.</p>
    <div class="actions">
      <a href="" class="btn-primary">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
          <path d="M21 3v5h-5"/>
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
          <path d="M8 16H3v5"/>
        </svg>
        <span>Retry</span>
      </a>
      <a href="/" class="btn-secondary">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
          <polyline points="9 22 9 12 15 12 15 22"/>
        </svg>
        <span>Camera</span>
      </a>
    </div>
  </main>
</body>
</html>`;

function isImmutableModelAsset(url) {
  if (url.origin === self.location.origin && url.pathname.startsWith('/models/')) {
    return true;
  }
  return (
    url.origin === 'https://cdn.jsdelivr.net' &&
    url.pathname.startsWith('/npm/@vladmandic/face-api@1.7.15/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(OFFLINE_CACHE).then((cache) =>
      cache.put(
        OFFLINE_FALLBACK_KEY,
        new Response(OFFLINE_HTML, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }),
      ),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([OFFLINE_CACHE, MODEL_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => !validCaches.has(key)).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(OFFLINE_FALLBACK_KEY);
        return cached || new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }),
    );
    return;
  }

  const url = new URL(request.url);
  if (isImmutableModelAsset(url)) {
    event.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      }),
    );
  }
});
