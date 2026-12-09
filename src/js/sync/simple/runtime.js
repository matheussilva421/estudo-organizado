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

export const SIMPLE_KINDS = Object.freeze([
  'editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones',
]);

function emitStatus(onStatus, projection, extra = {}) {
  if (typeof onStatus !== 'function' || !projection) return;
  const completeness = getCompleteness(projection);
  const pending = projection.expectedKinds.some(kind =>
    projection.pendingByKind?.[kind] === true);
  const errors = projection.expectedKinds.some(kind =>
    projection.errorsByKind?.[kind] === true);
  const status = deriveSimpleStatus({
    completeness,
    localDurable: true,
    pendingWrites: pending,
    blockingError: errors ? { type: 'simple-listener' } : null,
    serverConfirmed: completeness.source === 'server' && !pending && !errors,
  });
  onStatus({
    ...status,
    completeness,
    ...extra,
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
  let lastResult = null;
  let activeUid = null;
  let activeEpoch = 0;
  const subscriptions = [];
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
  };

  const attach = async (nextUid, epoch) => {
    if (disposed || nextUid !== activeUid) return;
    disposeSubscriptions();
    repository = createSimpleRepository({
      db: services.db,
      scope: { uid: nextUid, generation: generationId, epoch },
    });
    projection = createProjection({
      scope: { uid: nextUid, generation: generationId },
      expectedKinds: SIMPLE_KINDS,
      baseline,
    });
    if (baseline?.complete === true) projection = { ...projection, baselineProof: true };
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
          try { applyState(projectionToState(projection, getState())); }
          catch (error) { onError?.(error); }
        }
        emitStatus(onStatus, projection);
      }));
    }
    bridgeDispose = installActionBridgeForHarness(createActionBridge({
      scope: { uid: nextUid, generation: generationId },
      getState,
      getProjection: () => projection,
      repository,
      onResult: result => {
        lastResult = result;
        emitStatus(onStatus, projection, { result });
      },
    }));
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
    session = openSimpleSession({ services, scope, mode: 'simple' });
    if (scope.uid) await attach(scope.uid, scope.epoch);
  } catch (error) {
    disposed = true;
    throw error;
  }

  return {
    session,
    get repository() { return repository; },
    get projection() { return projection; },
    toState(localState) { return projection ? projectionToState(projection, localState) : localState; },
    get lastResult() { return lastResult; },
    get completeness() { return projection ? getCompleteness(projection) : null; },
    ready,
    async dispose() {
      if (disposed) return;
      disposed = true;
      disposeSubscriptions();
      session?.dispose();
    },
  };
}
