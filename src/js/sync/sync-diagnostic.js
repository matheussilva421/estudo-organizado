/**
 * Unified Sync Diagnostic Log
 *
 * Builds a single JSON document that captures the state of all sync channels
 * (Firestore, Cloudflare KV, Google Drive) plus recent manual sync history,
 * health events and performance metrics. Used to diagnose why a sync is
 * failing without exposing the user's actual study data.
 */

import { getActiveV1Context, getLocalSyncStatus, getPendingOperations, listLocalConflicts, state } from '../store.js?v=8.37';
import { getFirestoreSyncStatus } from './firestore-sync-engine.js?v=8.37';
import { getPendingFirestoreSnapshot } from './firestore-outbox.js?v=8.37';
import { getSyncCreds, getSyncConfig } from '../cloud-sync.js?v=8.37';
import { RATE_LIMITED, readPersistedRateLimit } from './v1-next/rate-limit.js';

// The version baked at write time. Each APP_VERSION bump should also touch
// this constant so the log surfaces the JS module version actually loaded.
const DIAGNOSTIC_BUILD_VERSION = '10.28';
const SAFE_CONFLICT_COLLECTIONS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];
const SAFE_CONFLICT_REASONS = ['revision', 'local-stale', 'tombstone', 'reta-final-stale', 'reta-final-op-conflict'];

function safeCount(arr) {
  return Array.isArray(arr) ? arr.length : 0;
}

function getDriveStatus() {
  let connected = false;
  try {
    if (typeof gapi !== 'undefined') {
      connected = Boolean(gapi.client?.getToken?.()?.access_token);
    }
  } catch {
    /* gapi not loaded */
  }
  return {
    fileId: state.driveFileId || null,
    connected,
    lastSync: state.lastSync || null,
  };
}

async function getServiceWorkerInfo() {
  const info = {
    diagnosticBuildVersion: DIAGNOSTIC_BUILD_VERSION,
    controllerScriptURL: null,
    controllerState: null,
    registeredScopes: [],
    cacheNames: [],
    cacheVersionMatch: null,
  };
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      info.controllerScriptURL = navigator.serviceWorker.controller.scriptURL || null;
      info.controllerState = navigator.serviceWorker.controller.state || null;
    }
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      const regs = await navigator.serviceWorker.getRegistrations();
      info.registeredScopes = regs.map((r) => r.scope || null);
    }
    if (typeof caches !== 'undefined' && caches.keys) {
      info.cacheNames = await caches.keys();
      const expected = `estudo-organizado-v${DIAGNOSTIC_BUILD_VERSION}`;
      info.cacheVersionMatch = info.cacheNames.includes(expected);
    }
  } catch (err) {
    info.error = err?.message || String(err);
  }
  return info;
}

