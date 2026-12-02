import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const UID = 'uid_worker';
const GENERATION = 'gen_worker';

function operation(overrides = {}) {
  return {
    opId: 'op_1',
    uid: UID,
    generationId: GENERATION,
    entityKey: 'evento:ev_1',
    entityType: 'evento',
    entityId: 'ev_1',
    collection: 'eventos',
    sequence: 1,
    baseRevision: 0,
    revision: 1,
    action: 'upsert',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: null,
    ...overrides,
  };
}

function receiptFor(item, overrides = {}) {
  return {
    schemaVersion: 1,
    generationId: item.generationId,
    entityType: item.entityType,
    entityId: item.entityId,
    collection: item.collection,
    revision: item.revision,
    baseRevision: item.baseRevision,
    opId: item.opId,
    opDigest: 'a'.repeat(64),
    deleted: item.action === 'delete',
    updatedAt: { seconds: 1800000000, nanoseconds: 0 },
    ...overrides,
  };
}

let local;
let remote;
let bootstrap;
let retaFinal;
let store;
let worker;
let subscribed;

async function loadWorker() {
  vi.resetModules();
  local = {
    setActiveV1Context: vi.fn((uid, generationId) => {
      local.active = { uid, generationId };
    }),
    clearActiveV1Context: vi.fn(() => { local.active = null; }),
    getActiveV1Context: vi.fn(() => local.active),
    getPendingOperations: vi.fn(async () => []),
    isRemoteRecordCurrent: vi.fn(async () => false),
    claimLocalOperation: vi.fn(async op => ({ ...op, status: 'in-flight' })),
    ackLocalOperation: vi.fn(async () => {}),
    completePlanPublish: vi.fn(async () => true),
    applyPublishedPlanRevision: vi.fn(async () => true),
    markLocalOperationRetry: vi.fn(async () => {}),
    markLocalOperationConflict: vi.fn(async () => {}),
    mergeLocalOperationWithRemote: vi.fn(async () => ({ merged: false })),
    acquireV1WorkerLease: vi.fn(async () => ({ acquired: true, token: 'lease' })),
    renewV1WorkerLease: vi.fn(async () => true),
    releaseV1WorkerLease: vi.fn(async () => {}),
    readLocalGeneration: vi.fn(async () => ({
      state: { eventos: [] },
      verified: true,
    })),
  };
  remote = {
    fetchPlanRevision: vi.fn(),
    applyRemoteOperation: vi.fn(),
    subscribeGeneration: vi.fn((uid, generationId, handlers) => {
      subscribed = { uid, generationId, handlers, stop: vi.fn() };
      return subscribed.stop;
    }),
  };
  bootstrap = {
    isV1AuthFailure: code => ['V1_REMOTE_AUTH_REQUIRED', 'V1_REMOTE_UID_MISMATCH'].includes(code),
    reconcileRemoteDelta: vi.fn(async () => {}),
    revalidateV1Generation: vi.fn(async () => ({ status: 'ready' })),
  };
  retaFinal = {
    publishPlanRevision: vi.fn(),
    applyPlanRevisionToState: vi.fn((state) => state),
    resolveVisiblePlanRevision: vi.fn(),
  };
  store = { setState: vi.fn(), noteV1ChangeBaseline: vi.fn(), state: {} };

  vi.doMock('../../src/js/sync/v1-next/local.js', () => local);
  vi.doMock('../../src/js/sync/v1-next/remote.js', () => remote);
  vi.doMock('../../src/js/sync/v1-next/bootstrap.js', () => bootstrap);
  vi.doMock('../../src/js/sync/v1-next/reta-final.js', () => retaFinal);
  vi.doMock('../../src/js/store.js?v=8.37', () => store);
  worker = await import('../../src/js/sync/v1-next/worker.js');
}

async function flushWorkerPromises() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

beforeEach(async () => {
  vi.useFakeTimers();
  globalThis.navigator = { onLine: true };
  globalThis.window = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.spyOn(document, 'addEventListener');
  vi.spyOn(document, 'removeEventListener');
  subscribed = null;
  await loadWorker();
});

