import {
  ackLocalOperation,
  applyPublishedPlanRevision,
  acquireV1WorkerLease,
  claimLocalOperation,
  claimLocalOperationGroup,
  claimLocalOperationPair,
  clearActiveV1Context,
  completePlanPublish,
  getActiveV1Context,
  getPendingOperations,
  isRemoteRecordCurrent,
  markLocalOperationConflict,
  markLocalOperationRetry,
  mergeLocalOperationWithRemote,
  readLocalGeneration,
  releaseV1WorkerLease,
  renewV1WorkerLease,
  setActiveV1Context,
} from './local.js';
import { applyRemoteOperation, applyRemoteOperationGroup, applyRemoteOperationPair, fetchPlanRevision, subscribeGeneration } from './remote.js';
import {
  applyPlanRevisionToState,
  publishPlanRevision,
  resolveVisiblePlanRevision,
} from './reta-final.js';
import {
  isV1AuthFailure,
  reconcileRemoteDelta,
  revalidateV1Generation,
} from './bootstrap.js';
import { preserveLocalOperationalState } from './backup-codec.js';
import { isRateLimitError, RATE_LIMITED, rateLimitKey, readPersistedRateLimit, readRetryAfter } from './rate-limit.js';
import { hasOpenModalOrEditableFocus } from '../../app/interaction-state.js?v=8.37';
import { stableStringify } from '../../store/normalize-state.js?v=8.37';

const BATCH_LIMIT = 25;
const EVENT_DEBOUNCE_MS = 75;
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 5 * 60_000;
const LEASE_TTL_MS = 30_000;
const STOPPING_CODES = new Set([
  'V1_REMOTE_AUTH_REQUIRED',
  'V1_REMOTE_UID_MISMATCH',
  'V1_REMOTE_PERMISSION_DENIED',
  'V1_REMOTE_GENERATION_INVALID',
  'V1_REMOTE_GENERATION_INACTIVE',
  'V1_REMOTE_OFFLINE',
  'V1_REMOTE_UNAVAILABLE',
  'V1_REMOTE_TIMEOUT',
]);
const CONFLICT_CODES = new Set([
  'V1_REMOTE_INVALID_OPERATION',
  'V1_REMOTE_OP_CONFLICT',
]);
const DEFAULT_REMOTE_API = Object.freeze({
  applyRemoteOperation,
  applyRemoteOperationPair,
  applyRemoteOperationGroup,
  fetchPlanRevision,
  subscribeGeneration,
});

let runtime = null;
let epoch = 0;
let inFlight = null;

function emptyResult() {
  return { acked: 0, pending: 0, conflicts: 0 };
}

function contextKey(uid, generationId) {
  return JSON.stringify([uid, generationId]);
}

function ownerId() {
  const random = globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `v1_worker_${random.replaceAll('-', '').slice(0, 40)}`;
}

function isOnline() {
  return globalThis.navigator?.onLine !== false;
}

function isActive(entry = runtime) {
  if (!entry || entry !== runtime || entry.stopping || entry.authPaused) return false;
  const active = getActiveV1Context();
  return active?.uid === entry.uid && active.generationId === entry.generationId;
}

function emitStatus(entry, status, detail = {}) {
  if (!entry || entry !== runtime || typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
    detail: {
      mode: 'v1',
      status,
      uid: entry.uid,
      generationId: entry.generationId,
      ...detail,
    },
  }));
}

function clearTimer(entry, field) {
  if (entry?.[field] === null || entry?.[field] === undefined) return;
  clearTimeout(entry[field]);
  entry[field] = null;
}

function retryDelay(attempts) {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** Math.max(0, attempts - 1)));
}

function openRateLimit(entry, error, retryAt = readRetryAfter(error)) {
  if (!isRateLimitError(error)) return false;
  const previous = readRateLimit(entry);
  const attempts = (previous?.attempts ?? 0) + 1;
  const delay = Math.min(30 * 60_000, 60_000 * 2 ** (attempts - 1));
  entry.rateLimit = { attempts, until: Math.max(Date.now() + delay * (1 + Math.random() * 0.25), retryAt ?? 0) };
  try { localStorage.setItem(rateLimitKey(entry), JSON.stringify(entry.rateLimit)); } catch { /* storage unavailable */ }
  return true;
}

function readRateLimit(entry) {
  return readPersistedRateLimit(entry) ?? entry.rateLimit;
}

function clearRateLimit(entry) {
  entry.rateLimit = null;
  try { localStorage.removeItem(rateLimitKey(entry)); } catch { /* storage unavailable */ }
}

function scheduleRetry(entry, retryAt) {
  if (!isActive(entry) || !Number.isFinite(retryAt)) return;
  const delay = Math.max(0, Math.min(RETRY_MAX_MS, retryAt - Date.now()));
  clearTimer(entry, 'retryTimer');
  entry.retryTimer = setTimeout(() => {
    entry.retryTimer = null;
    if (isActive(entry)) fireDrain(entry, 'retry');
  }, delay);
}

