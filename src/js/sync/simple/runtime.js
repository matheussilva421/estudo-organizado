import { openSimpleSession } from './session.js?v=8.37';
import { createSimpleRepository } from './repository.js?v=8.37';
import {
  applyDelta,
  createProjection,
  getCompleteness,
  projectionToState,
} from './projection.js?v=8.37';
import { createActionBridge, installActionBridgeForHarness } from './action-bridge.js?v=8.37';
import { deriveSimpleStatus } from './status.js';
import { discoverLegacyReturn, preserveLegacyReturn } from './legacy-recovery.js';

export const SIMPLE_KINDS = Object.freeze([
  'editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones',
]);

function emitStatus(onStatus, projection, extra = {}) {
  if (typeof onStatus !== 'function' || !projection) return;
  const completeness = getCompleteness(projection);
  const drafts = Array.isArray(extra.recoveryDrafts) ? extra.recoveryDrafts : [];
  const result = extra.result || null;
  const resultStatus = result?.status;
  const pending = projection.expectedKinds.some(kind =>
    projection.pendingByKind?.[kind] === true);
  const errors = projection.expectedKinds.some(kind =>
    projection.errorsByKind?.[kind] === true);
  const blockingError = errors ? { type: 'simple-listener' }
    : ['rejected', 'unknown'].includes(resultStatus)
      ? { type: resultStatus, code: result?.error?.code || resultStatus, message: result?.error?.message || '' }
      : null;
  const conflicts = drafts.length ? { count: drafts.length, unresolved: true } : null;
  const status = deriveSimpleStatus({
    completeness,
    localDurable: true,
    pendingWrites: pending || resultStatus === 'pending',
    blockingError,
    conflicts,
    serverConfirmed: completeness.source === 'server' && !pending && !errors && drafts.length === 0,
  });
  const recoveryDrafts = drafts.map(draft => {
    const source = draft?.command || draft;
    return {
      intentId: String(draft?.intentId || ''),
      action: String(source?.action || 'action'),
      createdAt: draft?.createdAt || null,
      conflicts: Array.isArray(source?.conflicts) ? source.conflicts.map(conflict => ({
        kind: String(conflict?.kind || 'unknown'),
        docId: String(conflict?.docId || ''),
        path: conflict?.path ? String(conflict.path) : null,
        reason: String(conflict?.reason || 'conflict'),
      })) : [],
    };
  }).filter(draft => draft.intentId);
  onStatus({
    ...status,
    completeness,
    ...extra,
    recoveryDrafts,
  });
}

/**
 * Start the same simple runtime used by the isolated candidate. It owns one
 * session, one projection, one repository and the action bridge; it never
 * starts the legacy V1 worker.
 */
