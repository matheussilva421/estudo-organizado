import { expect, test } from '@playwright/test';

test('simple session ignores stale UID callbacks and disposes browser listeners', async ({ page }) => {
  await page.addInitScript(() => {
    window.__ESTUDO_SIMPLE_SYNC_HARNESS__ = 'estudo-simple-sync-harness-v1';
  });
  await page.goto('/index.html');
  const result = await page.evaluate(async () => {
    const { openSimpleSession } = await import('/js/sync/simple/session.js?v=8.37');
    const authCallbacks = new Set();
    const listeners = [];
    const applied = [];
    let authUnsubscribed = false;
    const services = {
      db: { browserHarness: true },
      auth: {},
      persistenceAvailable: false,
      observeAuth(callback) {
        authCallbacks.add(callback);
        return () => {
          authUnsubscribed = true;
          authCallbacks.delete(callback);
        };
      },
    };
    const scope = {
      subscribe({ uid, onSnapshot }) {
        listeners.push({ uid, onSnapshot });
        return () => {};
      },
      onSnapshot(value) { applied.push(value); },
    };
    const session = openSimpleSession({
      services,
      scope,
      mode: 'simple',
      gate: { testHarness: true },
    });
    for (const callback of authCallbacks) callback({ uid: 'A' });
    for (const callback of authCallbacks) callback({ uid: 'B' });
    listeners[0].onSnapshot({ docs: [{ id: 'private-a' }], metadata: { fromCache: false } });
    listeners[1].onSnapshot({ docs: [{ id: 'private-b' }], metadata: { fromCache: false } });
    const beforeDispose = applied.map(item => ({ uid: item.uid, records: item.records }));
    session.dispose();
    return {
      beforeDispose,
      authUnsubscribed,
      authListenerCount: authCallbacks.size,
      scopeUidAfterDispose: scope.uid,
    };
  });

  expect(result.beforeDispose).toEqual([{ uid: 'B', records: [{ id: 'private-b' }] }]);
  expect(result.authUnsubscribed).toBe(true);
  expect(result.authListenerCount).toBe(0);
  expect(result.scopeUidAfterDispose).toBeNull();
});
