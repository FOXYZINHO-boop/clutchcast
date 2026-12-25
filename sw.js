const scope = new URL(self.registration.scope);
const CACHE_PREFIX = 'clutchcast-static:' + scope.pathname + ':';
const CACHE_NAME = CACHE_PREFIX + '3';
const INDEX_URL = new URL('index.html', scope).href;
const PRECACHE_ASSETS = [
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => (k.startsWith(CACHE_PREFIX) || k === 'clutchcast-static-v2') && k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

function canCache(response) {
  return response?.ok && response.type === 'basic' && !response.redirected &&
    !/\bno-store\b/i.test(response.headers.get('Cache-Control') ?? '');
}

function canCachePage(response) {
  return canCache(response) && /^text\/html\b/i.test(response.headers.get('Content-Type') ?? '');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Strictly bypass all API routes and the service worker script itself — never intercept or cache
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  let assetPath;
  try {
    assetPath = decodeURIComponent(url.pathname.slice(scope.pathname.length));
  } catch {
    return;
  }
  if (assetPath === 'api' || assetPath.startsWith('api/') || assetPath === 'sw.js') return;

  const isHtmlNavigation =
    request.mode === 'navigate' ||
    assetPath === '' ||
    assetPath === 'index.html';

  // Strict network-first for navigation / index.html so rebuilt bundles load immediately
  if (isHtmlNavigation) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (canCachePage(response)) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(INDEX_URL, copy)).catch(() => {}));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(INDEX_URL, { cacheName: CACHE_NAME });
          return canCachePage(cached) ? cached : Response.error();
        }),
    );
    return;
  }

  // Immutable hashed Vite assets & icons: cache-first with network fallback
  const isStaticAsset =
    assetPath.startsWith('assets/') ||
    assetPath.startsWith('icons/') ||
    url.pathname.endsWith('.webmanifest');

  if (!isStaticAsset) return;

  event.respondWith(
    caches.match(request, { cacheName: CACHE_NAME }).then((stored) => {
      const cached = canCache(stored) ? stored : undefined;
      if (cached && assetPath.startsWith('assets/')) {
        return cached;
      }
      return fetch(request)
        .then((response) => {
          if (canCache(response)) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {}));
          }
          return response;
        })
        .catch(() => cached || Response.error());
    }),
  );
});
