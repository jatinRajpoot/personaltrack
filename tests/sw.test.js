'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createSwHarness(fetchImpl) {
  const listeners = new Map();
  const cacheStores = new Map();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;
  const openedWindows = [];
  const postedMessages = [];
  const activeClients = [];

  const getStore = (name) => {
    if (!cacheStores.has(name)) cacheStores.set(name, new Map());
    const map = cacheStores.get(name);
    return {
      async add(req) {
        const key = typeof req === 'string' ? req : req.url;
        const res = await fetchImpl(req);
        map.set(key, res);
      },
      async addAll(list) {
        for (const item of list) await this.add(item);
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        map.set(key, res);
      },
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        if (map.has(key)) return map.get(key);
        try {
          const u = new URL(key, 'https://app.example');
          if (map.has(u.pathname + u.search)) return map.get(u.pathname + u.search);
          if (map.has(u.pathname)) return map.get(u.pathname);
        } catch {
          // ignore
        }
        return undefined;
      },
    };
  };

  const caches = {
    async open(name) {
      return getStore(name);
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name) {
      return cacheStores.delete(name);
    },
    async match(req) {
      for (const name of cacheStores.keys()) {
        const hit = await getStore(name).match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  class MockRequest {
    constructor(input, init = {}) {
      this.url = typeof input === 'string' ? input : input.url;
      this.method = init.method || 'GET';
      this.mode = init.mode || 'cors';
      this.cache = init.cache || 'default';
    }
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
    }
    clone() {
      return new MockResponse(this.body, { status: this.status });
    }
  }

  const self = {
    location: { origin: 'https://app.example' },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    skipWaiting() {
      skipWaitingCalled = true;
      return Promise.resolve();
    },
    clients: {
      claim() {
        clientsClaimCalled = true;
        return Promise.resolve();
      },
      async matchAll() {
        return activeClients;
      },
      async openWindow(url) {
        openedWindows.push(url);
      },
    },
  };

  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const ctx = vm.createContext({
    self,
    caches,
    fetch: fetchImpl,
    URL,
    Request: MockRequest,
    Response: MockResponse,
    Promise,
    Set,
  });
  vm.runInContext(swSrc, ctx, { filename: 'public/sw.js' });

  return {
    listeners,
    cacheStores,
    MockRequest,
    MockResponse,
    activeClients,
    openedWindows,
    postedMessages,
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get clientsClaimCalled() {
      return clientsClaimCalled;
    },
  };
}

describe('PWA Service Worker (public/sw.js)', () => {
  it('pre-caches APP_SHELL with cache:reload on install and purges obsolete caches on activate', async () => {
    const seenRequests = [];
    const h = createSwHarness(async (req) => {
      seenRequests.push(req);
      return new h.MockResponse('ok', { status: 200 });
    });

    // Seed an obsolete cache
    h.cacheStores.set('personaltrack-shell-v1', new Map([['/', new h.MockResponse('old')]]));

    const installPromises = [];
    h.listeners.get('install')({ waitUntil: (p) => installPromises.push(p) });
    await Promise.all(installPromises);

    assert.equal(h.skipWaitingCalled, true);
    assert.ok(seenRequests.length >= 10);
    assert.ok(seenRequests.every((r) => r.cache === 'reload'), 'Install must bypass stale browser HTTP cache');

    const activatePromises = [];
    h.listeners.get('activate')({ waitUntil: (p) => activatePromises.push(p) });
    await Promise.all(activatePromises);

    assert.equal(h.clientsClaimCalled, true);
    assert.equal(h.cacheStores.has('personaltrack-shell-v1'), false, 'Old cache deleted on activate');
    assert.equal(h.cacheStores.has('personaltrack-shell-v3'), true, 'Active v3 cache retained');
  });

  it('never intercepts /api/* or /sw.js, and falls back to cache on offline or 5xx', async () => {
    let mode = 'online';
    const h = createSwHarness(async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      if (mode === 'offline') throw new Error('Network offline');
      if (mode === '503') return new h.MockResponse('Service Unavailable', { status: 503 });
      return new h.MockResponse(`live:${url}`, { status: 200 });
    });

    // Populate shell cache via install
    const initWait = [];
    h.listeners.get('install')({ waitUntil: (p) => initWait.push(p) });
    await Promise.all(initWait);

    // /api/state & /sw.js must pass straight through (no respondWith called)
    for (const bypassUrl of ['https://app.example/api/state', 'https://app.example/sw.js']) {
      let responded = false;
      h.listeners.get('fetch')({
        request: new h.MockRequest(bypassUrl),
        respondWith: () => { responded = true; },
        waitUntil: () => {},
      });
      assert.equal(responded, false, `${bypassUrl} must bypass SW cache`);
    }

    // Navigation fallback on 503 outage (e.g. start_url "/?source=pwa")
    mode = '503';
    let navResp;
    const waits = [];
    h.listeners.get('fetch')({
      request: new h.MockRequest('https://app.example/?source=pwa', { mode: 'navigate' }),
      respondWith: (p) => { navResp = p; },
      waitUntil: (p) => waits.push(p),
    });
    const resolvedNav = await navResp;
    await Promise.all(waits);
    assert.equal(resolvedNav.status, 200, 'Navigation falls back to cached shell on 503');
    assert.equal(resolvedNav.body, 'live:/index.html');

    // Static asset fallback on offline with query string
    mode = 'offline';
    let cssResp;
    h.listeners.get('fetch')({
      request: new h.MockRequest('https://app.example/styles.css?v=99'),
      respondWith: (p) => { cssResp = p; },
      waitUntil: () => {},
    });
    const resolvedCss = await cssResp;
    assert.equal(resolvedCss.status, 200, 'Static asset falls back to pathname match when offline');
    assert.equal(resolvedCss.body, 'live:/styles.css');
  });

  it('focuses existing window and posts NAVIGATE_HASH on notificationclick without gating on client.navigate', async () => {
    const h = createSwHarness(async () => new h.MockResponse('ok'));
    let closed = false;
    let focused = false;
    const msgs = [];
    h.activeClients.push({
      focus: async () => { focused = true; },
      postMessage: (m) => msgs.push(m),
    });

    const waits = [];
    h.listeners.get('notificationclick')({
      notification: { close: () => { closed = true; }, data: { url: '/#work' } },
      waitUntil: (p) => waits.push(p),
    });
    await Promise.all(waits);

    assert.equal(closed, true);
    assert.equal(focused, true);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].type, 'NAVIGATE_HASH');
    assert.equal(msgs[0].url, '/#work');

    // When no existing window exists, openWindow is called with targetUrl
    h.activeClients.length = 0;
    const waits2 = [];
    h.listeners.get('notificationclick')({
      notification: { close: () => {}, data: { url: '/#wishlist' } },
      waitUntil: (p) => waits2.push(p),
    });
    await Promise.all(waits2);
    assert.deepEqual(h.openedWindows, ['/#wishlist']);

    // Cross-origin URL in notification data falls back to '/#habits'
    const waits3 = [];
    h.listeners.get('notificationclick')({
      notification: { close: () => {}, data: { url: 'https://evil.example/phish' } },
      waitUntil: (p) => waits3.push(p),
    });
    await Promise.all(waits3);
    assert.equal(h.openedWindows[1], '/#habits');
  });

  it('calls event.waitUntil synchronously only, skips caching 206 responses, and bypasses POST and /api', async () => {
    const cachedWrites = [];
    const fetchMock = async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      if (url.endsWith('/partial')) return new h.MockResponse('part', { status: 206 });
      return new h.MockResponse(`ok:${url}`, { status: 200 });
    };
    const h = createSwHarness(fetchMock);

    // Install synchronously tracks waitUntil
    const initWaits = [];
    h.listeners.get('install')({ waitUntil: (p) => initWaits.push(p) });
    await Promise.all(initWaits);

    // Override put on active cache to record writes
    const activeMap = h.cacheStores.get('personaltrack-shell-v3');
    const origSet = activeMap.set.bind(activeMap);
    activeMap.set = (k, v) => {
      cachedWrites.push([k, v.status]);
      return origSet(k, v);
    };

    // Simulate strict browser waitUntil that throws InvalidStateError if called after sync dispatch ends
    const dispatchStrictFetch = async (request) => {
      let inSyncDispatch = true;
      let resp;
      const waits = [];
      h.listeners.get('fetch')({
        request,
        respondWith: (p) => { resp = p; },
        waitUntil: (p) => {
          if (!inSyncDispatch) {
            throw new Error('InvalidStateError: waitUntil called asynchronously');
          }
          waits.push(p);
        },
      });
      inSyncDispatch = false;
      const resolved = resp ? await resp : undefined;
      await Promise.all(waits);
      return resolved;
    };

    // POST and /api (without trailing slash) bypass SW
    assert.equal(await dispatchStrictFetch(new h.MockRequest('https://app.example/api/state', { method: 'POST' })), undefined);
    assert.equal(await dispatchStrictFetch(new h.MockRequest('https://app.example/api', { method: 'GET' })), undefined);

    // 200 navigation and 200 static asset succeed without async waitUntil errors
    const navRes = await dispatchStrictFetch(new h.MockRequest('https://app.example/', { mode: 'navigate' }));
    assert.equal(navRes.status, 200);
    const assetRes = await dispatchStrictFetch(new h.MockRequest('https://app.example/app.js'));
    assert.equal(assetRes.status, 200);

    // 206 Partial Content must NOT be written into CacheStorage
    const partialRes = await dispatchStrictFetch(new h.MockRequest('https://app.example/partial'));
    assert.equal(partialRes.status, 206);
    assert.equal(cachedWrites.some(([k]) => String(k).includes('/partial')), false, '206 response must not be cached');
  });
});
