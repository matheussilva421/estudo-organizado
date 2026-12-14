import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let handlers;
let addEventListenerSpy;
let shellCache;

function fakeEvent(path, { method = 'GET', destination = '', mode = 'no-cors' } = {}) {
  const url = new URL(path, globalThis.self.location.origin).toString();
  return {
    request: {
      url,
      method,
      destination,
      mode,
      // sw.js may re-wrap the request via `new Request(evt.request, init)`;
      // undici coerces a non-Request input with String(), so expose the URL.
      toString: () => url,
    },
    respondWith: vi.fn(),
    waitUntil: vi.fn(),
  };
}

async function loadServiceWorker() {
  handlers = {};
  addEventListenerSpy = vi
    .spyOn(globalThis.self, 'addEventListener')
    .mockImplementation((type, handler) => {
      handlers[type] = handler;
    });

  globalThis.self.skipWaiting = vi.fn();
  globalThis.self.clients = { claim: vi.fn(() => Promise.resolve()) };
  shellCache = {
    addAll: vi.fn(() => Promise.resolve()),
    match: vi.fn(() => Promise.resolve(undefined)),
    keys: vi.fn(() => Promise.resolve([])),
    put: vi.fn(() => Promise.resolve()),
  };
  globalThis.caches = {
    open: vi.fn(() => Promise.resolve(shellCache)),
    keys: vi.fn(() => Promise.resolve([])),
    delete: vi.fn(() => Promise.resolve()),
    match: vi.fn(() => Promise.resolve(undefined)),
  };
  globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true, clone: () => ({}) }));

  await import('../../src/sw.js?v=routing-test');
  return handlers.fetch;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  addEventListenerSpy?.mockRestore();
  vi.resetModules();
});

describe('service worker fetch routing', () => {
  it('precaches the Reta Final plan module imported during startup', async () => {
    await loadServiceWorker();
    const install = { waitUntil: vi.fn() };
    handlers.install(install);
    await install.waitUntil.mock.calls[0][0];
    const urls = shellCache.addAll.mock.calls[0][0].map(request => new URL(request.url).pathname);
    expect(urls).toContain('/js/sync/simple/reta-final-plan-command.js');
  });

  it('does not intercept the Firebase auth handler navigation', async () => {
    const onFetch = await loadServiceWorker();
    const evt = fakeEvent('/__/auth/handler?apiKey=abc', {
      destination: 'document',
      mode: 'navigate',
    });

    onFetch(evt);

    expect(evt.respondWith).not.toHaveBeenCalled();
  });

  it('does not intercept the Firebase auth iframe', async () => {
    const onFetch = await loadServiceWorker();
    const evt = fakeEvent('/__/auth/iframe?apiKey=abc', { destination: 'iframe' });

    onFetch(evt);

    expect(evt.respondWith).not.toHaveBeenCalled();
  });

  it('does not intercept Firebase reserved init endpoints', async () => {
    const onFetch = await loadServiceWorker();
    const evt = fakeEvent('/__/firebase/init.json');

    onFetch(evt);

    expect(evt.respondWith).not.toHaveBeenCalled();
  });

  it('still handles regular app navigations', async () => {
    const onFetch = await loadServiceWorker();
    const evt = fakeEvent('/index.html', { destination: 'document', mode: 'navigate' });

    onFetch(evt);

    expect(evt.respondWith).toHaveBeenCalledTimes(1);
  });

  it('still handles regular script requests', async () => {
    const onFetch = await loadServiceWorker();
    const evt = fakeEvent('/js/app.js', { destination: 'script' });

    onFetch(evt);

    expect(evt.respondWith).toHaveBeenCalledTimes(1);
  });

  it('serves precached scripts when only the PWA cache version differs from the import version', async () => {
    const onFetch = await loadServiceWorker();
    const precachedScript = { body: 'cached edital importer' };
    shellCache.match.mockImplementation((request, options) =>
      Promise.resolve(options?.ignoreSearch ? precachedScript : undefined)
    );
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    const evt = fakeEvent('/js/views/edital-import.js?v=8.37', { destination: 'script' });

    onFetch(evt);

    await expect(evt.respondWith.mock.calls[0][0]).resolves.toBe(precachedScript);
    expect(shellCache.match).toHaveBeenCalledTimes(2);
    expect(shellCache.match.mock.calls[0][0].url).toBe(evt.request.url);
    expect(shellCache.match.mock.calls[1][0].url).toBe(evt.request.url);
    expect(shellCache.match.mock.calls[1][1]).toEqual({ ignoreSearch: true });
  });

  it('finds a versioned precache entry for an unversioned immutable asset', async () => {
    const onFetch = await loadServiceWorker();
    const cached = { body: 'cached app' };
    const cacheKey = { url: new URL('/js/app.js?v=10.68', globalThis.self.location.origin).toString() };
    shellCache.match.mockImplementation(request =>
      Promise.resolve(request === cacheKey ? cached : undefined)
    );
    shellCache.keys.mockResolvedValue([cacheKey]);
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    const evt = fakeEvent('/js/app.js', { destination: 'script' });

    onFetch(evt);

    await expect(evt.respondWith.mock.calls[0][0]).resolves.toBe(cached);
    expect(shellCache.keys).toHaveBeenCalled();
  });

  it('serves the direct root shell instead of a redirected index when offline', async () => {
    const onFetch = await loadServiceWorker();
    const root = { redirected: false, body: 'offline app shell' };
    shellCache.match.mockImplementation(async key => key === './' ? root : { redirected: true });
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    const evt = fakeEvent('/?offline=1', { destination: 'document', mode: 'navigate' });

    onFetch(evt);

    await expect(evt.respondWith.mock.calls[0][0]).resolves.toBe(root);
  });

  it('serves the Reta Final schema from the new offline shell after a cache update', async () => {
    const onFetch = await loadServiceWorker();
    const cachedSchema = { body: 'export function migrateRetaFinalV2() {}' };
    shellCache.match.mockImplementation((_request, options) =>
      Promise.resolve(options?.ignoreSearch ? cachedSchema : undefined)
    );
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    const evt = fakeEvent('/js/logic/reta-final-schema.js?v=9.36', { destination: 'script' });

    onFetch(evt);

    await expect(evt.respondWith.mock.calls[0][0]).resolves.toBe(cachedSchema);
    expect(shellCache.match.mock.calls[1]).toEqual([
      expect.objectContaining({ url: evt.request.url }),
      { ignoreSearch: true },
    ]);
  });
});