function fireDrain(entry, reason) {
  void triggerDrain(entry, reason).catch((error) => {
    emitStatus(entry, 'error', {
      reason: error?.code || 'V1_SYNC_FAILED',
      error: error?.message || null,
    });
  });
}

async function pendingCount(entry) {
  if (!isActive(entry)) return 0;
  try {
    return (await getPendingOperations(entry.uid, entry.generationId)).length;
  } catch {
    return 0;
  }
}

function conflictFrom(error, outcome) {
  if (outcome?.conflict) return outcome.conflict;
  return {
    code: error?.code || 'invalid-operation',
    remoteRevision: null,
    remoteDeleted: false,
    remoteRecord: null,
  };
}

async function retryOperation(operation, reason) {
  const attempts = (Number(operation.attempts) || 0) + 1;
  const nextAttemptAt = new Date(Date.now() + retryDelay(attempts)).toISOString();
  await markLocalOperationRetry(operation.opId, {
    reason,
    nextAttemptAt,
    attempts,
  });

}

async function conflictOperation(entry, operation, conflict) {
  let merged = null;
  try {
    merged = await mergeLocalOperationWithRemote(operation.opId, conflict);
  } catch {
    merged = { merged: false };
  }
  if (merged?.merged === true) {
    emitStatus(entry, 'syncing', {
      reason: 'independent-fields-merged',
      entityId: operation.entityId,
      entityType: operation.entityType,
      revision: merged.operation?.revision,
    });
    return true;
  }
  await markLocalOperationConflict(operation.opId, conflict);
  emitStatus(entry, 'conflict-paused', {
    reason: conflict.code || 'conflict',
    entityId: operation.entityId,
    entityType: operation.entityType,
  });
  return false;
}

async function refreshFromCachedState(entry) {
  if (!isActive(entry)) return;
  if (hasOpenModalOrEditableFocus()) {
    entry.refreshDeferred = true;
    scheduleDeferredRefresh(entry);
    return;
  }
  try {
    const store = await import('../../store.js?v=8.37');
    if (!isActive(entry)) return;
    let pendingSave = false;
    try {
      pendingSave = Boolean(store.saveTimeout);
    } catch {
      // A partial test double may not expose the save surface.
    }
    if (pendingSave && typeof store.saveStateToDB === 'function') {
      await store.saveStateToDB();
      if (!isActive(entry)) return;
    }
    const { noteV1ChangeBaseline, setState, state } = store;
    const cached = await readLocalGeneration(entry.uid, entry.generationId);
    if (!isActive(entry) || !cached?.state) return;
    if (hasOpenModalOrEditableFocus()) {
      entry.refreshDeferred = true;
      scheduleDeferredRefresh(entry);
      return;
    }
    let savePendingAfterRead = false;
    try {
      savePendingAfterRead = Boolean(store.saveTimeout);
    } catch {
      // A partial test double may not expose the save surface.
    }
    if (savePendingAfterRead) {
      // A local edit scheduled its save while the cache was being read. Do not
      // replace memory with that older snapshot. Persist the current memory
      // first so the retry reads a cache that already contains the edit.
      if (typeof store.saveStateToDB === 'function') {
        try {
          await store.saveStateToDB();
        } catch {
          emitStatus(entry, 'degraded', { reason: 'V1_LOCAL_REFRESH_SAVE_FAILED' });
          return;
        }
        if (!isActive(entry)) return;
      }
      entry.refreshDeferred = true;
      scheduleDeferredRefresh(entry);
      return;
    }
    const nextState = preserveLocalOperationalState(cached.state, state);
    if (stableStringify(nextState) === stableStringify(state)) {
      if (entry.refreshDeferred) {
        // The state was already applied, but the view rejected that background
        // render. Re-emit it now that the interaction has finished.
        entry.refreshDeferred = false;
        entry.deferredRefreshAttempts = 0;
        if (typeof document !== 'undefined') {
          document.dispatchEvent(new CustomEvent('app:renderCurrentView', {
            detail: { background: true, source: 'v1-sync' },
          }));
        }
      }
      return;
    }
    entry.refreshDeferred = false;
    entry.deferredRefreshAttempts = 0;
    setState(nextState);
    noteV1ChangeBaseline(state);
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('app:renderCurrentView', {
        detail: { background: true, source: 'v1-sync' },
      }));
    }
  } catch {
    emitStatus(entry, 'degraded', { reason: 'V1_LOCAL_REFRESH_FAILED' });
  }
}

