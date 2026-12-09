import { expect, test } from '@playwright/test';

test('manual Firestore coalesces 100 clicks and recovers after a simulated quota error', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ syncFirestoreNow }, projectionApi, domain] = await Promise.all([
      import('/js/sync/simple/manual-firestore.js'),
      import('/js/sync/simple/projection.js'),
      import('/js/sync/simple/domain-commands.js'),
    ]);
    const scope = { uid: 'quota-user', generation: 'quota-generation' };
    const kinds = ['editais', 'disciplinas', 'eventos', 'habitos',
      'retaFinalBlocos', 'meta', 'tombstones'];
    const state = { schemaVersion: 12, editais: [], eventos: [], habitos: {}, config: {} };
    const records = domain.normalizeStateRecords(state);
    let projection = projectionApi.createProjection({ scope, expectedKinds: kinds });
    for (const kind of kinds) {
      projection = projectionApi.applyDelta(projection, {
        uid: scope.uid, generation: scope.generation, kind,
        changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
        metadata: { fromCache: false, hasPendingWrites: false },
      }).projection;
    }
    let release;
    let calls = 0;
    const repository = {
      scope,
      getWriteRevision: () => 1,
      confirmPending: () => {
        calls += 1;
        return new Promise(resolve => { release = resolve; });
      },
    };
    const session = { mode: 'simple', localDurable: true, scope };
    const attempts = Array.from({ length: 100 }, () => syncFirestoreNow({
      session, repository, projection, timeoutMs: 1000,
    }));
    const first = await Promise.race([
      Promise.all(attempts).then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('pending'), 30)),
    ]);
    const callsWhileHeld = calls;
    release?.({ status: 'rejected', error: { code: 'resource-exhausted' } });
    const rejected = await Promise.all(attempts);
    calls = 0;
    repository.confirmPending = () => {
      calls += 1;
      return Promise.resolve({ status: 'confirmed' });
    };
    const recovered = await syncFirestoreNow({ session, repository, projection, timeoutMs: 1000 });
    return {
      first,
      callsWhileHeld,
      rejectedStates: rejected.map(item => item.state),
      recovered,
      recoveryCalls: calls,
    };
  });
  expect(result.first).toBe('pending');
  expect(result.callsWhileHeld).toBe(1);
  expect(result.rejectedStates.every(state => state === 'pending' || state === 'attention')).toBe(true);
  expect(result.recovered.state).toBe('confirmed');
  expect(result.recoveryCalls).toBe(1);
});