function persistentQueue(initial = []) {
  let pending = initial.map((item) => ({ ...item }));
  local.getPendingOperations.mockImplementation(async () => pending);
  local.ackLocalOperation.mockImplementation(async (opId) => {
    pending = pending.filter((item) => item.opId !== opId);
  });
  local.markLocalOperationRetry.mockImplementation(async (opId, details) => {
    pending = pending.map((item) => item.opId === opId ? {
      ...item,
      status: 'retry',
      attempts: details.attempts,
      nextAttemptAt: details.nextAttemptAt,
    } : item);
  });
  local.markLocalOperationConflict.mockImplementation(async (opId) => {
    pending = pending.filter((item) => item.opId !== opId);
  });
  return {
    set(items) { pending = items.map((item) => ({ ...item })); },
    get() { return pending; },
  };
}

afterEach(() => {
  worker?.stopV1Sync();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('V1 sync worker', () => {
  it('coalesces multiple stateSaved events into one serial drain', async () => {
    const first = operation();
    const queue = persistentQueue();
    remote.applyRemoteOperation.mockResolvedValue({
      acknowledged: true,
      receipt: receiptFor(first),
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    queue.set([first]);
    for (let index = 0; index < 5; index += 1) {
      document.dispatchEvent(new CustomEvent('stateSaved', {
        detail: { source: 'unit' },
      }));
    }
    await vi.advanceTimersByTimeAsync(250);

    expect(remote.applyRemoteOperation).toHaveBeenCalledTimes(1);
    expect(local.ackLocalOperation).toHaveBeenCalledTimes(1);
    expect(remote.subscribeGeneration).toHaveBeenCalledOnce();
  });

  it('ignores metadata-only stateSaved events when the outbox has new work', async () => {
    const first = operation();
    const queue = persistentQueue();
    remote.applyRemoteOperation.mockResolvedValue({
      acknowledged: true,
      receipt: receiptFor(first),
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    queue.set([first]);
    document.dispatchEvent(new CustomEvent('stateSaved', {
      detail: { source: 'metadata', metadataOnly: true, materialChanges: false },
    }));
    await vi.advanceTimersByTimeAsync(250);

    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    expect(local.ackLocalOperation).not.toHaveBeenCalled();
  });

  it('drains a metadata-marked save that produced material V1 work', async () => {
    const first = operation();
    const queue = persistentQueue();
    remote.applyRemoteOperation.mockResolvedValue({
      acknowledged: true,
      receipt: receiptFor(first),
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    queue.set([first]);
    document.dispatchEvent(new CustomEvent('stateSaved', {
      detail: { source: 'drive-restore', metadataOnly: true, materialChanges: true },
    }));
    await vi.advanceTimersByTimeAsync(250);

    expect(remote.applyRemoteOperation).toHaveBeenCalledOnce();
    expect(local.ackLocalOperation).toHaveBeenCalledOnce();
  });

  it('reconciles a remote echo without creating or sending an outbox operation', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const delta = {
      collection: 'eventos',
      entityId: 'ev_remote',
      record: { opId: 'op_remote' },
    };

    await subscribed.handlers.onDelta(delta);

    expect(bootstrap.reconcileRemoteDelta).toHaveBeenCalledWith(delta, {
      uid: UID,
      generationId: GENERATION,
    });
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    expect(local.markLocalOperationConflict).not.toHaveBeenCalled();
  });

  it('skips an unchanged baseline record without rewriting local state', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.isRemoteRecordCurrent.mockResolvedValue(true);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const delta = {
      collection: 'eventos',
      entityId: 'ev_baseline',
      baseline: true,
      record: { opId: 'op_baseline' },
    };

    await subscribed.handlers.onDelta(delta);

    expect(local.isRemoteRecordCurrent).toHaveBeenCalledWith({
      uid: UID,
      generationId: GENERATION,
      record: delta.record,
    });
    expect(bootstrap.reconcileRemoteDelta).not.toHaveBeenCalled();
  });

  it('applies a baseline record that is missing or outdated locally', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.isRemoteRecordCurrent.mockResolvedValue(false);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const delta = {
      collection: 'eventos',
      entityId: 'ev_baseline',
      baseline: true,
      record: { opId: 'op_baseline' },
    };

    await subscribed.handlers.onDelta(delta);

    expect(bootstrap.reconcileRemoteDelta).toHaveBeenCalledWith(delta, {
      uid: UID,
      generationId: GENERATION,
    });
  });

  it('publishes a queued Reta Final revision through the logical publisher', async () => {
    const publish = operation({
      opId: 'rfpub_1',
      entityKey: 'meta:retaFinalRevision',
      entityType: 'meta',
      entityId: 'retaFinalRevision',
      collection: 'meta',
      kind: 'reta-final-publish',
      data: {
        planId: 'plan', baseRevision: 0, revision: 1, opId: 'rfpub_1',
        blocks: [], metadata: {},
      },
    });
    persistentQueue([publish]);
    retaFinal.publishPlanRevision.mockResolvedValue({
      status: 'published', planId: 'plan', revision: 1,
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    expect(retaFinal.publishPlanRevision).toHaveBeenCalledWith(publish.data);
    expect(local.completePlanPublish).toHaveBeenCalledWith(
      'rfpub_1',
      expect.objectContaining({ status: 'published', revision: 1 }),
    );
  });

  it('applies a published plan pointer without reconciling staging records into state', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [] }, verified: true,
    });
    remote.fetchPlanRevision.mockResolvedValue({
      pointer: { entityId: 'retaFinalRevision' },
      records: [{ entityId: 'retaFinalRevision' }],
    });
    retaFinal.resolveVisiblePlanRevision.mockReturnValue({
      planId: 'plan', revision: 1, blocks: [],
      metadata: { plan: { retaFinal: { blocos: [] } } },
    });
    retaFinal.applyPlanRevisionToState.mockImplementation(state => state);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'meta',
      entityId: 'retaFinalRevision',
      record: {},
      baseline: false,
    });

    expect(remote.fetchPlanRevision).toHaveBeenCalledWith(UID, GENERATION);
    expect(local.applyPublishedPlanRevision).toHaveBeenCalledWith(expect.objectContaining({
      uid: UID,
      generationId: GENERATION,
      expectedState: { eventos: [] },
    }));
  });

  it('retries a plan application when a concurrent local save changes the cache', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [], planejamento: { planId: 'plan', revision: 0 } },
      verified: true,
    });
    remote.fetchPlanRevision.mockResolvedValue({
      pointer: { entityId: 'retaFinalRevision' },
      records: [{ entityId: 'retaFinalRevision' }],
    });
    retaFinal.resolveVisiblePlanRevision.mockReturnValue({
      planId: 'plan', revision: 1, blocks: [], metadata: { plan: {} },
    });
    local.applyPublishedPlanRevision
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'meta',
      entityId: 'retaFinalRevision',
      record: { data: JSON.stringify({ data: { planId: 'plan', revision: 1 } }) },
      baseline: false,
    });
    await vi.advanceTimersByTimeAsync(1_250);

    expect(local.applyPublishedPlanRevision).toHaveBeenCalledTimes(2);
    expect(store.setState).toHaveBeenCalledOnce();
  });

  it('does not reset the plan retry counter while a retry remains scheduled', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [], planejamento: { planId: 'plan', revision: 0 } },
      verified: true,
    });
    remote.fetchPlanRevision.mockResolvedValue({
      pointer: { entityId: 'retaFinalRevision' },
      records: [{ entityId: 'retaFinalRevision' }],
    });
    retaFinal.resolveVisiblePlanRevision.mockReturnValue({
      planId: 'plan', revision: 1, blocks: [], metadata: { plan: {} },
    });
    local.applyPublishedPlanRevision.mockResolvedValue(false);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const pointerDelta = {
      collection: 'meta',
      entityId: 'retaFinalRevision',
      record: { data: JSON.stringify({ data: { planId: 'plan', revision: 1 } }) },
      baseline: false,
    };

    await subscribed.handlers.onDelta(pointerDelta);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(local.applyPublishedPlanRevision).toHaveBeenCalledTimes(2);
    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'unrelated', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(1_900);
    expect(local.applyPublishedPlanRevision).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(local.applyPublishedPlanRevision).toHaveBeenCalledTimes(3);
  });

  it('ignores a repeated plan pointer already reflected in local state', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: {
        eventos: [],
        planejamento: { planId: 'plan', revision: 1 },
      },
      verified: true,
    });
    remote.fetchPlanRevision.mockResolvedValue({
      pointer: { entityId: 'retaFinalRevision' },
      records: [{ entityId: 'retaFinalRevision' }],
    });
    retaFinal.resolveVisiblePlanRevision.mockReturnValue({
      planId: 'plan', revision: 1, blocks: [], metadata: { plan: {} },
    });
    store.state = {
      eventos: [],
      planejamento: { planId: 'plan', revision: 1 },
    };
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'meta',
      entityId: 'retaFinalRevision',
      record: {
        data: JSON.stringify({
          key: 'meta:retaFinalRevision',
          entityId: 'retaFinalRevision',
          data: { planId: 'plan', revision: 1 },
        }),
      },
      baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(remote.fetchPlanRevision).not.toHaveBeenCalled();
    expect(local.applyPublishedPlanRevision).not.toHaveBeenCalled();
    expect(store.setState).not.toHaveBeenCalled();
  });

  it('refreshes memory when another tab already applied the repeated plan pointer to cache', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: {
        eventos: [],
        planejamento: { planId: 'plan', revision: 1 },
      },
      verified: true,
    });
    store.state = {
      eventos: [],
      planejamento: { planId: 'plan', revision: 0 },
    };
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'meta',
      entityId: 'retaFinalRevision',
      record: {
        data: JSON.stringify({
          key: 'meta:retaFinalRevision',
          entityId: 'retaFinalRevision',
          data: { planId: 'plan', revision: 1 },
        }),
      },
      baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(remote.fetchPlanRevision).not.toHaveBeenCalled();
    expect(store.setState).toHaveBeenCalledOnce();
    expect(store.setState.mock.calls[0][0].planejamento.revision).toBe(1);
  });

  it('coalesces a burst of deltas into one UI refresh', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [] }, verified: true,
    });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    await subscribed.handlers.onDelta({ collection: 'retaFinalBlocos', entityId: 'b1', record: {} });
    await subscribed.handlers.onDelta({ collection: 'retaFinalBlocos', entityId: 'b2', record: {} });
    await vi.advanceTimersByTimeAsync(200);
    expect(store.setState).toHaveBeenCalledTimes(1);
  });

  it('does not rebuild the UI for a delta already reflected in local state', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    store.state = { eventos: [] };
    bootstrap.reconcileRemoteDelta.mockResolvedValue({
      applied: false,
      reason: 'already-current',
    });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const render = vi.fn();
    document.addEventListener('app:renderCurrentView', render);

    await subscribed.handlers.onDelta({
      collection: 'eventos',
      entityId: 'ev_already_current',
      record: { opId: 'op_already_current' },
      baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(store.setState).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    document.removeEventListener('app:renderCurrentView', render);
  });

  it('refreshes from shared IndexedDB when another tab leaves an own-echo pending', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_tab_b', titulo: 'Salvo pela aba B' }] },
      verified: true,
    });
    store.state = { eventos: [{ id: 'ev_tab_b', titulo: 'Aba B' }] };
    bootstrap.reconcileRemoteDelta.mockResolvedValue({ applied: false, reason: 'pending' });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_tab_b', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(store.setState).toHaveBeenCalledOnce();
    expect(store.setState.mock.calls[0][0].eventos[0].titulo).toBe('Salvo pela aba B');
  });

  it('does not render a pending delta when shared IndexedDB already matches memory', async () => {
    const current = { eventos: [{ id: 'ev_same_tab', titulo: 'Igual' }] };
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({ state: current, verified: true });
    store.state = structuredClone(current);
    bootstrap.reconcileRemoteDelta.mockResolvedValue({ applied: false, reason: 'pending' });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const render = vi.fn();
    document.addEventListener('app:renderCurrentView', render);

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_same_tab', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(store.setState).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    document.removeEventListener('app:renderCurrentView', render);
  });

  it('defers an in-memory refresh until the active editing surface is closed', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_remote', titulo: 'Remoto' }] }, verified: true,
    });
    let modalOpen = true;
    vi.spyOn(document, 'querySelector').mockImplementation(selector =>
      selector === '.modal-overlay.open' && modalOpen ? { id: 'modal-event' } : null
    );
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_remote', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(store.setState).not.toHaveBeenCalled();
    modalOpen = false;
    document.dispatchEvent(new CustomEvent('app:modalClosed', {
      detail: { modalId: 'modal-event' },
    }));
    await vi.advanceTimersByTimeAsync(250);

    expect(store.setState).toHaveBeenCalledOnce();
    expect(store.setState.mock.calls[0][0].eventos[0].titulo).toBe('Remoto');
  });

  it('persists a form save before flushing a deferred remote refresh', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_remote', titulo: 'Remoto' }] }, verified: true,
    });
    let modalOpen = true;
    vi.spyOn(document, 'querySelector').mockImplementation(selector =>
      selector === '.modal-overlay.open' && modalOpen ? { id: 'modal-event' } : null
    );
    const order = [];
    store.saveTimeout = 1;
    store.saveStateToDB = vi.fn(async () => {
      order.push('save');
      store.saveTimeout = null;
    });
    store.setState.mockImplementation(() => order.push('setState'));
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_remote', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);
    modalOpen = false;
    document.dispatchEvent(new CustomEvent('app:modalClosed'));
    await vi.advanceTimersByTimeAsync(250);

    expect(order).toEqual(['save', 'setState']);
  });

  it('defers the refresh when an editor opens while the cache read is pending', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    let releaseRead;
    local.readLocalGeneration.mockImplementationOnce(() => new Promise(resolve => {
      releaseRead = resolve;
    }));
    let modalOpen = false;
    vi.spyOn(document, 'querySelector').mockImplementation(selector =>
      selector === '.modal-overlay.open' && modalOpen ? { id: 'modal-event' } : null
    );
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_late_editor', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(150);
    modalOpen = true;
    releaseRead({ state: { eventos: [{ id: 'ev_late_editor' }] }, verified: true });
    await flushWorkerPromises();

    expect(store.setState).not.toHaveBeenCalled();
    modalOpen = false;
    document.dispatchEvent(new CustomEvent('app:modalClosed'));
    await vi.advanceTimersByTimeAsync(250);

    expect(store.setState).toHaveBeenCalledOnce();
  });

  it('defers a cached refresh when a local save starts during the cache read', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    let releaseRead;
    local.readLocalGeneration.mockImplementationOnce(() => new Promise(resolve => {
      releaseRead = resolve;
    }));
    store.state = { eventos: [{ id: 'ev_local_edit' }] };
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_during_read', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    // A local mutation schedules its save while the cache read is in flight.
    store.saveTimeout = 1;
    store.saveStateToDB = vi.fn(async () => {
      store.saveTimeout = null;
      local.readLocalGeneration.mockResolvedValueOnce({
        state: { eventos: [{ id: 'ev_local_edit' }] }, verified: true,
      });
    });
    releaseRead({ state: { eventos: [] }, verified: true });
    await flushWorkerPromises();

    expect(store.setState).not.toHaveBeenCalled();
    expect(store.saveStateToDB).toHaveBeenCalledOnce();

    const renders = vi.fn();
    const onRender = () => renders();
    document.addEventListener('app:renderCurrentView', onRender);
    document.dispatchEvent(new CustomEvent('app:modalClosed'));
    await vi.advanceTimersByTimeAsync(250);

    expect(store.setState).not.toHaveBeenCalled();
    expect(renders).toHaveBeenCalledOnce();
    expect(store.state.eventos).toEqual([{ id: 'ev_local_edit' }]);
    document.removeEventListener('app:renderCurrentView', onRender);
  });

  it('reapplies the deferred background render when cache and memory are already equal', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_render_deferred' }] }, verified: true,
    });
    store.state = { eventos: [] };
    store.setState.mockImplementation(nextState => { store.state = nextState; });
    const renders = vi.fn();
    const onRender = () => {
      renders();
      document.dispatchEvent(new CustomEvent('app:backgroundRenderDeferred'));
    };
    document.addEventListener('app:renderCurrentView', onRender);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_render_deferred', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(store.setState).toHaveBeenCalledOnce();
    expect(renders).toHaveBeenCalledOnce();

    document.dispatchEvent(new globalThis.FocusEvent('focusout'));
    await vi.advanceTimersByTimeAsync(200);

    expect(store.setState).toHaveBeenCalledOnce();
    expect(renders).toHaveBeenCalledTimes(2);
    document.removeEventListener('app:renderCurrentView', onRender);
  });

  it('retries a deferred refresh when the editing surface closes without an event', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_retry_deferred' }] }, verified: true,
    });
    let modalOpen = true;
    vi.spyOn(document, 'querySelector').mockImplementation(selector =>
      selector === '.modal-overlay.open' && modalOpen ? { id: 'modal-event' } : null
    );
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_retry_deferred', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(store.setState).not.toHaveBeenCalled();

    modalOpen = false;
    await vi.advanceTimersByTimeAsync(1_200);

    expect(store.setState).toHaveBeenCalledOnce();
  });

  it('preserves local timers when applying an unrelated remote delta', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: {
        eventos: [{ id: 'ev_1', titulo: 'Remoto' }],
        cronoLivre: { tempoAcumulado: 12 },
        config: { tema: 'claro' },
      },
      verified: true,
    });
    store.state = {
      eventos: [{ id: 'ev_1', titulo: 'Local', _timerStart: 1234 }],
      cronoLivre: { tempoAcumulado: 12, _timerStart: 5678 },
      config: { tema: 'escuro', firestoreSync: { mode: 'native' }, localBackupAt: 'now' },
    };
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await subscribed.handlers.onDelta({
      collection: 'eventos',
      entityId: 'ev_1',
      record: { opId: 'op_elapsed_timer' },
      baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    const appliedState = store.setState.mock.calls.at(-1)[0];
    expect(appliedState.eventos[0]).toMatchObject({
      id: 'ev_1',
      titulo: 'Remoto',
      _timerStart: 1234,
    });
    expect(appliedState.cronoLivre).toEqual({ tempoAcumulado: 12, _timerStart: 5678 });
    expect(appliedState.config).toMatchObject({
      tema: 'claro',
      firestoreSync: { mode: 'native' },
      localBackupAt: 'now',
    });
  });

  it('marks remote background refreshes so the view can preserve live UI state', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    local.readLocalGeneration.mockResolvedValue({
      state: { eventos: [{ id: 'ev_remote' }] }, verified: true,
    });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const renders = [];
    const onRender = (event) => renders.push(event.detail);
    document.addEventListener('app:renderCurrentView', onRender);

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'ev_remote', record: {}, baseline: false,
    });
    await vi.advanceTimersByTimeAsync(200);

    expect(renders.at(-1)).toMatchObject({ background: true, source: 'v1-sync' });
    document.removeEventListener('app:renderCurrentView', onRender);
  });

  it('flushes a debounced local save before applying a non-baseline delta', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    store.saveTimeout = 1;
    store.saveStateToDB = vi.fn(async () => { store.saveTimeout = null; });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const delta = {
      collection: 'eventos',
      entityId: 'ev_remote',
      record: { opId: 'op_remote' },
      baseline: false,
    };

    await subscribed.handlers.onDelta(delta);

    expect(store.saveStateToDB).toHaveBeenCalledOnce();
    expect(bootstrap.reconcileRemoteDelta).toHaveBeenCalledWith(delta, {
      uid: UID,
      generationId: GENERATION,
    });
  });

  it('emits blocked when generation revalidation clears the active context', async () => {
    persistentQueue([operation()]);
    const statuses = [];
    document.addEventListener('app:primarySyncStatus', (event) => {
      statuses.push(event.detail);
    });
    bootstrap.revalidateV1Generation.mockImplementation(async () => {
      local.clearActiveV1Context();
      return { status: 'blocked', reason: 'V1_REMOTE_GENERATION_INVALID' };
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    expect(statuses).toContainEqual(expect.objectContaining({
      status: 'blocked',
      reason: 'V1_REMOTE_GENERATION_INVALID',
    }));
  });

  it('waits while offline and drains automatically after reconnect', async () => {
    const first = operation();
    persistentQueue([first]);
    navigator.onLine = false;
    remote.applyRemoteOperation.mockResolvedValue({
      acknowledged: true,
      receipt: receiptFor(first),
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();

    navigator.onLine = true;
    const onlineHandler = window.addEventListener.mock.calls.find(
      ([event]) => event === 'online',
    )?.[1];
    onlineHandler(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);

    expect(remote.applyRemoteOperation).toHaveBeenCalledOnce();
    expect(local.ackLocalOperation).toHaveBeenCalledOnce();
  });

  it('recovers a durable receipt on retry when ACK failed after the remote commit', async () => {
    const first = operation();
    persistentQueue([first]);
    remote.applyRemoteOperation
      .mockResolvedValueOnce({
        acknowledged: true,
        receipt: receiptFor(first),
      })
      .mockResolvedValueOnce({
        acknowledged: true,
        receipt: receiptFor(first),
      });
    local.ackLocalOperation
      .mockRejectedValueOnce(new Error('ACK storage failed'));

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    expect(local.ackLocalOperation).toHaveBeenCalledOnce();
    expect(local.markLocalOperationRetry).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(1_000);
    await worker.drainPendingOperations();

    expect(remote.applyRemoteOperation).toHaveBeenCalledTimes(2);
    expect(local.ackLocalOperation).toHaveBeenCalledTimes(2);
  });

  it('keeps an expired Auth operation durable and does not report a false ACK', async () => {
    const first = operation();
    local.getPendingOperations.mockResolvedValue([first]);
    remote.applyRemoteOperation.mockRejectedValue(Object.assign(
      new Error('expired'),
      { code: 'V1_REMOTE_AUTH_REQUIRED' },
    ));

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    expect(local.ackLocalOperation).not.toHaveBeenCalled();
    expect(local.markLocalOperationRetry).toHaveBeenCalledWith(
      first.opId,
      expect.objectContaining({ reason: 'V1_REMOTE_AUTH_REQUIRED' }),
    );
    expect(remote.applyRemoteOperation).toHaveBeenCalledOnce();
  });

  it('detaches an unauthenticated listener until the same UID signs in again', async () => {
    const queue = persistentQueue();
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const old = subscribed;
    old.handlers.onError({ code: 'V1_REMOTE_AUTH_REQUIRED' });
    queue.set([operation()]);
    await vi.advanceTimersByTimeAsync(6000);
    await worker.drainPendingOperations();
    expect(old.stop).toHaveBeenCalledOnce();
    expect(remote.subscribeGeneration).toHaveBeenCalledOnce();
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    await worker.resumeV1SyncForUser('other');
    remote.applyRemoteOperation.mockResolvedValue({ acknowledged: true, receipt: receiptFor(operation()) });
    await worker.resumeV1SyncForUser(UID);
    await old.handlers.onDelta({});
    expect(bootstrap.reconcileRemoteDelta).not.toHaveBeenCalled();
    expect(remote.subscribeGeneration).toHaveBeenCalledTimes(2);
    expect(local.ackLocalOperation).toHaveBeenCalledOnce();
  });

  it('backs off repeated listener failures instead of reconnecting every second', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    expect(remote.subscribeGeneration).toHaveBeenCalledOnce();

    subscribed.handlers.onError(new Error('listener unavailable'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(remote.subscribeGeneration).toHaveBeenCalledTimes(2);

    await subscribed.handlers.onDelta({
      collection: 'eventos', entityId: 'baseline', record: null, baseline: true,
    });
    subscribed.handlers.onError(new Error('listener unavailable'));
    await vi.advanceTimersByTimeAsync(1_900);
    expect(remote.subscribeGeneration).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(remote.subscribeGeneration).toHaveBeenCalledTimes(3);
  });

  it('isolates a conflict to its entity and continues the remaining FIFO operations', async () => {
    const conflicted = operation();
    const healthy = operation({
      opId: 'op_2',
      entityKey: 'evento:ev_2',
      entityId: 'ev_2',
      sequence: 2,
      baseRevision: 2,
      revision: 3,
    });
    const queue = persistentQueue();
    remote.applyRemoteOperation.mockImplementation(async (item) => {
      if (item.opId === conflicted.opId) {
        return {
          acknowledged: false,
          conflict: { code: 'revision', remoteRevision: 4 },
        };
      }
      return { acknowledged: true, receipt: receiptFor(item) };
    });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    queue.set([conflicted, healthy]);
    const result = await worker.drainPendingOperations();

    expect(local.markLocalOperationConflict).toHaveBeenCalledWith(
      conflicted.opId,
      expect.objectContaining({ remoteRevision: 4 }),
    );
    expect(local.ackLocalOperation).toHaveBeenCalledWith(
      healthy.opId,
      expect.any(Object),
    );
    expect(result.conflicts).toBeGreaterThanOrEqual(1);
  });

  it('rebases an independent advanced edit, retries once and acknowledges the new revision', async () => {
    const original = operation({
      baseRevision: 1,
      revision: 2,
      baseRecord: { data: { titulo: 'Base' } },
    });
    const rebased = operation({
      baseRevision: 2,
      revision: 3,
      baseRecord: { data: { titulo: 'Remote title' } },
    });
    const queue = persistentQueue([original]);
    local.mergeLocalOperationWithRemote.mockImplementation(async () => {
      queue.set([rebased]);
      return { merged: true, operation: rebased };
    });
    remote.applyRemoteOperation
      .mockResolvedValueOnce({
        acknowledged: false,
        conflict: { code: 'revision', remoteRevision: 2, remoteRecord: { revision: 2 } },
      })
      .mockResolvedValueOnce({
        acknowledged: true,
        receipt: receiptFor(rebased),
      });

    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    await worker.drainPendingOperations();

    expect(local.mergeLocalOperationWithRemote).toHaveBeenCalledWith(
      original.opId,
      expect.objectContaining({ remoteRevision: 2 }),
    );
    expect(local.ackLocalOperation).toHaveBeenCalledWith(
      original.opId,
      expect.objectContaining({ baseRevision: 2, revision: 3 }),
    );
    expect(local.markLocalOperationConflict).not.toHaveBeenCalled();
    expect(remote.applyRemoteOperation).toHaveBeenCalledTimes(2);
    expect(queue.get()).toEqual([]);
  });

  it('removes all old listeners and ignores late callbacks after a UID switch', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    const oldSubscription = subscribed;
    const oldHandler = document.addEventListener.mock.calls.find(
      ([event]) => event === 'stateSaved',
    )?.[1];

    await worker.startV1Sync({ uid: 'uid_other', generationId: 'gen_other' });
    if (oldHandler) oldHandler(new CustomEvent('stateSaved'));

    expect(oldSubscription.stop).toHaveBeenCalledOnce();
    expect(local.clearActiveV1Context).toHaveBeenCalled();
    expect(document.removeEventListener).toHaveBeenCalledWith('stateSaved', oldHandler);
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
  });

  it('does not send from a non-leader tab when an exclusive scan is already running', async () => {
    const first = operation();
    persistentQueue();
    remote.applyRemoteOperation.mockResolvedValue({
      acknowledged: true,
      receipt: receiptFor(first),
    });
    let releaseApply;
    const applyGate = new Promise((resolve) => { releaseApply = resolve; });
    remote.applyRemoteOperation.mockImplementation(async () => {
      await applyGate;
      return { acknowledged: true, receipt: receiptFor(first) };
    });
    let held = false;
    navigator.locks = {
      request: vi.fn(async (_name, options, callback) => {
        expect(options).toEqual({ ifAvailable: true });
        if (held) return callback(null);
        held = true;
        try {
          return await callback({ name: 'leader' });
        } finally {
          held = false;
        }
      }),
    };

    const leaderWorker = worker;
    const leaderLocal = local;
    const leaderRemote = remote;
    const leaderQueue = persistentQueue([first]);
    const leaderRun = leaderWorker.startV1Sync({ uid: UID, generationId: GENERATION });
    await flushWorkerPromises();

    await loadWorker();
    persistentQueue([operation({ opId: 'op_other', sequence: 2 })]);
    const followerRun = worker.startV1Sync({ uid: UID, generationId: GENERATION });
    await flushWorkerPromises();

    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    releaseApply();
    await leaderRun;
    await followerRun;

    expect(leaderRemote.applyRemoteOperation).toHaveBeenCalledTimes(1);
    expect(leaderQueue.get()).toEqual([]);
    leaderWorker.stopV1Sync();
    expect(leaderLocal.ackLocalOperation).toHaveBeenCalledOnce();
  });

  it('wakes at the earliest persisted retry, continues a full batch and cancels on stop', async () => {
    const later = new Date(Date.now() + 5000).toISOString();
    const earlier = new Date(Date.now() + 2000).toISOString();
    const items = Array.from({ length: 28 }, (_, i) => operation({
      opId: `op_${i}`, entityKey: `evento:${i}`, sequence: i, nextAttemptAt: i ? earlier : later,
    }));
    persistentQueue(items);
    remote.applyRemoteOperation.mockImplementation(async item => ({ acknowledged: true, receipt: receiptFor(item) }));
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    await vi.advanceTimersByTimeAsync(1999);
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(remote.applyRemoteOperation).toHaveBeenCalledTimes(27);
    worker.stopV1Sync();
    await vi.advanceTimersByTimeAsync(10000);
    expect(remote.applyRemoteOperation).toHaveBeenCalledTimes(27);
  });

  it('retries a busy lease automatically', async () => {
    persistentQueue([operation()]);
    local.acquireV1WorkerLease.mockResolvedValueOnce(null);
    remote.applyRemoteOperation.mockResolvedValue({ acknowledged: true, receipt: receiptFor(operation()) });
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(remote.applyRemoteOperation).toHaveBeenCalledOnce();
  });

  it('returns the exact empty result and never calls remote transport', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });

    await expect(worker.drainPendingOperations()).resolves.toEqual({
      acked: 0,
      pending: 0,
      conflicts: 0,
    });
    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
  });

  it('stays free of outbox and render work for ten simulated idle minutes', async () => {
    local.getPendingOperations.mockResolvedValue([]);
    await worker.startV1Sync({ uid: UID, generationId: GENERATION });
    store.setState.mockClear();
    remote.applyRemoteOperation.mockClear();
    const renders = vi.fn();
    document.addEventListener('app:renderCurrentView', renders);

    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(remote.applyRemoteOperation).not.toHaveBeenCalled();
    expect(store.setState).not.toHaveBeenCalled();
    expect(renders).not.toHaveBeenCalled();
    document.removeEventListener('app:renderCurrentView', renders);
  });
});