function scheduleDeltaRefresh(entry) {
  if (!isActive(entry)) return;
  clearTimer(entry, 'refreshTimer');
  entry.refreshTimer = setTimeout(() => {
    entry.refreshTimer = null;
    if (isActive(entry)) void refreshFromCachedState(entry);
  }, EVENT_DEBOUNCE_MS * 2);
}

function scheduleDeferredRefresh(entry) {
  if (!isActive(entry) || !entry.refreshDeferred) return;
  clearTimer(entry, 'deferredRefreshTimer');
  entry.deferredRefreshTimer = setTimeout(() => {
    entry.deferredRefreshTimer = null;
    if (!isActive(entry) || !entry.refreshDeferred) return;
    if (hasOpenModalOrEditableFocus()) {
      entry.deferredRefreshAttempts = (Number(entry.deferredRefreshAttempts) || 0) + 1;
      if (entry.deferredRefreshAttempts <= 5) scheduleDeferredRefresh(entry);
      return;
    }
    entry.deferredRefreshAttempts = 0;
    void refreshFromCachedState(entry);
  }, entry.deferredRefreshAttempts ? retryDelay(entry.deferredRefreshAttempts) : EVENT_DEBOUNCE_MS);
}

function schedulePlanRetry(entry, delta) {
  if (!isActive(entry)) return;
  entry.planAttempts = (Number(entry.planAttempts) || 0) + 1;
  if (entry.planAttempts > 5) {
    emitStatus(entry, 'degraded', { reason: 'V1_PLAN_RECONCILE_RETRY' });
    return;
  }
  clearTimer(entry, 'planRetryTimer');
  entry.planRetryTimer = setTimeout(() => {
    entry.planRetryTimer = null;
    if (isActive(entry)) void handleDelta(entry, delta);
  }, retryDelay(entry.planAttempts));
}

function pointerAlreadyMatchesLocal(record, cachedState) {
  try {
    const item = JSON.parse(record?.data);
    const pointer = item?.data || item;
    return cachedState?.planejamento?.planId === pointer?.planId &&
      cachedState.planejamento.revision === pointer?.revision;
  } catch {
    return false;
  }
}

async function flushPendingLocalSave() {
  const store = await import('../../store.js?v=8.37');
  if (store.saveTimeout && typeof store.saveStateToDB === 'function') {
    // Persist edits still in memory before a remote update replaces the state.
    await store.saveStateToDB();
  }
}

async function handleDelta(entry, delta) {
  if (!isActive(entry)) return;
  if (!delta.baseline) entry.listenerAttempts = 0;
  const isPlanDelta = delta.collection === 'meta' && typeof delta.entityId === 'string' &&
    (delta.entityId === 'retaFinalRevision' ||
      delta.entityId.startsWith('retaFinalRevision:batch:'));
  if (!isPlanDelta && entry.planRetryTimer === null) entry.planAttempts = 0;
  if (isPlanDelta) {
    if (delta.entityId === 'retaFinalRevision') {
      const cached = await readLocalGeneration(entry.uid, entry.generationId);
      if (cached?.state && pointerAlreadyMatchesLocal(delta.record, cached.state)) {
        // Another tab may already have persisted the revision while this tab
        // still holds the previous plan in memory. Let the stable comparison
        // refresh memory without fetching the revision again.
        scheduleDeltaRefresh(entry);
        return;
      }
      const remote = await entry.remoteApi.fetchPlanRevision(
        entry.uid, entry.generationId,
      );
      if (remote?.pointer) {
        const revision = resolveVisiblePlanRevision(remote.pointer, remote.records);
        if (!isActive(entry)) return;
        await flushPendingLocalSave();
        if (!isActive(entry)) return;
        const current = await readLocalGeneration(entry.uid, entry.generationId, {
          includePlanningCommit: revision.removed === true,
        });
        if (current?.state) {
          if (current.state.planejamento?.planId === revision.planId &&
            current.state.planejamento.revision === revision.revision) {
            return;
          }
          const nextState = applyPlanRevisionToState(current.state, revision, {
            pointerCommit: remote.pointer.committedAt,
            planningCommit: current.planningCommit,
          });
          const applied = await applyPublishedPlanRevision({
            uid: entry.uid,
            generationId: entry.generationId,
            state: nextState,
            expectedState: current.state,
            publishedPlan: { planId: revision.planId, revision: revision.revision,
              removed: revision.removed === true },
          });
          if (applied !== false) {
            entry.planAttempts = 0;
            scheduleDeltaRefresh(entry);
          } else {
            schedulePlanRetry(entry, delta);
          }
        }
      }
    }
    return;
  }
  if (delta.baseline && delta.record && await isRemoteRecordCurrent({
    uid: entry.uid,
    generationId: entry.generationId,
    record: delta.record,
  })) return;
  if (!delta.baseline) {
    await flushPendingLocalSave();
    if (!isActive(entry)) return;
  }
  const outcome = await reconcileRemoteDelta(delta, {
    uid: entry.uid,
    generationId: entry.generationId,
  });
  if (outcome?.applied !== false || !delta.baseline) {
    scheduleDeltaRefresh(entry);
  }
}