export async function buildSyncDiagnostic() {
  const context = getActiveV1Context();
  if (context) {
    const { uid, generationId } = context;
    const firestore = { mode: 'v1', source: 'local-indexeddb', localQueue: null };
    try {
      const [counts, heads] = await Promise.all([
        getLocalSyncStatus(uid, generationId),
        getPendingOperations(uid, generationId),
      ]);
      const { pending, retry, conflicts, acked } = counts;
      firestore.localQueue = { pending, retry, conflicts, acked };
      let oldest = Infinity;
      let nextRetry = Infinity;
      for (const head of heads) {
        oldest = Math.min(oldest, Date.parse(head.createdAt) || Infinity);
        nextRetry = Math.min(nextRetry, Date.parse(head.nextAttemptAt) || Infinity);
      }
      firestore.oldestQueueHeadAgeMs = Number.isFinite(oldest) ? Math.max(0, Date.now() - oldest) : null;
      firestore.nextQueueHeadRetryAt = Number.isFinite(nextRetry) ? new Date(nextRetry).toISOString() : null;
    } catch {
      firestore.localQueueUnavailable = true;
    }
    try {
      const groups = new Map();
      const planBlocks = state.planejamento?.tipo === 'reta_final'
        ? state.planejamento.retaFinal?.blocos : null;
      const activeBlockIds = new Set((planBlocks || []).map(block => String(block.id)));
      const activeEventIds = new Set((state.eventos || [])
        .filter(event => activeBlockIds.has(String(event.rfBlocoId)))
        .map(event => String(event.id)));
      for (const item of await listLocalConflicts(uid, generationId)) {
        if (item.status === 'resolved') continue;
        const collection = SAFE_CONFLICT_COLLECTIONS.includes(item.collection) ? item.collection : 'other';
        const reason = SAFE_CONFLICT_REASONS.includes(item.reason) ? item.reason : 'other';
        let action = 'unknown';
        if (item.localVersion?.deleted === true) action = 'delete';
        else if (item.localVersion?.deleted === false && Number.isSafeInteger(item.base) && item.base >= 0) {
          action = item.base === 0 ? 'create' : 'update';
        }
        let activePlan = 'unknown';
        if (Array.isArray(planBlocks) && typeof item.entityId === 'string') {
          if (collection === 'retaFinalBlocos') activePlan = activeBlockIds.has(item.entityId) ? 'present' : 'absent';
          if (collection === 'eventos') activePlan = activeEventIds.has(item.entityId) ? 'present' : 'absent';
        }
        const key = collection + ':' + reason + ':' + action + ':' + activePlan;
        if (!groups.has(key)) groups.set(key, { collection, reason, action, activePlan, count: 0 });
        groups.get(key).count += 1;
      }
      firestore.conflictGroups = [...groups.values()];
    } catch {
      firestore.conflictGroupsUnavailable = true;
    }
    const quota = readPersistedRateLimit(context);
    firestore.persistedRateLimit = quota && quota.until > Date.now()
      ? { reason: RATE_LIMITED, attempts: quota.attempts, retryAt: new Date(quota.until).toISOString() }
      : null;
    return { timestamp: new Date().toISOString(), appVersion: DIAGNOSTIC_BUILD_VERSION, firestore };
  }

  const config = state.config || {};
  const firestoreStatus = getFirestoreSyncStatus();

  const swInfo = await getServiceWorkerInfo();

  const log = {
    timestamp: new Date().toISOString(),
    appVersion: DIAGNOSTIC_BUILD_VERSION,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    online: typeof navigator !== 'undefined' ? navigator.onLine : null,
    schemaVersion: state.schemaVersion || null,
    serviceWorker: swInfo,

    localState: {
      eventCount: safeCount(state.eventos),
      editalCount: safeCount(state.editais),
      arquivoCount: safeCount(state.arquivo),
      revisoesCount: safeCount(state.revisoes),
      lastBackupAt: config.localBackupAt || null,
    },

    manualSync: {
      lastManualSyncAt: config.lastManualSyncAt || null,
      lastResults: config.lastManualSyncResults || null,
      history: Array.isArray(config.manualSyncHistory)
        ? config.manualSyncHistory.slice(-20)
        : [],
    },

    firestore: {
      configured: firestoreStatus.configured,
      projectId: firestoreStatus.projectId || null,
      authDomain: firestoreStatus.authDomain || null,
      signedIn: firestoreStatus.signedIn,
      uid: firestoreStatus.uid || null,
      enabled: firestoreStatus.enabled,
      mode: firestoreStatus.mode || null,
      hasPendingWrites: firestoreStatus.hasPendingWrites || false,
      conflict: firestoreStatus.conflict || null,
      remoteUpdatedAt: firestoreStatus.remoteUpdatedAt || null,
      lastPullAt: firestoreStatus.lastPullAt || null,
      lastPushAt: firestoreStatus.lastPushAt || null,
      lastError: firestoreStatus.lastError || null,
      pendingSnapshot: null,
      pendingSnapshotError: null,
    },

    cloudflare: {
      configured: !!(config.cfUrl && config.cfToken),
      enabled: !!config.cfSyncEnabled,
      url: config.cfUrl || null,
      tokenSaved: !!config.cfToken,
      lastSyncAt: config.cfLastSyncAt || null,
      remoteUpdatedAt: config.cfRemoteUpdatedAt || null,
      conflict: config.cfConflict || null,
      lastError: config.cfLastError || null,
      credentialStore: null,
      credentialStoreError: null,
      remoteConfig: null,
      remoteConfigError: null,
    },

    drive: getDriveStatus(),

    syncHealth: {
      events: config.syncHealth?.events?.slice(-15) || [],
      failureCount: config.syncHealth?.failureCount || 0,
      offline: config.syncHealth?.offline === true,
    },

    performanceMetrics: Array.isArray(config.syncPerformance?.metrics)
      ? config.syncPerformance.metrics.slice(-15)
      : [],
  };

  // Pull pending Firestore snapshot summary (no payload data — just metadata).
  try {
    const pending = await getPendingFirestoreSnapshot();
    if (pending) {
      log.firestore.pendingSnapshot = {
        status: pending.status || null,
        attempts: pending.attempts || 0,
        queuedAt: pending.queuedAt || null,
        nextAttemptAt: pending.nextAttemptAt || null,
        baseRemoteUpdatedAt: pending.envelope?.baseRemoteUpdatedAt || null,
        payloadUpdatedAt: pending.envelope?.payloadUpdatedAt || null,
      };
    }
  } catch (err) {
    log.firestore.pendingSnapshotError = err?.message || String(err);
  }

  // Cloudflare credential / config snapshots (without exposing the token itself).
  try {
    const cfCreds = await getSyncCreds();
    log.cloudflare.credentialStore = {
      hasData: !!cfCreds,
      url: cfCreds?.url || null,
      hasToken: !!cfCreds?.token,
      enabled: cfCreds?.enabled || false,
    };
  } catch (err) {
    log.cloudflare.credentialStoreError = err?.message || String(err);
  }

  try {
    const cfConfig = await getSyncConfig();
    log.cloudflare.remoteConfig = {
      hasConfig: !!cfConfig,
      url: cfConfig?.url || null,
      hasToken: !!cfConfig?.token,
    };
  } catch (err) {
    log.cloudflare.remoteConfigError = err?.message || String(err);
  }

  return log;
}

export async function downloadSyncLog() {
  const log = await buildSyncDiagnostic();
  const blob = new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sync-log-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return log;
}
