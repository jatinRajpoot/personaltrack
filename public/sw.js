'use strict';

const CACHE_NAME = 'personaltrack-shell-v3';
const FONT_CACHE = 'personaltrack-fonts-v1';

const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/store.js',
  '/app.js',
  '/manifest.webmanifest',
  '/assets/icon.svg',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/icon-maskable-512.png',
  '/assets/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map((asset) =>
            cache.add(new Request(asset, { cache: 'reload' }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, FONT_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function createBgTask(event) {
  let done;
  const promise = new Promise((resolve) => { done = resolve; });
  event.waitUntil(promise);
  return (work) => Promise.resolve(work).catch(() => {}).finally(() => done());
}

function isCacheableResponse(res) {
  return Boolean(res && res.status === 200);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification && event.notification.data && event.notification.data.url) || '/#habits';
  let targetUrl = '/#habits';
  try {
    const resolved = new URL(rawUrl, self.location.origin);
    if (resolved.origin === self.location.origin) {
      targetUrl = `${resolved.pathname}${resolved.search}${resolved.hash}` || '/#habits';
    }
  } catch {
    targetUrl = '/#habits';
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return Promise.resolve(client.focus()).then(() => {
            if (targetUrl) {
              client.postMessage({ type: 'NAVIGATE_HASH', url: targetUrl });
            }
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

  const url = new URL(req.url);

  // Never cache API requests or the service worker script itself
  if (
    url.origin === self.location.origin &&
    (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/sw.js')
  ) {
    return;
  }

  // Google Fonts: cache-first with background refresh
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then(async (res) => {
            if (isCacheableResponse(res)) {
              await cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return (await networkPromise) || new Response('', { status: 504 });
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, fall back to cached app shell on offline or 5xx
  if (req.mode === 'navigate') {
    const trackBg = createBgTask(event);
    event.respondWith(
      fetch(req)
        .then(async (res) => {
          if (isCacheableResponse(res)) {
            const copy = res.clone();
            trackBg(caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy)));
            return res;
          }
          trackBg(Promise.resolve());
          if (res && res.status >= 500) {
            const cache = await caches.open(CACHE_NAME);
            const fallback = (await cache.match('/index.html')) || (await cache.match('/'));
            if (fallback) return fallback;
          }
          return res;
        })
        .catch(async () => {
          trackBg(Promise.resolve());
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
          );
        })
    );
    return;
  }

  // Same-origin static assets: network-first with cache fallback so Cloud Run deploys show up immediately
  const trackBg = createBgTask(event);
  event.respondWith(
    fetch(req)
      .then(async (res) => {
        if (isCacheableResponse(res)) {
          const copy = res.clone();
          trackBg(caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)));
          return res;
        }
        trackBg(Promise.resolve());
        if (res && res.status >= 500) {
          const cache = await caches.open(CACHE_NAME);
          const fallback = (await cache.match(req)) || (await cache.match(url.pathname));
          if (fallback) return fallback;
        }
        return res;
      })
      .catch(async () => {
        trackBg(Promise.resolve());
        const cache = await caches.open(CACHE_NAME);
        const cached = (await cache.match(req)) || (await cache.match(url.pathname));
        return cached || new Response('', { status: 504 });
      })
  );
});