function pauseForAuth(entry, reason) {
  entry.authPaused = true;
  entry.listenerGeneration += 1;
  clearTimer(entry, 'debounceTimer');
  clearTimer(entry, 'retryTimer');
  clearTimer(entry, 'listenerTimer');
  clearTimer(entry, 'refreshTimer');
  clearTimer(entry, 'deferredRefreshTimer');
  clearTimer(entry, 'planRetryTimer');
  entry.unsubscribe?.();
  entry.unsubscribe = null;
  emitStatus(entry, 'auth-required', { reason });
}

function subscribeEntry(entry) {
  const limit = readRateLimit(entry);
  if (limit?.until > Date.now()) {
    scheduleListenerRecovery(entry, limit.until);
    return null;
  }
  const generation = ++entry.listenerGeneration;
  return entry.remoteApi.subscribeGeneration(entry.uid, entry.generationId, {
    onDelta: (delta) => {
      if (runtime === entry && entry.listenerGeneration === generation) {
        return handleDelta(entry, delta);
      }
    },
    onError: (error) => {
      if (runtime === entry && entry.listenerGeneration === generation) {
        handleListenerError(entry, error);
      }
    },
  });
}

export function suspendV1SyncForAuth(reason) {
  if (isActive(runtime)) pauseForAuth(runtime, reason);
}

export function resumeV1SyncForUser(uid) {
  const entry = runtime;
  if (!entry || entry.uid !== uid || !entry.authPaused || entry.stopping) return;
  const active = getActiveV1Context();
  if (active?.uid !== uid || active.generationId !== entry.generationId) return;

  entry.authPaused = false;
  entry.reason = 'auth-resumed';
  try {
    entry.unsubscribe?.();
    entry.unsubscribe = subscribeEntry(entry);
    entry.initialDrain = triggerDrain(entry, 'auth-resumed');
    return entry.initialDrain;
  } catch (error) {
    if (isV1AuthFailure(error?.code)) {
      pauseForAuth(entry, error.code);
      return;
    }
    emitStatus(entry, 'error', {
      reason: error?.code || 'V1_WORKER_RESUME_FAILED',
      error: error?.message || null,
    });
    throw error;
  }
}

function handleListenerError(entry, error) {
  if (!isActive(entry)) return;
  if (isV1AuthFailure(error?.code)) {
    pauseForAuth(entry, error.code);
    return;
  }
  if (openRateLimit(entry, error)) {
    emitStatus(entry, 'backoff', { reason: RATE_LIMITED });
  } else {
    emitStatus(entry, 'error', {
      reason: error?.code || 'V1_REMOTE_LISTENER_ERROR',
      error: error?.message || 'Falha no listener remoto.',
    });
  }
  entry.listenerAttempts = (Number(entry.listenerAttempts) || 0) + 1;
  scheduleListenerRecovery(entry, Date.now() + retryDelay(entry.listenerAttempts));
}

function scheduleListenerRecovery(entry, retryAt) {
  const until = Math.max(retryAt, readRateLimit(entry)?.until ?? 0);
  clearTimer(entry, 'listenerTimer');
  entry.listenerTimer = setTimeout(() => {
    entry.listenerTimer = null;
    if (isActive(entry)) void restartSubscription(entry);
  }, Math.min(RETRY_MAX_MS, Math.max(0, until - Date.now())));
}

async function restartSubscription(entry) {
  if (!isActive(entry)) return;
  entry.unsubscribe?.();
  entry.unsubscribe = null;
  try {
    entry.unsubscribe = subscribeEntry(entry);
    if (entry.unsubscribe) await triggerDrain(entry, 'listener-recovery');
  } catch (error) {
    handleListenerError(entry, error);
  }
}

async function runWithWebLock(entry, work) {
  const locks = globalThis.navigator?.locks;
  if (typeof locks?.request !== 'function') return { supported: false };
  let acquired = false;
  let result = emptyResult();
  await locks.request(
    `estudo-v1-sync:${contextKey(entry.uid, entry.generationId)}`,
    { ifAvailable: true },
    async (lock) => {
      if (!lock || !isActive(entry)) return;
      acquired = true;
      result = await work();
    },
  );
  return { supported: true, acquired, result };
}

