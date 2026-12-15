// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';
import { createTransactionalIdb } from './reta-final-draft-idb-helper.js';

function memoryRecovery(backing = new Map()) {
  const saved = [];
  return {
    backing,
    saved,
    async saveRecoveryDraft(command) {
      saved.push(structuredClone(command));
      const key = `${command.uid}:${command.intentId}`;
      const previous = backing.get(key);
      if (previous && JSON.stringify(previous.command) !== JSON.stringify(command)) {
        throw new Error('intentId already belongs to a different command');
      }
      backing.set(key, { uid: command.uid, intentId: command.intentId, command });
    },
    async reconcileRecoveryDraft(intentId, evidence) {
      if (evidence?.status === 'acknowledged' ||
          (evidence?.status === 'resolved' && evidence?.userConfirmed === true)) {
        for (const [key, draft] of backing) {
          if (draft.intentId === intentId) backing.delete(key);
        }
      }
      return { status: 'reconciled' };
    },
    async listRecoveryDrafts(scope) {
      return [...backing.values()].filter(draft => draft.uid === scope.uid);
    },
  };
}

function memoryFirestore({ afterWrite } = {}) {
  const documents = new Map();
  const writes = [];
  const listeners = new Map();
  const transactions = [];
  let writeGate = null;
  let batchCommits = 0;

  const sdk = {
    doc: (_db, ...segments) => ({ path: segments.join('/') }),
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    async setDoc(ref, data) {
      writes.push({ action: 'create', path: ref.path });
      if (writeGate) await writeGate;
      documents.set(ref.path, structuredClone(data));
      await afterWrite?.(ref, data);
    },
    async updateDoc(ref, changes) {
      writes.push({ action: 'patch', path: ref.path });
      if (!documents.has(ref.path)) throw new Error('document does not exist');
      documents.set(ref.path, { ...documents.get(ref.path), ...structuredClone(changes) });
    },
    async deleteDoc(ref) {
      writes.push({ action: 'delete', path: ref.path });
      documents.delete(ref.path);
    },
    async getDoc(ref) {
      const value = documents.get(ref.path);
      return {
        id: ref.path.split('/').at(-1),
        exists: () => value !== undefined,
        data: () => value === undefined ? undefined : structuredClone(value),
      };
    },
    writeBatch() {
      const operations = [];
      return {
        set(ref, data) { operations.push(() => sdk.setDoc(ref, data)); return this; },
        update(ref, changes) { operations.push(() => sdk.updateDoc(ref, changes)); return this; },
        delete(ref) { operations.push(() => sdk.deleteDoc(ref)); return this; },
        async commit() { batchCommits += 1; for (const operation of operations) await operation(); },
      };
    },
    async runTransaction(_db, callback) {
      const reads = [];
      const operations = [];
      const transaction = {
        async get(ref) {
          reads.push(ref.path);
          const value = documents.get(ref.path);
          return {
            exists: () => value !== undefined,
            data: () => value === undefined ? undefined : structuredClone(value),
          };
        },
        set(ref, data) { operations.push(() => sdk.setDoc(ref, data)); return transaction; },
        update(ref, changes) { operations.push(() => sdk.updateDoc(ref, changes)); return transaction; },
        delete(ref) { operations.push(() => sdk.deleteDoc(ref)); return transaction; },
      };
      const result = await callback(transaction);
      transactions.push({ reads: reads.length, writes: operations.length });
      if (reads.length > 500 || operations.length > 500) {
        throw Object.assign(new Error('transaction exceeds Firestore limits'), {
          code: 'invalid-argument', reads: reads.length, writes: operations.length,
        });
      }
      for (const operation of operations) await operation();
      return result;
    },
    onSnapshot(ref, optionsOrNext, nextOrError, maybeError) {
      const next = typeof optionsOrNext === 'function' ? optionsOrNext : nextOrError;
      const onError = typeof optionsOrNext === 'function' ? nextOrError : maybeError;
      listeners.set(ref.path, {
        next, onError,
        options: typeof optionsOrNext === 'function' ? null : optionsOrNext,
      });
      next({
        docs: [],
        docChanges: () => [],
        metadata: { fromCache: false, hasPendingWrites: false },
      });
      return () => listeners.delete(ref.path);
    },
    async waitForPendingWrites() {},
  };

  return {
    documents,
    writes,
    listeners,
    transactions,
    sdk,
    get batchCommits() { return batchCommits; },
    resetBatchCommits() { batchCommits = 0; },
    set writeGate(value) { writeGate = value; },
  };
}

function command(overrides = {}) {
  return {
    intentId: 'intent-1',
    action: 'create',
    kind: 'eventos',
    docId: 'event-1',
    data: { id: 'event-1', title: 'Original', notes: 'keep me' },
    ...overrides,
  };
}

