import { expect, test } from '@playwright/test';

async function openSyntheticPage(page) {
  await page.route('**/t03-harness.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>T03 synthetic harness</title></head><body></body></html>',
  }));
  await page.goto('/t03-harness.html');
}

test('rejected intent survives reload and stays isolated by UID without replay', async ({ page }) => {
  await openSyntheticPage(page);
  const result = await page.evaluate(async () => {
    const { createSimpleRepository } = await import('/js/sync/simple/repository.js?v=8.37');
    const recovery = await import('/js/sync/simple/recovery.js');
    const repository = createSimpleRepository({
      db: {},
      scope: { uid: 'e2e-user-a', generation: 'e2e-generation', epoch: 1 },
      recovery,
      firestore: {
        doc: (_db, ...path) => ({ path: path.join('/') }),
        collection: (_db, ...path) => ({ path: path.join('/') }),
        setDoc: async () => { throw Object.assign(new Error('synthetic rejection'), { code: 'permission-denied' }); },
        updateDoc: async () => {}, deleteDoc: async () => {}, onSnapshot: () => () => {},
        waitForPendingWrites: async () => {}, writeBatch: () => ({ set() {}, update() {}, delete() {}, async commit() {} }),
      },
    });
    return repository.submit({ intentId: 'stable-rejected-intent', action: 'create',
      kind: 'eventos', docId: 'e2e-event', data: { id: 'e2e-event', title: 'Recoverable' } });
  });
  expect(result).toMatchObject({ status: 'rejected', intentId: 'stable-rejected-intent' });

  await page.reload();
  const drafts = await page.evaluate(async () => {
    const recovery = await import('/js/sync/simple/recovery.js');
    return {
      owner: await recovery.listRecoveryDrafts({ uid: 'e2e-user-a' }),
      other: await recovery.listRecoveryDrafts({ uid: 'e2e-user-b' }),
    };
  });
  expect(drafts.owner).toMatchObject([{ intentId: 'stable-rejected-intent', command: { docId: 'e2e-event' } }]);
  expect(drafts.other).toEqual([]);
});

test('recovery drafts remain scoped to their generation', async ({ page }) => {
  await openSyntheticPage(page);
  const result = await page.evaluate(async () => {
    const recovery = await import('/js/sync/simple/recovery.js');
    await recovery.saveRecoveryDraft({
      uid: 'generation-user', generation: 'generation-a', intentId: 'draft-a',
      action: 'create', kind: 'eventos', docId: 'event-a', data: { id: 'event-a' },
    });
    await recovery.saveRecoveryDraft({
      uid: 'generation-user', generation: 'generation-b', intentId: 'draft-b',
      action: 'create', kind: 'eventos', docId: 'event-b', data: { id: 'event-b' },
    });
    return {
      a: await recovery.listRecoveryDrafts({ uid: 'generation-user', generation: 'generation-a' }),
      b: await recovery.listRecoveryDrafts({ uid: 'generation-user', generation: 'generation-b' }),
    };
  });
  expect(result.a).toMatchObject([{ intentId: 'draft-a' }]);
  expect(result.a.every(draft => draft.generation === 'generation-a')).toBe(true);
  expect(result.b).toMatchObject([{ intentId: 'draft-b' }]);
  expect(result.b.every(draft => draft.generation === 'generation-b')).toBe(true);
});

test('simulated IndexedDB quota blocks the Firestore write', async ({ page }) => {
  await openSyntheticPage(page);
  const result = await page.evaluate(async () => {
    const { createSimpleRepository } = await import('/js/sync/simple/repository.js?v=8.37');
    let writes = 0;
    const repository = createSimpleRepository({
      db: {}, scope: { uid: 'e2e-user-quota', generation: 'e2e-generation', epoch: 1 },
      recovery: {
        async saveRecoveryDraft() { throw Object.assign(new Error('synthetic quota exceeded'), { name: 'QuotaExceededError' }); },
        async reconcileRecoveryDraft() {}, async listRecoveryDrafts() { return []; },
      },
      firestore: {
        doc: (_db, ...path) => ({ path: path.join('/') }),
        collection: (_db, ...path) => ({ path: path.join('/') }),
        async setDoc() { writes += 1; }, async updateDoc() { writes += 1; }, async deleteDoc() { writes += 1; },
        onSnapshot: () => () => {}, waitForPendingWrites: async () => {},
        writeBatch: () => ({ set() { writes += 1; }, update() { writes += 1; }, delete() { writes += 1; }, async commit() {} }),
      },
    });
    const result = await repository.submit({ intentId: 'quota-intent', action: 'create', kind: 'eventos', docId: 'quota-event', data: { id: 'quota-event' } });
    return { result, writes };
  });
  expect(result.result).toMatchObject({ status: 'rejected', localRecoveryFailed: true });
  expect(result.writes).toBe(0);
});