async function runWithIdbLease(entry, work) {
  const lease = await acquireV1WorkerLease({
    uid: entry.uid,
    generationId: entry.generationId,
    ownerId: entry.ownerId,
    ttlMs: LEASE_TTL_MS,
  });
  if (!lease) return null;
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    renewV1WorkerLease({
      uid: entry.uid,
      generationId: entry.generationId,
      ownerId: entry.ownerId,
      token: lease.token,
      ttlMs: LEASE_TTL_MS,
    }).then((owned) => {
      if (!owned) leaseLost = true;
    }).catch(() => { leaseLost = true; });
  }, Math.floor(LEASE_TTL_MS / 3));
  entry.heartbeat = heartbeat;
  try {
    return isActive(entry) ? await work(() => leaseLost) : emptyResult();
  } finally {
    clearInterval(heartbeat);
    await releaseV1WorkerLease({
      uid: entry.uid,
      generationId: entry.generationId,
      ownerId: entry.ownerId,
      token: lease.token,
    }).catch(() => {});
  }
}

async function withExclusiveScan(entry, work) {
  const webLock = await runWithWebLock(entry, work);
  if (webLock.supported) return webLock.acquired ? webLock.result : null;
  return runWithIdbLease(entry, work);
}

async function drainUnderLease(entry, leaseLost, heads) {
  const summary = emptyResult();
  let stopReason = null;
  const limit = readRateLimit(entry);
  if (limit?.until > Date.now()) {
    scheduleRetry(entry, limit.until);
    emitStatus(entry, 'backoff', { reason: RATE_LIMITED, pending: heads.length });
    return { ...summary, pending: heads.length };
  }
  const due = heads.filter(op => !(Date.parse(op.nextAttemptAt) > Date.now())).slice(0, BATCH_LIMIT);
  const completed = new Map();
  let skipThrough = -1;
  for (const [index, candidate] of due.entries()) {
    if (!isActive(entry) || leaseLost()) break;
    if (index <= skipThrough) continue;
    const buffered = completed.get(candidate.opId);
    if (!buffered && readRateLimit(entry)?.until > Date.now()) {
      stopReason = RATE_LIMITED;
      break;
    }
    const next = due[index + 1];
    const eligible = item => item?.status === 'pending' && item.attempts === 0 &&
      ['eventos', 'retaFinalBlocos'].includes(item.collection);
    const canPair = !buffered && typeof entry.remoteApi.applyRemoteOperationPair === 'function' &&
      eligible(candidate) && eligible(next) && candidate.collection === next.collection &&
      candidate.entityKey !== next.entityKey;
    let group = [];
    if (canPair && typeof entry.remoteApi.applyRemoteOperationGroup === 'function') {
      const selection = [candidate, next];
      for (const item of due.slice(index + 2, index + 4)) {
        if (!eligible(item) || item.collection !== candidate.collection ||
          selection.some(row => row.entityKey === item.entityKey)) break;
        selection.push(item);
      }
      if (selection.length > 2) {
        group = await claimLocalOperationGroup(candidate, selection.map(item => item.opId));
      }
    }
    if (!group.length) {
      group = canPair ? (await claimLocalOperationPair(candidate, next.opId)).filter(Boolean)
        : [buffered?.operation ?? await claimLocalOperation(candidate)];
    }
    const [operation, ...partners] = group;
    if (!operation || !isActive(entry) || leaseLost()) continue;
    if (!buffered && readRateLimit(entry)?.until > Date.now()) {
      stopReason = RATE_LIMITED;
      break;
    }

    if (operation.kind === 'reta-final-publish') {
      try {
        const result = await publishPlanRevision({
          ...operation.data, uid: operation.uid, generationId: operation.generationId,
        });
        if (!isActive(entry) || leaseLost()) return summary;
        await completePlanPublish(operation.opId, result);
        if (limit && readRateLimit(entry)?.until <= Date.now()) clearRateLimit(entry);
        summary.acked += 1;
      } catch (error) {
        if (!isActive(entry) || leaseLost()) return summary;
        if (error?.code === 'RETA_FINAL_STALE' || error?.code === 'RETA_FINAL_OP_CONFLICT') {
          await markLocalOperationConflict(operation.opId, {
            code: error.code === 'RETA_FINAL_STALE' ? 'reta-final-stale' : 'reta-final-op-conflict',
            remoteRevision: error.remoteRevision ?? null,
            remoteRecord: null,
          });
          summary.conflicts += 1;
          continue;
        }
        if (isV1AuthFailure(error?.code)) {
          pauseForAuth(entry, error.code);
          await markLocalOperationRetry(operation.opId, {
            reason: error.code,
            nextAttemptAt: null,
          });
          return { ...summary, pending: (await getPendingOperations(entry.uid, entry.generationId)).length };
        }
        await retryOperation(operation, error?.code || error?.message || 'plan-publish-error');
        if (openRateLimit(entry, error)) {
          stopReason = RATE_LIMITED;
          break;
        }
        stopReason = error?.code || 'V1_REMOTE_TRANSIENT';
        emitStatus(entry, 'backoff', {
          reason: stopReason,
          error: error?.message || null,
        });
        if (STOPPING_CODES.has(error?.code)) break;
      }
      continue;
    }

    let outcome;
    try {
      if (buffered) {
        outcome = buffered.outcome;
        completed.delete(candidate.opId);
      } else {
        if (!partners.length) {
          outcome = await entry.remoteApi.applyRemoteOperation(operation);
        } else {
          try {
            const outcomes = group.length > 2
              ? await entry.remoteApi.applyRemoteOperationGroup(group)
              : await entry.remoteApi.applyRemoteOperationPair(...group);
            outcome = outcomes[0];
            for (const [offset, partner] of partners.entries()) {
              completed.set(partner.opId, { operation: partner, outcome: outcomes[offset + 1] });
            }
          } catch (error) {
            if (!isActive(entry) || leaseLost()) return summary;
            skipThrough = index + partners.length;
            for (const partner of partners) {
              await retryOperation(partner, error?.code || 'V1_REMOTE_PAIR_FAILED');
            }
            if (CONFLICT_CODES.has(error?.code)) {
              throw Object.assign(new Error('O grupo será retomado individualmente.'), {
                code: 'V1_REMOTE_PAIR_FAILED', cause: error,
              });
            }
            throw error;
          }
        }
      }
    } catch (error) {
      if (!isActive(entry) || leaseLost()) return summary;
      if (CONFLICT_CODES.has(error?.code)) {
        const merged = await conflictOperation(entry, operation, conflictFrom(error));
        if (!merged) summary.conflicts += 1;
        continue;
      }
      if (isV1AuthFailure(error?.code)) {
        pauseForAuth(entry, error.code);
        await markLocalOperationRetry(operation.opId, { reason: error.code, nextAttemptAt: null });
        return { ...summary, pending: (await getPendingOperations(entry.uid, entry.generationId)).length };
      }
      await retryOperation(operation, error?.code || error?.message || 'remote-error');
      if (openRateLimit(entry, error)) {
        stopReason = RATE_LIMITED;
        break;
      }
      stopReason = error?.code || 'V1_REMOTE_TRANSIENT';
      emitStatus(entry, 'backoff', {
        reason: stopReason,
        error: error?.message || null,
      });
      if (STOPPING_CODES.has(error?.code)) break;
      continue;
    }

    if (!isActive(entry) || leaseLost()) return summary;
    if (limit && outcome?.acknowledged === true &&
      readRateLimit(entry)?.until <= Date.now()) clearRateLimit(entry);
    if (outcome?.conflict) {
      const merged = await conflictOperation(entry, operation, outcome.conflict);
      if (!merged) summary.conflicts += 1;
      continue;
    }
    if (outcome?.acknowledged !== true || !outcome.receipt) {
      await retryOperation(operation, 'V1_REMOTE_ACK_MISSING');
      stopReason = 'V1_REMOTE_ACK_MISSING';
      emitStatus(entry, 'backoff', { reason: stopReason });
      continue;
    }
    try {
      await ackLocalOperation(operation.opId, outcome.receipt);
      summary.acked += 1;
    } catch (error) {
      if (!isActive(entry) || leaseLost()) return summary;
      await retryOperation(operation, error?.message || 'ACK_FAILED');
      stopReason = 'V1_LOCAL_ACK_FAILED';
      emitStatus(entry, 'backoff', { reason: stopReason });
    }
  }

  const remaining = await getPendingOperations(entry.uid, entry.generationId);
  summary.pending = remaining.length;
  if (remaining.length) {
    const earliest = Math.min(...remaining.map(op => Date.parse(op.nextAttemptAt) || Date.now()));
    scheduleRetry(entry, Math.max(Date.now() + EVENT_DEBOUNCE_MS, earliest, readRateLimit(entry)?.until ?? 0));
  }
  if (isActive(entry)) {
    if (summary.conflicts > 0) {
      emitStatus(entry, 'conflict-paused', {
        reason: 'V1_ENTITY_CONFLICT',
        pending: summary.pending,
        conflicts: summary.conflicts,
      });
    } else if (summary.pending > 0) {
      emitStatus(entry, 'backoff', {
        reason: stopReason || 'V1_RETRY_SCHEDULED',
        pending: summary.pending,
      });
    } else {
      emitStatus(entry, 'synced', {
        acked: summary.acked,
        pending: 0,
        conflicts: 0,
      });
    }
  }
  return summary;
}