function repository({ backend = memoryFirestore(), recovery = memoryRecovery(), scope = {
  uid: 'user-a', generation: 'gen-7', epoch: 1,
}, pendingSubmissionsTimeoutMs, clock } = {}) {
  return {
    backend,
    recovery,
    instance: createSimpleRepository({
      db: { name: 'test-db' },
      scope,
      recovery,
      firestore: backend.sdk,
      pendingSubmissionsTimeoutMs,
      clock,
    }),
  };
}

describe('simple document repository', () => {
  it('patch_independent_fields_survive', async () => {
    const { backend, instance } = repository();
    await instance.submit(command());
    await instance.submit(command({
      intentId: 'intent-title', action: 'patch', changes: { title: 'Updated' }, data: undefined,
    }));
    await instance.submit(command({
      intentId: 'intent-notes', action: 'patch', changes: { notes: 'still here' }, data: undefined,
    }));

    expect([...backend.documents.values()]).toEqual([
      { id: 'event-1', title: 'Updated', notes: 'still here' },
    ]);
    expect(backend.writes.map(write => write.action)).toEqual(['create', 'patch', 'patch']);
  });

  it('stable_intent_id_on_retry', async () => {
    let failOnce = true;
    const backend = memoryFirestore({ afterWrite: async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('permission-denied');
      }
    } });
    const { instance, recovery } = repository({ backend });
    const intent = command();

    await expect(instance.submit(intent)).resolves.toMatchObject({ status: 'rejected', intentId: 'intent-1' });
    const beforeRetry = await recovery.listRecoveryDrafts({ uid: 'user-a' });
    await instance.submit(intent);

    expect(beforeRetry).toHaveLength(1);
    expect(beforeRetry[0].intentId).toBe('intent-1');
    expect(backend.writes.map(write => write.path)).toEqual([
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/event-1',
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/event-1',
    ]);
  });

  it('deleted_record_not_recreated_by_patch', async () => {
    const { backend, instance } = repository();
    await instance.submit(command());
    await instance.submit(command({ intentId: 'intent-delete', action: 'delete', data: undefined }));

    await expect(instance.submit(command({
      intentId: 'intent-late-patch', action: 'patch', changes: { title: 'Resurrected' }, data: undefined,
    }))).resolves.toMatchObject({ status: 'rejected', intentId: 'intent-late-patch' });

    expect(backend.documents.size).toBe(0);
    expect(backend.writes.map(write => write.action)).toEqual(['create', 'delete', 'patch']);
  });

  it('subscribe_never_writes', async () => {
    const { backend, instance } = repository();
    const deltas = [];
    const stop = instance.subscribe('eventos', delta => deltas.push(delta));
    const listener = backend.listeners.get(
      'users/user-a/v1SimpleNamespaces/gen-7/eventos',
    );
    listener.next({
      docs: [{ id: 'event-2', data: () => ({ id: 'event-2', title: 'Remote' }) }],
      docChanges: () => [{
        type: 'added',
        doc: { id: 'event-2', data: () => ({ id: 'event-2', title: 'Remote' }) },
      }],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    stop();

    expect(deltas).toHaveLength(2);
    expect(deltas[1]).toMatchObject({ kind: 'eventos', changes: [{ type: 'added', id: 'event-2' }] });
    expect(deltas[1].documents).toEqual([{ id: 'event-2', data: { id: 'event-2', title: 'Remote' } }]);
    expect(listener.options).toMatchObject({ includeMetadataChanges: true });
    expect(backend.writes).toEqual([]);
  });

  it('reject_after_reload_preserves_intent', async () => {
    const backing = new Map();
    const recovery = memoryRecovery(backing);
    const backend = memoryFirestore({ afterWrite: async () => { throw new Error('permission-denied'); } });
    const first = repository({ backend, recovery });
    await expect(first.instance.submit(command())).resolves.toMatchObject({ status: 'rejected' });

    const reloaded = repository({ backend, recovery: memoryRecovery(backing) });
    const drafts = await reloaded.recovery.listRecoveryDrafts({ uid: 'user-a' });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].command).toMatchObject({ intentId: 'intent-1', docId: 'event-1' });
  });

  it('ambiguous_ack_does_not_create_new_id', async () => {
    let loseAck = true;
    const backend = memoryFirestore({ afterWrite: async () => {
      if (loseAck) {
        loseAck = false;
        throw new Error('unavailable: acknowledgement lost');
      }
    } });
    const { instance, recovery } = repository({ backend });
    const intent = command();

    await expect(instance.submit(intent)).resolves.toMatchObject({ status: 'unknown', intentId: 'intent-1' });
    expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(1);
    await instance.submit(intent);

    expect(backend.documents.size).toBe(1);
    expect([...backend.documents.keys()]).toEqual([
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/event-1',
    ]);
  });

  it('local_storage_failure_not_saved', async () => {
    const backend = memoryFirestore();
    const recovery = memoryRecovery();
    recovery.saveRecoveryDraft = async () => { throw new Error('IndexedDB quota exceeded'); };
    const { instance } = repository({ backend, recovery });

    await expect(instance.submit(command())).resolves.toMatchObject({ status: 'rejected', localRecoveryFailed: true });
    expect(backend.writes).toEqual([]);
    expect(backend.documents.size).toBe(0);
  });

  it('manual_confirmation_waits_for_active_submission_recovery_before_sdk_barrier', async () => {
    const backend = memoryFirestore();
    const durableRecovery = memoryRecovery();
    let releaseRecovery;
    const recoveryGate = new Promise(resolve => { releaseRecovery = resolve; });
    const recovery = {
      ...durableRecovery,
      async saveRecoveryDraft(intent) {
        await recoveryGate;
        return durableRecovery.saveRecoveryDraft(intent);
      },
    };
    const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
    const { instance } = repository({ backend, recovery });

    const submitted = instance.submit(command());
    try {
      const confirmed = instance.confirmPending();
      await Promise.resolve();
      expect(waitForPendingWrites).not.toHaveBeenCalled();

      releaseRecovery();
      await expect(Promise.all([submitted, confirmed])).resolves.toBeDefined();
      await expect(confirmed).resolves.toMatchObject({ status: 'confirmed' });
      expect(waitForPendingWrites).toHaveBeenCalledTimes(1);
    } finally {
      releaseRecovery();
    }
  });

  it('manual_confirmation_timeout_does_not_reach_sdk_barrier', async () => {
    const backend = memoryFirestore();
    const durableRecovery = memoryRecovery();
    let releaseRecovery;
    const recoveryGate = new Promise(resolve => { releaseRecovery = resolve; });
    const recovery = {
      ...durableRecovery,
      async saveRecoveryDraft(intent) {
        await recoveryGate;
        return durableRecovery.saveRecoveryDraft(intent);
      },
    };
    const clock = {
      setTimeout(callback) { clock.expire = callback; return 1; },
      clearTimeout: vi.fn(),
      expire: null,
    };
    const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
    const { instance } = repository({ backend, recovery,
      pendingSubmissionsTimeoutMs: 10, clock });
    const submitted = instance.submit(command());

    try {
      const confirmed = instance.confirmPending();
      clock.expire();
      await expect(confirmed).resolves.toMatchObject({
        status: 'pending', code: 'SIMPLE_CONFIRM_TIMEOUT',
      });
      expect(waitForPendingWrites).not.toHaveBeenCalled();
      expect(clock.clearTimeout).toHaveBeenCalledWith(1);
    } finally {
      releaseRecovery();
    }
    await submitted;
  });

  it('manual_confirmation_does_not_drop_active_rejection', async () => {
    const backend = memoryFirestore();
    let releaseRecovery;
    const recoveryGate = new Promise(resolve => { releaseRecovery = resolve; });
    const recovery = memoryRecovery();
    recovery.saveRecoveryDraft = async () => {
      await recoveryGate;
      throw Object.assign(new Error('permission denied while preserving intent'), {
        code: 'permission-denied',
      });
    };
    const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
    const { instance } = repository({ backend, recovery });
    const submitted = instance.submit(command());
    const confirmed = instance.confirmPending();

    releaseRecovery();
    await expect(submitted).resolves.toMatchObject({ status: 'rejected' });
    await expect(confirmed).resolves.toMatchObject({
      status: 'rejected', error: { code: 'permission-denied' },
    });
    expect(waitForPendingWrites).not.toHaveBeenCalled();
  });

  it('manual_confirmation_prioritizes_rejection_over_another_pending_submit', async () => {
    const backend = memoryFirestore();
    backend.sdk.setDoc = async () => {
      throw Object.assign(new Error('network unavailable'), { code: 'unavailable' });
    };
    let releaseRecovery;
    const recoveryGate = new Promise(resolve => { releaseRecovery = resolve; });
    const recovery = memoryRecovery();
    recovery.saveRecoveryDraft = async intent => {
      await recoveryGate;
      if (intent.intentId === 'intent-rejected') {
        throw Object.assign(new Error('permission denied'), { code: 'permission-denied' });
      }
    };
    const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
    const { instance } = repository({ backend, recovery });
    const pending = instance.submit(command({ intentId: 'intent-pending' }));
    const rejected = instance.submit(command({ intentId: 'intent-rejected' }));
    const confirmed = instance.confirmPending();

    releaseRecovery();
    await expect(Promise.all([pending, rejected])).resolves.toMatchObject([
      { status: 'unknown' }, { status: 'rejected' },
    ]);
    await expect(confirmed).resolves.toMatchObject({ status: 'rejected' });
    expect(waitForPendingWrites).not.toHaveBeenCalled();
  });

  it('manual_confirmation_does_not_drop_active_unknown_result', async () => {
    const backend = memoryFirestore();
    backend.sdk.setDoc = async () => {
      throw Object.assign(new Error('network unavailable'), { code: 'unavailable' });
    };
    const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
    const { instance } = repository({ backend });
    const submitted = instance.submit(command());
    const confirmed = instance.confirmPending();

    await expect(submitted).resolves.toMatchObject({ status: 'unknown' });
    await expect(confirmed).resolves.toMatchObject({ status: 'pending' });
    expect(waitForPendingWrites).not.toHaveBeenCalled();
  });

  it('manual_confirmation_does_not_drop_active_pending_result', async () => {
    vi.useFakeTimers();
    let releaseWrite = () => {};
    let submitted;
    try {
      const backend = memoryFirestore();
      backend.writeGate = new Promise(resolve => { releaseWrite = resolve; });
      const waitForPendingWrites = vi.spyOn(backend.sdk, 'waitForPendingWrites');
      const { instance } = repository({ backend, pendingSubmissionsTimeoutMs: 30_000 });
      submitted = instance.submit(command());
      await Promise.resolve();
      await Promise.resolve();
      const confirmed = instance.confirmPending();
      await vi.advanceTimersByTimeAsync(15_001);

      await expect(submitted).resolves.toMatchObject({ status: 'pending' });
      await expect(confirmed).resolves.toMatchObject({ status: 'pending' });
      expect(waitForPendingWrites).not.toHaveBeenCalled();
    } finally {
      releaseWrite();
      vi.useRealTimers();
      if (submitted) await submitted;
    }
  });

  it('duplicate_submit_single_intent', async () => {
    const backend = memoryFirestore();
    let release;
    backend.writeGate = new Promise(resolve => { release = resolve; });
    const { instance } = repository({ backend });

    const first = instance.submit(command());
    const duplicate = instance.submit(command());
    await Promise.resolve();
    expect(backend.writes).toHaveLength(1);
    release();
    await expect(Promise.all([first, duplicate])).resolves.toBeDefined();
  });

  it('timeout_keeps_pending_intent_and_deduplicates_until_sdk_settles', async () => {
    vi.useFakeTimers();
    try {
      const backend = memoryFirestore();
      let release;
      backend.writeGate = new Promise(resolve => { release = resolve; });
      const { instance, recovery } = repository({ backend });
      const intent = command();
      const first = instance.submit(intent);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(first).resolves.toMatchObject({ status: 'pending', intentId: 'intent-1' });

      const retry = instance.submit(intent);
      await Promise.resolve();
      expect(backend.writes).toHaveLength(1);
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(1);
      release();
      await expect(retry).resolves.toMatchObject({ status: 'pending' });
      await Promise.resolve();
      await Promise.resolve();
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does_not_discard_a_recovery_draft_while_its_submission_is_still_active', async () => {
    vi.useFakeTimers();
    let release;
    try {
      const backend = memoryFirestore();
      backend.writeGate = new Promise(resolve => { release = resolve; });
      const { instance, recovery, backend: activeBackend } = repository({ backend });
      const submitted = instance.submit(command());
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(submitted).resolves.toMatchObject({ status: 'pending', intentId: 'intent-1' });
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(1);

      await expect(instance.discardRecoveryDraft('intent-1'))
        .rejects.toMatchObject({ code: 'draft-write-pending' });
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(1);
      expect(activeBackend.writes).toHaveLength(1);

      release();
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if ((await recovery.listRecoveryDrafts({ uid: 'user-a' })).length === 0 &&
          activeBackend.writes.length === 1 && activeBackend.documents.size === 1) break;
        await Promise.resolve();
      }
      expect(activeBackend.documents.size).toBe(1);
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(0);
      await expect(instance.discardRecoveryDraft('intent-1')).rejects.toThrow(/not found/i);
    } finally {
      release?.();
      vi.useRealTimers();
    }
  });

  it('protects the original draft while a conditional reapply is still active', async () => {
    vi.useFakeTimers();
    let release;
    try {
      const backend = memoryFirestore();
      backend.writeGate = new Promise(resolve => { release = resolve; });
      const { instance, recovery } = repository({ backend });
      await instance.saveRecoveryDraft({
        uid: 'user-a', generation: 'gen-7', intentId: 'offline-intent', action: 'save-event',
        conflicts: [{ reason: 'offline-baseline' }], writes: [],
        recoveryDraft: {
          pendingWrites: [{ action: 'create', kind: 'eventos', docId: 'ev-offline',
            data: { id: 'ev-offline', titulo: 'Criado offline' } }],
          pendingPreconditions: [{ kind: 'eventos', docId: 'ev-offline', expected: null }],
        },
      });

      const reapplying = instance.reapplyConditionalOfflineDrafts();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(reapplying).resolves.toEqual([expect.objectContaining({ status: 'pending' })]);

      await expect(instance.discardRecoveryDraft('offline-intent'))
        .rejects.toMatchObject({ code: 'draft-write-pending' });
      expect((await recovery.listRecoveryDrafts({ uid: 'user-a' }))
        .some(draft => draft.intentId === 'offline-intent')).toBe(true);
      release();
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (backend.documents.size === 1) break;
        await Promise.resolve();
      }
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if ((await recovery.listRecoveryDrafts({ uid: 'user-a' }))
          .every(draft => draft.intentId === 'offline-intent')) break;
        await Promise.resolve();
      }
      await expect(instance.discardRecoveryDraft('offline-intent'))
        .resolves.toMatchObject({ status: 'confirmed', intentId: 'offline-intent' });
    } finally {
      release?.();
      vi.useRealTimers();
    }
  });

  it('empty_patch_is_a_no_op', async () => {
    const { backend, instance, recovery } = repository();
    await expect(instance.submit(command({
      intentId: 'empty-patch', action: 'patch', changes: {}, data: undefined,
    }))).resolves.toMatchObject({ status: 'confirmed', noOp: true });

    expect(backend.writes).toEqual([]);
    expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toEqual([]);
  });

  it('coherent_batch_commits_all_document_changes', async () => {
    const { backend, instance } = repository();
    await instance.submit({
      intentId: 'coherent-event-and-habit',
      writes: [
        { action: 'create', kind: 'eventos', docId: 'event-batch', data: { id: 'event-batch' } },
        { action: 'create', kind: 'habitos', docId: 'habit-batch', data: { id: 'habit-batch' } },
      ],
    });

    expect([...backend.documents.keys()].sort()).toEqual([
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/event-batch',
      'users/user-a/v1SimpleNamespaces/gen-7/habitos/habit-batch',
    ]);
    expect(backend.writes.map(write => write.action)).toEqual(['create', 'create']);
  });

  it('batch_containing_only_empty_patches_is_no_op', async () => {
    const { backend, instance, recovery } = repository();
    await expect(instance.submit({
      intentId: 'empty-batch',
      writes: [
        { action: 'patch', kind: 'eventos', docId: 'event-empty', changes: {} },
        { action: 'patch', kind: 'habitos', docId: 'habit-empty', changes: {} },
      ],
    })).resolves.toMatchObject({ status: 'confirmed', noOp: true });

    expect(backend.writes).toEqual([]);
    expect(backend.batchCommits).toBe(0);
    expect(recovery.saved).toEqual([]);
  });

  it('batch_filters_empty_patch_when_real_change_is_present', async () => {
    const { backend, instance } = repository();
    await instance.submit(command());
    backend.writes.length = 0;
    backend.resetBatchCommits();

    await instance.submit({
      intentId: 'mixed-patch-batch',
      writes: [
        { action: 'patch', kind: 'eventos', docId: 'event-1', changes: {} },
        { action: 'patch', kind: 'eventos', docId: 'event-1', changes: { title: 'Batch update' } },
      ],
    });

    expect(backend.writes).toEqual([{
      action: 'patch',
      path: 'users/user-a/v1SimpleNamespaces/gen-7/eventos/event-1',
    }]);
    expect(backend.batchCommits).toBe(1);
  });

  it('recovery_is_durable_uid_scoped_and_clears_only_with_evidence', async () => {
    const indexedDb = createTransactionalIdb({ version: 0 });
    globalThis.indexedDB = indexedDb.indexedDB;
    try {
      vi.resetModules();
      let recovery = await import('../../src/js/sync/simple/recovery.js');
      const draft = {
        uid: 'user-a', generation: 'gen-7', intentId: 'intent-durable',
        action: 'create', kind: 'eventos', docId: 'event-durable',
        data: { id: 'event-durable', title: 'Recover me' },
      };
      await recovery.saveRecoveryDraft(draft);
      await recovery.saveRecoveryDraft(draft);

      vi.resetModules();
      recovery = await import('../../src/js/sync/simple/recovery.js');
      expect(await recovery.listRecoveryDrafts({ uid: 'user-b' })).toEqual([]);
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toMatchObject([
        { uid: 'user-a', intentId: 'intent-durable', command: { docId: 'event-durable' } },
      ]);
      await expect(recovery.reconcileRecoveryDraft('intent-durable', {
        uid: 'user-a', status: 'unverified',
      })).resolves.toMatchObject({ status: 'preserved' });
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toHaveLength(1);
      await recovery.reconcileRecoveryDraft('intent-durable', {
        uid: 'user-a', status: 'equivalent', verified: true,
      });
      expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toEqual([]);
    } finally {
      delete globalThis.indexedDB;
      vi.resetModules();
    }
  });

  it('sensitive_or_ui_only_fields_are_not_recoverable_or_uploaded', async () => {
    const { backend, recovery, instance } = repository();
    await instance.submit(command({
      data: {
        id: 'event-1', title: 'Domain data', _timerStart: 123,
        driveFileId: 'private-drive-id', cfToken: 'private-token',
      },
    }));
    const [remote] = backend.documents.values();
    const [draft] = await recovery.listRecoveryDrafts({ uid: 'user-a' });

    expect([...backend.documents.values()]).toEqual([{ id: 'event-1', title: 'Domain data' }]);
    expect(recovery.saved[0].data).toEqual({ id: 'event-1', title: 'Domain data' });
  });

  it('discards only the explicitly selected recovery draft without remote writes', async () => {
    const { backend, instance } = repository();
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'draft-to-discard',
      action: 'toggle-aula-estudada', conflicts: [{ reason: 'same-field-edit' }], writes: [],
    });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'draft-to-keep',
      action: 'save-edital', conflicts: [{ reason: 'same-field-edit' }], writes: [],
    });

    await expect(instance.discardRecoveryDraft('draft-to-discard')).resolves.toEqual({
      status: 'confirmed', intentId: 'draft-to-discard',
    });
    expect((await instance.listRecoveryDrafts()).map(draft => draft.intentId)).toEqual(['draft-to-keep']);
    expect(backend.writes).toEqual([]);
    await expect(instance.discardRecoveryDraft('missing')).rejects.toThrow(/not found/i);
  });

  it('preserves_conflict_draft_without_remote_write', async () => {
    const { backend, recovery, instance } = repository();
    const draft = {
      uid: 'user-a', generation: 'gen-7', intentId: 'conflict-1',
      action: 'save-event', conflicts: [{ kind: 'eventos', docId: 'ev-1', path: 'titulo' }],
    };

    const result = await instance.saveRecoveryDraft(draft);

    expect(result).toMatchObject({ status: 'preserved', intentId: 'conflict-1' });
    expect(recovery.saved).toEqual([draft]);
    expect(backend.writes).toEqual([]);
  });

  it('cas_patch_conflicts_on_changed_field_without_overwrite', async () => {
    const { backend, instance } = repository();
    await instance.submit({ intentId: 'create-cas', action: 'create', kind: 'eventos',
      docId: 'ev-cas', data: { id: 'ev-cas', titulo: 'Base', notas: 'n' } });
    const path = 'users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-cas';
    backend.documents.set(path, { ...backend.documents.get(path), titulo: 'Remoto' });
    const outcome = await instance.submit({ intentId: 'patch-cas', action: 'patch',
      kind: 'eventos', docId: 'ev-cas', changes: { titulo: 'Novo' },
      preconditions: [{ kind: 'eventos', docId: 'ev-cas', paths: ['titulo'],
        expected: { id: 'ev-cas', titulo: 'Base', notas: 'n' } }] });
    expect(outcome.status).toBe('conflict');
    expect(backend.documents.get(path).titulo).toBe('Remoto');
  });

  it('cas_delete_conflicts_when_the_document_changed', async () => {
    const { backend, instance } = repository();
    await instance.submit({ intentId: 'create-delete', action: 'create', kind: 'eventos',
      docId: 'ev-delete', data: { id: 'ev-delete', titulo: 'Base', notas: 'n' } });
    const path = 'users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-delete';
    backend.documents.set(path, { ...backend.documents.get(path), titulo: 'Editado por B' });
    const outcome = await instance.submit({ intentId: 'delete-cas', action: 'delete',
      kind: 'eventos', docId: 'ev-delete',
      preconditions: [{ kind: 'eventos', docId: 'ev-delete', paths: null,
        expected: { id: 'ev-delete', titulo: 'Base', notas: 'n' } }] });
    expect(outcome.status).toBe('conflict');
    expect(outcome.conflicts[0]).toMatchObject({ reason: 'delete-vs-stale-edit' });
    expect(backend.documents.get(path).titulo).toBe('Editado por B');
  });

  it('does not overwrite a restore collision or queue the rejected restore', async () => {
    const { backend, recovery, instance } = repository();
    const basePath = 'users/user-a/v1SimpleNamespaces/gen-7/eventos/';
    backend.documents.set(basePath + 'existing', { id: 'existing', titulo: 'Gravado noutro cliente' });
    const writes = ['missing', 'existing'].map(docId => ({
      kind: 'eventos', docId, action: 'create', data: { id: docId, titulo: 'Do backup' },
    }));
    const preconditions = writes.map(({ kind, docId }) => ({ kind, docId, expected: null }));
    await expect(instance.restoreFromBackup({ intentId: 'restore', writes, preconditions }, () => true))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(backend.documents.has(basePath + 'missing')).toBe(false);
    expect(backend.documents.get(basePath + 'existing').titulo).toBe('Gravado noutro cliente');
    expect(recovery.saved).toEqual([]);
  });

  it('does not restore an event deleted before the listener receives its tombstone', async () => {
    const { backend, recovery, instance } = repository();
    const base = 'users/user-a/v1SimpleNamespaces/gen-7/';
    backend.documents.set(base + 'tombstones/root:unknown:ev-deleted', {
      id: 'ev-deleted', col: 'eventos', source: 'root', deletedAt: '2026-12-15T10:00:00Z',
    });
    const writes = ['missing', 'ev-deleted'].map(docId => ({
      kind: 'eventos', docId, action: 'create', data: { id: docId, titulo: 'Do backup' },
    }));
    const preconditions = writes.map(({ kind, docId }) => ({ kind, docId, expected: null }));
    await expect(instance.restoreFromBackup({ intentId: 'restore', writes, preconditions }, () => true))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(backend.documents.has(base + 'eventos/missing')).toBe(false);
    expect(backend.documents.has(base + 'eventos/ev-deleted')).toBe(false);
    expect(recovery.saved).toEqual([]);
  });

  it('restores more than 500 records through bounded conditional transactions', async () => {
    const { backend, recovery, instance } = repository();
    const writes = Array.from({ length: 620 }, (_, index) => {
      const docId = `ev-large-${String(index).padStart(4, '0')}`;
      return {
        kind: 'eventos', docId, action: 'create',
        data: { id: docId, titulo: `Evento ${index}`, data: '2026-12-20', status: 'agendado' },
      };
    });
    const preconditions = writes.map(({ kind, docId }) => ({ kind, docId, expected: null }));

    await instance.restoreFromBackup({ intentId: 'restore-large', writes, preconditions }, () => true);

    expect(backend.documents.size).toBe(620);
    expect(backend.transactions.length).toBeGreaterThan(1);
    expect(backend.transactions.every(batch => batch.reads <= 500 && batch.writes <= 500)).toBe(true);
    expect(backend.transactions.reduce((sum, batch) => sum + batch.writes, 0)).toBe(620);
    expect(instance.getWriteRevision()).toBeGreaterThanOrEqual(backend.transactions.length);
    expect(recovery.saved).toEqual([]);
  });

  it('stops a large restore on a later-batch conflict without overwriting or queueing drafts', async () => {
    const { backend, recovery, instance } = repository();
    const basePath = 'users/user-a/v1SimpleNamespaces/gen-7/eventos/';
    backend.documents.set(basePath + 'ev-large-0100', {
      id: 'ev-large-0100', titulo: 'Alteração legítima concorrente', data: '2026-12-20', status: 'agendado',
    });
    const writes = Array.from({ length: 130 }, (_, index) => {
      const docId = `ev-large-${String(index).padStart(4, '0')}`;
      return {
        kind: 'eventos', docId, action: 'create',
        data: { id: docId, titulo: `Evento ${index}`, data: '2026-12-20', status: 'agendado' },
      };
    });
    const preconditions = writes.map(({ kind, docId }) => ({ kind, docId, expected: null }));

    await expect(instance.restoreFromBackup(
      { intentId: 'restore-partial', writes, preconditions }, () => true,
    )).rejects.toMatchObject({
      code: 'failed-precondition',
      partialRestore: {
        completedBatches: expect.any(Number),
        totalBatches: expect.any(Number),
        confirmedWrites: expect.any(Number),
        totalWrites: 130,
      },
    });

    expect(backend.documents.get(basePath + 'ev-large-0100').titulo)
      .toBe('Alteração legítima concorrente');
    expect(backend.documents.has(basePath + 'ev-large-0000')).toBe(true);
    expect(backend.documents.has(basePath + 'ev-large-0129')).toBe(false);
    expect(recovery.saved).toEqual([]);
  });

  it('reapplies_a_preserved_offline_draft_after_server_baseline', async () => {
    const { backend, recovery, instance } = repository();
    await instance.submit({ intentId: 'create-offline', action: 'create', kind: 'eventos',
      docId: 'ev-off', data: { id: 'ev-off', titulo: 'Base', notas: 'n' } });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'offline-intent', action: 'save-event',
      conflicts: [{ reason: 'offline-baseline' }], writes: [],
      recoveryDraft: {
        pendingWrites: [{ action: 'patch', kind: 'eventos', docId: 'ev-off',
          changes: { titulo: 'Reaplicado' } }],
        pendingPreconditions: [{ kind: 'eventos', docId: 'ev-off', paths: ['titulo'],
          expected: { id: 'ev-off', titulo: 'Base', notas: 'n' } }],
      },
    });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'legacy-intent', action: 'legacy-return',
      conflicts: [{ reason: 'offline-baseline' }], writes: [],
      recoveryDraft: {
        pendingWrites: [{ action: 'patch', kind: 'eventos', docId: 'ev-off', changes: { notas: 'Legado' } }],
        pendingPreconditions: [{ kind: 'eventos', docId: 'ev-off', paths: ['notas'], expected: { notas: 'n' } }],
      },
    });
    const outcomes = await instance.reapplyConditionalOfflineDrafts();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ status: 'confirmed' });
    expect(backend.documents.get(
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-off').titulo).toBe('Reaplicado');
    expect(backend.documents.get(
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-off').notas).toBe('n');
    expect(recovery.saved.length).toBeGreaterThan(1);
  });

  it('does_not_reapply_a_material_conflict_or_overwrite_remote', async () => {
    const { backend, recovery, instance } = repository();
    await instance.submit({ intentId: 'create-conflict', action: 'create', kind: 'eventos',
      docId: 'ev-conflict', data: { id: 'ev-conflict', titulo: 'Remoto' } });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'legacy-conflict', action: 'legacy-return',
      conflicts: [{ kind: 'eventos', docId: 'ev-conflict', path: 'titulo',
        reason: 'same-field-edit', base: 'Base', local: 'Local', remote: 'Remoto' }],
      writes: [],
      recoveryDraft: {
        pendingWrites: [{ action: 'patch', kind: 'eventos', docId: 'ev-conflict',
          changes: { titulo: 'Local' } }],
        pendingPreconditions: [{ kind: 'eventos', docId: 'ev-conflict', paths: ['titulo'],
          expected: { id: 'ev-conflict', titulo: 'Base' } }],
      },
    });
    const outcomes = await instance.reapplyRecoveryDrafts();
    expect(outcomes).toEqual([]);
    expect(backend.documents.get(
      'users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-conflict').titulo).toBe('Remoto');
    expect(recovery.saved.some(draft => draft.intentId === 'legacy-conflict')).toBe(true);
  });

  it('reapplies an offline mixed draft containing a create and a patch under preconditions', async () => {
    const { backend, recovery, instance } = repository();
    await instance.submit({ intentId: 'seed-disc', action: 'create', kind: 'disciplinas',
      docId: 'disc-1', data: { id: 'disc-1', assuntos: [] } });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'offline-mixed', action: 'save-registro-sessao',
      conflicts: [{ reason: 'offline-baseline' }], writes: [],
      recoveryDraft: {
        pendingWrites: [
          { action: 'create', kind: 'eventos', docId: 'ev-new',
            data: { id: 'ev-new', titulo: 'Nova sessão', status: 'estudei' } },
          { action: 'patch', kind: 'disciplinas', docId: 'disc-1',
            changes: { assuntos: [{ id: 'ass-1', concluido: true }] } },
        ],
        pendingPreconditions: [
          { kind: 'eventos', docId: 'ev-new', expected: null, paths: null },
          { kind: 'disciplinas', docId: 'disc-1', expected: { id: 'disc-1', assuntos: [] }, paths: ['assuntos'] },
        ],
      },
    });

    const outcomes = await instance.reapplyConditionalOfflineDrafts();

    expect(outcomes).toEqual([expect.objectContaining({ status: 'confirmed' })]);
    expect(backend.documents.get('users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-new'))
      .toMatchObject({ titulo: 'Nova sessão', status: 'estudei' });
    expect(backend.documents.get('users/user-a/v1SimpleNamespaces/gen-7/disciplinas/disc-1').assuntos)
      .toEqual([{ id: 'ass-1', concluido: true }]);
    expect(await recovery.listRecoveryDrafts({ uid: 'user-a' })).toEqual([]);
  });

  it('keeps only the original draft when conditional reapply conflicts with a newer remote value', async () => {
    const { backend, recovery, instance } = repository();
    await instance.submit({ intentId: 'seed-event', action: 'create', kind: 'eventos',
      docId: 'ev-race', data: { id: 'ev-race', titulo: 'Remoto atual' } });
    await instance.saveRecoveryDraft({
      uid: 'user-a', generation: 'gen-7', intentId: 'offline-race', action: 'save-event',
      conflicts: [{ reason: 'offline-baseline' }], writes: [],
      recoveryDraft: {
        pendingWrites: [{ action: 'patch', kind: 'eventos', docId: 'ev-race', changes: { titulo: 'Local antigo' } }],
        pendingPreconditions: [{ kind: 'eventos', docId: 'ev-race', paths: ['titulo'],
          expected: { id: 'ev-race', titulo: 'Base' } }],
      },
    });

    const outcomes = await instance.reapplyConditionalOfflineDrafts();
    const drafts = await recovery.listRecoveryDrafts({ uid: 'user-a' });

    expect(outcomes).toEqual([expect.objectContaining({ status: 'conflict' })]);
    expect(backend.documents.get('users/user-a/v1SimpleNamespaces/gen-7/eventos/ev-race').titulo)
      .toBe('Remoto atual');
    expect(drafts.map(draft => draft.intentId)).toEqual(['offline-race']);
    expect(drafts.some(draft => draft.intentId.endsWith('_reapply'))).toBe(false);
  });
});