export async function startSimpleRuntime({
  services,
  uid,
  generationId,
  getState,
  applyState,
  onStatus,
  onError,
  baseline = null,
  authority = null,
  readyTimeoutMs = 5_000,
} = {}) {
  if (!services?.db) throw new Error('Simple runtime requires the Firebase singleton database.');
  if (typeof getState !== 'function' || typeof applyState !== 'function') {
    throw new TypeError('Simple runtime requires state readers and an applyState callback.');
  }
  let disposed = false;
  let repository = null;
  let projection = null;
  let session = null;
  let bridgeDispose = null;
  let actionBridge = null;
  let projectionNeedsApply = false;
  let lastResult = null;
  let recoveryDrafts = [];
  let legacyRecoveryPlan = null;
  let legacyRecoveryPromise = null;
  let activeUid = null;
  let activeEpoch = 0;
  const subscriptions = [];
  const setOnline = () => { scope.online = globalThis.navigator?.onLine !== false; };
  const refreshRecoveryDrafts = async (result = lastResult) => {
    if (!repository) return [];
    let drafts = recoveryDrafts;
    try { drafts = await repository.listRecoveryDrafts(); } catch { /* keep last durable view */ }
    if (disposed || !projection) return drafts;
    recoveryDrafts = Array.isArray(drafts) ? drafts : [];
    emitStatus(onStatus, projection, { recoveryDrafts, ...(result ? { result } : {}) });
    return recoveryDrafts;
  };
  globalThis.addEventListener?.('online', setOnline);
  globalThis.addEventListener?.('offline', setOnline);
  const scope = {
    generation: generationId,
    online: globalThis.navigator?.onLine !== false,
    onIdentityChange({ uid: nextUid, epoch }) {
      if (activeUid && nextUid && nextUid !== activeUid) {
        // The app validates authority again before starting a new runtime. Never
        // attach a different account to the departing account's generation.
        disposed = true;
        disposeSubscriptions();
        session?.dispose();
        return;
      }
      activeUid = nextUid;
      activeEpoch = epoch;
      if (nextUid) void attach(nextUid, epoch);
    },
  };

  const disposeSubscriptions = () => {
    for (const unsubscribe of subscriptions.splice(0)) {
      try { unsubscribe(); } catch { /* one failed listener must not retain others */ }
    }
    bridgeDispose?.();
    bridgeDispose = null;
    actionBridge = null;
    projectionNeedsApply = false;
  };

  const attach = async (nextUid, epoch) => {
    if (disposed || nextUid !== activeUid) return;
    disposeSubscriptions();
    repository = createSimpleRepository({
      db: services.db,
      scope: { uid: nextUid, generation: generationId, epoch },
    });
    recoveryDrafts = [];
    projection = createProjection({
      scope: { uid: nextUid, generation: generationId },
      expectedKinds: SIMPLE_KINDS,
      baseline,
    });
    if (baseline?.complete === true) projection = { ...projection, baselineProof: true };
    const applyCurrentProjection = () => {
      if (disposed || !projection || (actionBridge?.hasPending?.() === true)) return false;
      projectionNeedsApply = false;
      try {
        applyState(projectionToState(projection, getState()));
        return true;
      } catch (error) {
        onError?.(error);
        return false;
      }
    };
    const flushProjection = () => {
      if (projectionNeedsApply) applyCurrentProjection();
    };
    for (const kind of SIMPLE_KINDS) {
      subscriptions.push(repository.subscribe(kind, delta => {
        if (disposed || nextUid !== activeUid) return;
        const previousServerSeen = projection.serverSeen;
        const previousBaselineProof = projection.baselineProof;
        const result = applyDelta(projection, delta);
        projection = result.projection;
        const knowledgeChanged = previousBaselineProof !== projection.baselineProof ||
          SIMPLE_KINDS.some(expectedKind =>
            previousServerSeen[expectedKind] !== projection.serverSeen[expectedKind]);
        if (result.changedKinds.length > 0 || knowledgeChanged) {
          if (!applyCurrentProjection()) projectionNeedsApply = true;
        }
        emitStatus(onStatus, projection, { recoveryDrafts });
        if (getCompleteness(projection).source === 'server') void scanLegacyReturn();
      }));
    }
    actionBridge = createActionBridge({
      scope: { uid: nextUid, generation: generationId },
      getState,
      getProjection: () => projection,
      repository,
      onIdle: flushProjection,
      onResult: result => {
        lastResult = result;
        void refreshRecoveryDrafts(result);
      },
    });
    bridgeDispose = installActionBridgeForHarness(actionBridge);
    void refreshRecoveryDrafts();
  };

  const scanLegacyReturn = () => {
    if (legacyRecoveryPromise) return legacyRecoveryPromise;
    if (disposed || !repository || !projection ||
      getCompleteness(projection).source !== 'server') return Promise.resolve(null);
    legacyRecoveryPromise = (async () => {
      try {
        const plan = await discoverLegacyReturn({
          uid: activeUid, generation: generationId, projection,
        });
        if (!plan || disposed) {
          legacyRecoveryPromise = null;
          return null;
        }
        legacyRecoveryPlan = plan;
        const preserved = await preserveLegacyReturn({ repository, plan });
        if (preserved.preserved > 0) {
          lastResult = { status: 'conflict', recoverable: true,
            legacyReturn: true, preserved: preserved.preserved };
          await refreshRecoveryDrafts(lastResult);
        }
        return plan;
      } catch (error) {
        // Legacy recovery is best-effort and never blocks the simple runtime.
        onError?.(error);
        return null;
      }
    })();
    return legacyRecoveryPromise;
  };

  const ready = new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (disposed) return reject(new Error('Simple runtime was disposed before readiness.'));
      if (projection && getCompleteness(projection).complete) return resolve(projection);
      if (Date.now() - started >= readyTimeoutMs) {
        return reject(new Error('Simple runtime did not receive complete snapshots.'));
      }
      setTimeout(check, 25);
    };
    check();
  });

  try {
    session = openSimpleSession({ services, scope, mode: 'simple', authority });
    if (scope.uid) await attach(scope.uid, scope.epoch);
  } catch (error) {
    disposed = true;
    throw error;
  }

  void ready.then(() => scanLegacyReturn()).catch(() => {});

  return {
    session,
    get repository() { return repository; },
    get projection() { return projection; },
    toState(localState) { return projection ? projectionToState(projection, localState) : localState; },
    get lastResult() { return lastResult; },
    get legacyRecovery() { return legacyRecoveryPlan; },
    refreshRecoveryDrafts,
    async discardRecoveryDraft(intentId) {
      if (!repository) throw new Error('O ambiente de sincronização ainda não está pronto.');
      const result = await repository.discardRecoveryDraft(intentId);
      lastResult = null;
      await refreshRecoveryDrafts(null);
      return result;
    },
    scanLegacyReturn,
    get completeness() { return projection ? getCompleteness(projection) : null; },
    ready,
    async dispose() {
      if (disposed) return;
      disposed = true;
      disposeSubscriptions();
      globalThis.removeEventListener?.('online', setOnline);
      globalThis.removeEventListener?.('offline', setOnline);
      session?.dispose();
    },
  };
}