async function drainOnce(entry) {
  if (!isActive(entry)) return emptyResult();
  if (!isOnline()) {
    emitStatus(entry, 'offline', { reason: 'offline' });
    return { ...emptyResult(), pending: await pendingCount(entry) };
  }
  const initial = await getPendingOperations(entry.uid, entry.generationId);
  const limit = readRateLimit(entry);
  if (limit?.until > Date.now()) {
    scheduleRetry(entry, limit.until);
    emitStatus(entry, 'backoff', { reason: RATE_LIMITED, pending: initial.length });
    return { ...emptyResult(), pending: initial.length };
  }
  if (initial.length === 0) {
    emitStatus(entry, 'synced', { acked: 0, pending: 0, conflicts: 0 });
    return emptyResult();
  }

  const earliest = initial.reduce((time, op) => Math.min(time,
    Date.parse(op.nextAttemptAt) || 0), Infinity);
  if (earliest > Date.now()) {
    scheduleRetry(entry, earliest);
    emitStatus(entry, 'backoff', { reason: 'V1_RETRY_SCHEDULED', pending: initial.length });
    return { ...emptyResult(), pending: initial.length };
  }

  const locked = await withExclusiveScan(entry, (leaseLost = () => false) =>
    revalidateAndDrain(entry, leaseLost));
  if (locked !== null) return locked;
  scheduleRetry(entry, Date.now() + RETRY_BASE_MS);
  emitStatus(entry, 'queued', { reason: 'other-tab' });
  return { ...emptyResult(), pending: await pendingCount(entry) };
}

