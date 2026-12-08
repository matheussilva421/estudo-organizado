// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncFirestoreNow } from '../../src/js/sync/simple/manual-firestore.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let scopeNumber = 0;
function setup({ wait = () => Promise.resolve(), projection = {}, uid, generation,
  online = true, clock = globalThis } = {}) {
  vi.stubGlobal('navigator', { onLine: true });
  scopeNumber += 1;
  uid ||= `user-${scopeNumber}`;
  generation ||= `gen-${scopeNumber}`;
  const scope = { uid, generation, epoch: 1, online };
  const session = { mode: 'simple', scope };
  let writeRevision = 0;
  const repository = {
    scope: { uid, generation },
    confirmPending: vi.fn(wait),
    getWriteRevision: () => writeRevision,
    submit: vi.fn(),
    subscribe: vi.fn(),
  };
  return { session, scope, repository, beginWrite() { writeRevision += 1; }, projection: {
    scope: { uid, generation },
    expectedKinds: ['eventos'],
    serverSeen: { eventos: true },
    pendingByKind: { eventos: false },
    errorsByKind: { eventos: false },
    ...projection,
  }, clock };
}

describe('manual Firestore confirmation for simple runtime', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('double_click_one_wait', async () => {
    const barrier = deferred();
    const context = setup({ wait: () => barrier.promise });
    const first = syncFirestoreNow(context);
    const second = syncFirestoreNow(context);
    expect(second).toBe(first);
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
    barrier.resolve();
    await expect(first).resolves.toMatchObject({ state: 'confirmed' });
  });

  it('offline_keeps_pending', async () => {
    const context = setup({ online: false });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'pending' });
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
  });

  it('timeout_is_pending_not_cancel', async () => {
    const barrier = deferred();
    const clock = {
      setTimeout: callback => { clock.expire = callback; return 1; },
      clearTimeout: vi.fn(),
      expire: null,
    };
    const context = setup({ wait: () => barrier.promise, clock });
    const result = syncFirestoreNow({ ...context, timeoutMs: 20 });
    clock.expire();
    await expect(result).resolves.toMatchObject({ state: 'pending' });
    expect(syncFirestoreNow(context)).toBe(result);
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
    expect(clock.clearTimeout).toHaveBeenCalled();
    barrier.resolve();
  });

  it('new_write_after_wait_started_not_confirmed', async () => {
    const barrier = deferred();
    const context = setup({ wait: () => barrier.promise });
    const result = syncFirestoreNow(context);
    context.beginWrite();
    barrier.resolve();
    await expect(result).resolves.toMatchObject({ state: 'pending' });
  });

  it('permission_rejection_not_synced', async () => {
    const context = setup({ wait: () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })) });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'attention' });
  });

  it('uid_change_does_not_leak_ack', async () => {
    const barrier = deferred();
    const context = setup({ wait: () => barrier.promise });
    const result = syncFirestoreNow(context);
    context.scope.uid = 'user-b';
    context.scope.epoch += 1;
    barrier.resolve();
    await expect(result).resolves.toMatchObject({ state: 'pending' });
  });

  it('new_session_epoch_starts_a_distinct_attempt', async () => {
    const firstBarrier = deferred();
    const secondBarrier = deferred();
    const context = setup({ wait: vi.fn()
      .mockImplementationOnce(() => firstBarrier.promise)
      .mockImplementationOnce(() => secondBarrier.promise) });
    const first = syncFirestoreNow(context);
    context.scope.epoch += 1;
    const second = syncFirestoreNow(context);

    expect(second).not.toBe(first);
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(2);
    firstBarrier.resolve();
    secondBarrier.resolve();
    await expect(first).resolves.toMatchObject({ state: 'pending' });
    await expect(second).resolves.toMatchObject({ state: 'confirmed' });
  });

  it('quota_does_not_create_retry_storm', async () => {
    const context = setup({ wait: () => Promise.reject(Object.assign(new Error('quota'), { code: 'resource-exhausted' })) });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'attention' });
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
  });

  it('no_full_resend_or_listener_restart', async () => {
    const context = setup();
    await syncFirestoreNow(context);
    expect(context.repository.submit).not.toHaveBeenCalled();
    expect(context.repository.subscribe).not.toHaveBeenCalled();
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
  });
});
