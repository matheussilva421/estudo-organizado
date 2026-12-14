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
    reapplyRecoveryDrafts: vi.fn(async () => []),
    listRecoveryDrafts: vi.fn(async () => []),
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
    await vi.waitFor(() => expect(context.repository.confirmPending).toHaveBeenCalledTimes(1));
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

  it('drain_timeout_shows_pending', async () => {
    const timeout = Object.assign(new Error('submission drain expired'), {
      code: 'SIMPLE_CONFIRM_TIMEOUT',
    });
    const context = setup({ wait: () => Promise.reject(timeout) });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'pending' });
  });

  it('active_submit_rejected_shows_attention', async () => {
    const context = setup({ wait: () => Promise.resolve({
      state: 'rejected',
      error: Object.assign(new Error('permission denied'), { code: 'permission-denied' }),
    }) });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'attention' });
  });

  it.each(['pending', 'unknown'])(
    'active_submit_%s_shows_pending', async status => {
      const context = setup({ wait: () => Promise.resolve({ status }) });
      await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'pending' });
    },
  );

  it('active_submits_confirmed_then_manual_barrier_confirms', async () => {
    const context = setup({ wait: () => Promise.resolve({ status: 'confirmed' }) });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'confirmed' });
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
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
    await vi.waitFor(() => expect(context.repository.confirmPending).toHaveBeenCalledTimes(1));
    context.scope.epoch += 1;
    const second = syncFirestoreNow(context);

    expect(second).not.toBe(first);
    await vi.waitFor(() => expect(context.repository.confirmPending).toHaveBeenCalledTimes(2));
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

  it('manual_confirm_does_not_reapply_legacy_recovery_drafts', async () => {
    const context = setup();
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'confirmed' });
    expect(context.repository.reapplyRecoveryDrafts).not.toHaveBeenCalled();
    expect(context.repository.confirmPending).toHaveBeenCalledTimes(1);
  });

  it('uses the conditional recovery capability before confirming pending writes', async () => {
    const context = setup();
    context.repository.reapplyConditionalOfflineDrafts = vi.fn(async () => {
      context.beginWrite();
      return [{ status: 'confirmed' }];
    });
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'confirmed' });
    expect(context.repository.reapplyConditionalOfflineDrafts).toHaveBeenCalledOnce();
    expect(context.repository.confirmPending).toHaveBeenCalledOnce();
  });

  it('preserved_legacy_drafts_do_not_block_confirmation', async () => {
    const context = setup();
    context.repository.listRecoveryDrafts.mockResolvedValue([
      { intentId: 'legacy_1', command: { action: 'legacy-return' } },
    ]);
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'confirmed' });
    expect(context.repository.reapplyRecoveryDrafts).not.toHaveBeenCalled();
  });

  it('preserved_simple_drafts_do_not_block_confirmation', async () => {
    const context = setup();
    context.repository.listRecoveryDrafts.mockResolvedValue([
      { intentId: 'simple_1', command: { action: 'patch' } },
    ]);
    await expect(syncFirestoreNow(context)).resolves.toMatchObject({ state: 'confirmed' });
    expect(context.repository.reapplyRecoveryDrafts).not.toHaveBeenCalled();
  });
});