async function revalidateAndDrain(entry, leaseLost) {
  const heads = await getPendingOperations(entry.uid, entry.generationId);
  const pending = heads.length;
  if (!isActive(entry) || leaseLost()) return emptyResult();
  const limit = readRateLimit(entry);
  if (limit?.until > Date.now()) {
    scheduleRetry(entry, limit.until);
    emitStatus(entry, 'backoff', { reason: RATE_LIMITED, pending });
    return { ...emptyResult(), pending };
  }
  if (!pending) {
    emitStatus(entry, 'synced', { acked: 0, pending: 0, conflicts: 0 });
    return emptyResult();
  }
  emitStatus(entry, 'syncing', { reason: entry.reason });
  const validated = await revalidateV1Generation({
    uid: entry.uid,
    online: true,
    ...(entry.remoteApi === DEFAULT_REMOTE_API ? {} : { remoteApi: entry.remoteApi }),
  });
  if (!isActive(entry)) {
    // markV1GenerationBlocked clears the active context before returning the
    // blocked result. Surface it while this runtime entry is still current.
    if (runtime === entry && !entry.stopping && !entry.authPaused &&
      validated.status !== 'ready') {
      emitStatus(entry, 'blocked', {
        reason: validated.reason || 'V1_GENERATION_BLOCKED',
      });
    }
    return emptyResult();
  }
  if (isV1AuthFailure(validated.reason)) {
    pauseForAuth(entry, validated.reason);
    return { ...emptyResult(), pending };
  }
  if (validated.reason === RATE_LIMITED) {
    openRateLimit(entry, { code: RATE_LIMITED }, validated.retryAt);
    scheduleRetry(entry, entry.rateLimit.until);
    emitStatus(entry, 'backoff', { reason: RATE_LIMITED, pending });
    return { ...emptyResult(), pending };
  }
  if (validated.status === 'requires-network') {
    scheduleRetry(entry, Date.now() + RETRY_BASE_MS);
    emitStatus(entry, 'offline', { reason: validated.reason || 'offline' });
    return { ...emptyResult(), pending: await pendingCount(entry) };
  }
  if (validated.status !== 'ready') {
    emitStatus(entry, 'blocked', {
      reason: validated.reason || 'V1_GENERATION_BLOCKED',
    });
    return { ...emptyResult(), pending: await pendingCount(entry) };
  }

  // Each claim still checks the live FIFO head and conflict barrier atomically.
  return drainUnderLease(entry, leaseLost, heads);
}

function triggerDrain(entry, reason = 'local-save') {
  if (!isActive(entry)) return Promise.resolve(emptyResult());
  clearTimer(entry, 'debounceTimer');
  entry.reason = reason;
  if (inFlight?.entry === entry) {
    inFlight.rerun = true;
    return inFlight.promise;
  }

  const flight = { entry, promise: null, rerun: false };
  flight.promise = drainOnce(entry).finally(() => {
    if (inFlight === flight) inFlight = null;
    if (flight.rerun && isActive(entry)) fireDrain(entry, reason);
  });
  inFlight = flight;
  return flight.promise;
}

function queueDrain(entry, reason) {
  if (!isActive(entry)) return;
  if (entry.debounceTimer !== null) return;
  entry.reason = reason;
  entry.debounceTimer = setTimeout(() => {
    entry.debounceTimer = null;
    if (isActive(entry)) fireDrain(entry, reason);
  }, EVENT_DEBOUNCE_MS);
  emitStatus(entry, 'queued', { reason });
}

