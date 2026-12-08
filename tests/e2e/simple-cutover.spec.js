import { expect, test } from '@playwright/test';

test('cutover authority blocks stale clients without discarding local pending intent', async ({ page }) => {
  await page.route('**/simple-cutover.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Cutover harness</title></head><body></body></html>',
  }));
  await page.goto('/simple-cutover.html');

  const result = await page.evaluate(async () => {
    const { classifyAuthority } = await import('/js/sync/simple/session.js?v=8.37');
    const { createSimpleRepository } = await import('/js/sync/simple/repository.js?v=8.37');
    const recovery = await import('/js/sync/simple/recovery.js');
    const scope = { uid: 'synthetic-owner', generation: 'generation-2' };
    const control = { schemaVersion: 1, generationId: 'generation-2', state: 'maintenance' };
    const maintenance = classifyAuthority(control, 1, scope);
    const simple = classifyAuthority({ ...control, state: 'simple' }, 1, scope);
    const staleGeneration = classifyAuthority({ ...control, state: 'simple' }, 1, {
      ...scope,
      generation: 'generation-1',
    });
    const repository = createSimpleRepository({
      db: {},
      scope,
      recovery,
      firestore: {
        doc: (_db, ...path) => ({ path: path.join('/') }),
        collection: (_db, ...path) => ({ path: path.join('/') }),
        setDoc: async () => { throw Object.assign(new Error('stale offline write rejected'), {
          code: 'permission-denied',
        }); },
        updateDoc: async () => {},
        deleteDoc: async () => {},
        onSnapshot: () => () => {},
        waitForPendingWrites: async () => {},
        writeBatch: () => ({ set() {}, update() {}, delete() {}, async commit() {} }),
      },
    });
    const write = await repository.submit({
      intentId: 'offline-intent', action: 'create', kind: 'eventos', docId: 'event-1',
      data: { id: 'event-1', title: 'Recover after cutover' },
    });
    return {
      maintenance,
      simple,
      staleGeneration,
      write,
    };
  });

  expect(result.maintenance).toBe('maintenance');
  expect(result.simple).toBe('simple');
  expect(result.staleGeneration).toBe('blocked');
  expect(result.write).toMatchObject({ status: 'rejected', intentId: 'offline-intent' });

  await page.reload();
  const drafts = await page.evaluate(async () => {
    const recovery = await import('/js/sync/simple/recovery.js');
    return recovery.listRecoveryDrafts({ uid: 'synthetic-owner' });
  });
  expect(drafts).toMatchObject([{ intentId: 'offline-intent', command: { docId: 'event-1' } }]);
});
