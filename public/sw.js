/* Liquidity Radar · Inferno V2 — Safe Network-First Service Worker */
const CACHE_NAME = 'inferno-v2-shell-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // STRICT BYPASS 1: Non-GET requests (POST /api/tutor, etc.)
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // STRICT BYPASS 2: Any cross-origin request (Binance, FRED, DefiLlama, RSS, TradingView, fonts)
  if (url.origin !== self.location.origin) {
    return;
  }

  // STRICT BYPASS 3: Any same-origin API endpoint
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first with minimal cache fallback for same-origin static assets & navigation
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.ok &&
          networkResponse.type === 'basic'
        ) {
          const clone = networkResponse.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, clone))
            .catch(() => {});
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const rootFallback = await caches.match('/');
          if (rootFallback) return rootFallback;
        }
        return new Response('Offline — unable to reach origin.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});