function attachListeners(entry) {
  entry.onStateSaved = (event) => {
    if (event?.detail?.materialChanges === false) return;
    queueDrain(entry, 'stateSaved');
  };
  entry.onOnline = () => fireDrain(entry, 'online');
  entry.onFocus = () => fireDrain(entry, 'focus');
  entry.onVisibility = () => {
    if (document.visibilityState === 'visible') fireDrain(entry, 'visible');
  };
  entry.onUiIdle = () => {
    entry.deferredRefreshAttempts = 0;
    scheduleDeferredRefresh(entry);
  };
  entry.onFocusOut = () => {
    entry.deferredRefreshAttempts = 0;
    scheduleDeferredRefresh(entry);
  };
  entry.onRenderDeferred = () => { entry.refreshDeferred = true; };
  document.addEventListener('stateSaved', entry.onStateSaved);
  window.addEventListener('online', entry.onOnline);
  window.addEventListener('focus', entry.onFocus);
  document.addEventListener('visibilitychange', entry.onVisibility);
  document.addEventListener('app:modalClosed', entry.onUiIdle);
  document.addEventListener('focusout', entry.onFocusOut);
  document.addEventListener('app:backgroundRenderDeferred', entry.onRenderDeferred);
}

function detachListeners(entry) {
  document.removeEventListener('stateSaved', entry.onStateSaved);
  window.removeEventListener('online', entry.onOnline);
  window.removeEventListener('focus', entry.onFocus);
  document.removeEventListener('visibilitychange', entry.onVisibility);
  document.removeEventListener('app:modalClosed', entry.onUiIdle);
  document.removeEventListener('focusout', entry.onFocusOut);
  document.removeEventListener('app:backgroundRenderDeferred', entry.onRenderDeferred);
}

/** Start one worker for the active UID/generation. Repeated calls are idempotent. */
export async function startV1Sync({ uid, generationId, remoteApi, authFailure } = {}) {
  const key = contextKey(uid, generationId);
  if (runtime?.key === key && !runtime.stopping) {
    if (!runtime.authPaused) return runtime.initialDrain || Promise.resolve();
    if (!isV1AuthFailure(authFailure)) return resumeV1SyncForUser(uid);
  }
  stopV1Sync();

  const entry = {
    key,
    uid,
    generationId,
    ownerId: ownerId(),
    stopping: false,
    unsubscribe: null,
    listenerGeneration: 0,
    debounceTimer: null,
    retryTimer: null,
    listenerTimer: null,
    refreshTimer: null,
    deferredRefreshTimer: null,
    deferredRefreshAttempts: 0,
    refreshDeferred: false,
    listenerAttempts: 0,
    planRetryTimer: null,
    planAttempts: 0,
    heartbeat: null,
    authPaused: false,
    reason: 'start',
    initialDrain: null,
    remoteApi: remoteApi || DEFAULT_REMOTE_API,
  };
  const startEpoch = ++epoch;
  runtime = entry;
  setActiveV1Context(uid, generationId);
  attachListeners(entry);
  if (isV1AuthFailure(authFailure)) {
    pauseForAuth(entry, authFailure);
    return;
  }

  try {
    entry.unsubscribe = subscribeEntry(entry);
    if (startEpoch !== epoch || !isActive(entry)) {
      entry.unsubscribe?.();
      throw new Error('V1 worker context changed during start');
    }
    entry.initialDrain = triggerDrain(entry, 'start');
    await entry.initialDrain;
  } catch (error) {
    if (runtime === entry && isV1AuthFailure(error?.code)) {
      pauseForAuth(entry, error.code);
      return;
    }
    if (runtime === entry && startEpoch === epoch) {
      emitStatus(entry, 'error', {
        reason: error?.code || 'V1_WORKER_START_FAILED',
        error: error?.message || null,
      });
      stopV1Sync();
    }
    throw error;
  }
}

/** Remove the current generation listener and all pending callbacks/timers. */
export function stopV1Sync() {
  const entry = runtime;
  if (!entry) {
    clearActiveV1Context();
    return;
  }
  epoch += 1;
  entry.stopping = true;
  entry.listenerGeneration += 1;
  clearTimer(entry, 'listenerTimer');
  clearInterval(entry.heartbeat);
  runtime = null;
  clearTimer(entry, 'debounceTimer');
  clearTimer(entry, 'retryTimer');
  clearTimer(entry, 'refreshTimer');
  clearTimer(entry, 'deferredRefreshTimer');
  clearTimer(entry, 'planRetryTimer');
  try {
    entry.unsubscribe?.();
  } catch {
    // Local cleanup still proceeds if a transport unsubscribe fails.
  }
  entry.unsubscribe = null;
  detachListeners(entry);
  const active = getActiveV1Context();
  if (active?.uid === entry.uid && active.generationId === entry.generationId) {
    clearActiveV1Context();
  }
}

/** Drain the current outbox once. Concurrent callers share the same flight. */
export async function drainPendingOperations() {
  const entry = runtime;
  if (!isActive(entry)) return emptyResult();
  return triggerDrain(entry, 'manual');
}
