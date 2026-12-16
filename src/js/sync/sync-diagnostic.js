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
import { getSimpleStatusSnapshot } from './simple/status-snapshot.js?v=8.37';

// The version baked at write time. Each APP_VERSION bump should also touch
// this constant so the log surfaces the JS module version actually loaded.
const DIAGNOSTIC_BUILD_VERSION = '11.19';
const SAFE_CONFLICT_COLLECTIONS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];
const SAFE_CONFLICT_REASONS = ['revision', 'local-stale', 'tombstone', 'reta-final-stale', 'reta-final-op-conflict'];
const SIMPLE_KINDS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];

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

async function hashIdentifier(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    if (globalThis.crypto?.subtle?.digest && typeof globalThis.TextEncoder !== 'undefined') {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new globalThis.TextEncoder().encode(value));
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* fall through to non-cryptographic correlation only */ }
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function kindList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => String(item || '')).filter(item => SIMPLE_KINDS.includes(item)))];
}

function listFromFlags(flags) {
  if (!flags || typeof flags !== 'object') return [];
  return SIMPLE_KINDS.filter(kind => flags[kind] === true);
}

function groupedTotals(items, key) {
  const totals = new Map();
  for (const item of items) {
    if (!Array.isArray(item)) continue;
    for (const entry of item) {
      const label = String(entry?.[key] || '').slice(0, 60);
      const amount = Number(entry?.count) || 0;
      if (label && amount > 0) totals.set(label, (totals.get(label) || 0) + amount);
    }
  }
  return [...totals.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([label, count]) => ({ [key]: label, count }));
}

function draftAgeMs(createdAt) {
  const created = Date.parse(createdAt || '');
  return Number.isFinite(created) ? Math.max(0, Date.now() - created) : null;
}

function safeUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed = new URL(value);
    return `${parsed.origin}${parsed.pathname}`.slice(0, 200);
  } catch {
    return null;
  }
}

function simpleLocalStateSummary(stateValue) {
  const editais = Array.isArray(stateValue?.editais) ? stateValue.editais : [];
  const disciplines = editais.reduce((total, edital) =>
    total + (Array.isArray(edital?.disciplinas) ? edital.disciplinas.length : 0), 0);
  const habitos = Object.values(stateValue?.habitos || {})
    .reduce((total, list) => total + (Array.isArray(list) ? list.length : 0), 0);
  const blocks = stateValue?.planejamento?.tipo === 'reta_final' &&
    Array.isArray(stateValue.planejamento.retaFinal?.blocos)
    ? stateValue.planejamento.retaFinal.blocos : [];
  return {
    eventCount: safeCount(stateValue?.eventos),
    editalCount: safeCount(editais),
    disciplineCount: disciplines,
    habitCount: habitos,
    retaFinalBlockCount: blocks.length,
    completedRetaFinalBlockCount: blocks.filter(block => block?.status === 'concluido').length,
    pendingRetaFinalBlockCount: blocks.filter(block => block?.status && block.status !== 'concluido').length,
    arquivoCount: safeCount(stateValue?.arquivo),
    revisoesCount: safeCount(stateValue?.revisoes),
    lastBackupAt: stateValue?.config?.localBackupAt || null,
  };
}

async function buildSimpleDiagnostic({ runtime, snapshot, swInfo }) {
  const app = globalThis.window?.EstudoApp || globalThis.EstudoApp || {};
  const projection = runtime?.projection || null;
  const session = runtime?.session || null;
  const scope = session?.scope || projection?.scope || {};
  const config = state.config || {};
  const completeness = runtime?.completeness || snapshot?.completeness || null;
  const pendingKinds = kindList(completeness?.pendingKinds).length
    ? kindList(completeness.pendingKinds)
    : listFromFlags(projection?.pendingByKind);
  const errorKinds = kindList(completeness?.errorKinds).length
    ? kindList(completeness.errorKinds)
    : listFromFlags(projection?.errorsByKind);
  const missingKinds = kindList(completeness?.missingKinds);
  const drafts = Array.isArray(snapshot?.recoveryDrafts) ? snapshot.recoveryDrafts : [];
  const draftItems = drafts.map(draft => {
    const plan = draft?.affectedPlan || null;
    return {
      action: typeof draft?.action === 'string' ? draft.action.slice(0, 80) : 'action',
      createdAt: draft?.createdAt || null,
      ageMs: draftAgeMs(draft?.createdAt),
      confirmationState: draft?.confirmationState || 'unconfirmed',
      conflictCount: Math.max(0, Number(draft?.conflictCount) || 0),
      conflictReasons: Array.isArray(draft?.conflictReasons) ? draft.conflictReasons : [],
      conflictKinds: Array.isArray(draft?.conflictKinds) ? draft.conflictKinds : [],
      changesCount: Math.max(0, Number(draft?.changesCount) || 0),
      changeSummary: Array.isArray(draft?.changeSummary) ? draft.changeSummary : [],
      affectedPlan: plan ? {
        tipo: plan.tipo || null,
        revision: typeof plan.revision === 'number' ? plan.revision : null,
        blockCount: typeof plan.blockCount === 'number' ? plan.blockCount : null,
        removedBlocks: typeof plan.removedBlocks === 'number' ? plan.removedBlocks : null,
        affectsCurrentPlan: typeof plan.affectsCurrentPlan === 'boolean' ? plan.affectsCurrentPlan : null,
      } : null,
    };
  });
  const typeTotals = new Map();
  for (const item of draftItems) typeTotals.set(item.action, (typeTotals.get(item.action) || 0) + 1);
  const conflictReasons = groupedTotals(draftItems.map(item => item.conflictReasons), 'reason');
  const conflictKinds = groupedTotals(draftItems.map(item => item.conflictKinds), 'kind');
  const legacyFirestore = getFirestoreSyncStatus() || {};
  const legacyDrive = getDriveStatus();
  const manualResult = snapshot?.manualResult || null;
  const operationResult = snapshot?.lastOperationResult || null;
  const observedErrors = [
    ...errorKinds.map(kind => ({ source: 'projection', kind })),
    ...(!['confirmed', 'noop'].includes(manualResult?.status || '') && manualResult
      ? [{ source: 'manual-sync', status: manualResult.status, code: manualResult.code || null }] : []),
  ];
  return {
    timestamp: new Date().toISOString(),
    appVersion: DIAGNOSTIC_BUILD_VERSION,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    online: typeof navigator !== 'undefined' ? navigator.onLine !== false : null,
    schemaVersion: state.schemaVersion || null,
    serviceWorker: swInfo,
    authority: {
      active: 'simple',
      legacyWriterActive: false,
      adaptersReady: app.simpleAdaptersReady === true,
    },
    localState: simpleLocalStateSummary(state),
    simple: {
      engine: 'simple',
      version: DIAGNOSTIC_BUILD_VERSION,
      ready: Boolean(projection),
      state: snapshot?.state || null,
      label: snapshot?.label || null,
      message: snapshot?.message || null,
      online: session?.scope?.online !== false && (typeof navigator === 'undefined' || navigator.onLine !== false),
      authenticated: Boolean(scope?.uid),
      generationHash: await hashIdentifier(scope?.generation || scope?.generationId || ''),
      completeness: {
        complete: completeness?.complete === true,
        source: completeness?.source || 'unknown',
        completeKinds: kindList(completeness?.completeKinds),
        missingKinds,
        pendingKinds,
        errorKinds,
      },
      cache: {
        source: completeness?.source || 'unknown',
        baselineAvailable: projection?.baselineAvailable === true,
        baselineProof: projection?.baselineProof === true,
        baselineCheckedKinds: listFromFlags(projection?.cacheBaselineChecked),
        baselineMatchedKinds: listFromFlags(projection?.cacheBaselineMatches),
      },
      pendingWrites: {
        pending: pendingKinds.length > 0,
        pendingKinds,
        projectPendingKinds: listFromFlags(projection?.pendingByKind),
        writeRevision: Number.isFinite(runtime?.repository?.getWriteRevision?.())
          ? runtime.repository.getWriteRevision() : null,
      },
      recoveryDrafts: {
        count: drafts.length,
        types: [...typeTotals.entries()].sort(([left], [right]) => left.localeCompare(right))
          .map(([action, count]) => ({ action, count })),
        items: draftItems,
      },
      conflicts: {
        count: Math.max(0, Number(snapshot?.conflictCount) || drafts.length),
        draftCount: drafts.length,
        kinds: conflictKinds,
        reasons: conflictReasons,
      },
      lastConfirmation: {
        confirmed: completeness?.complete === true && completeness?.source === 'server' && drafts.length === 0,
        serverSource: completeness?.source || 'unknown',
        at: snapshot?.lastServerConfirmedAt || null,
      },
      manualResult,
      lastOperationResult: operationResult,
      errors: {
        projectionKinds: errorKinds,
        observed: observedErrors,
      },
    },
    legacy: {
      active: false,
      note: 'Metadados do motor legado apenas para histórico; não governam o runtime Simple.',
      config: {
        globalSyncPaused: config.globalSyncPaused === true,
        firestoreSyncEnabled: config.firestoreSync?.enabled === true,
        firestoreSyncMode: typeof config.firestoreSync?.mode === 'string'
          ? config.firestoreSync.mode.slice(0, 40) : null,
      },
      firestore: {
        configured: legacyFirestore.configured === true,
        projectId: legacyFirestore.projectId || null,
        authDomain: legacyFirestore.authDomain || null,
        signedIn: legacyFirestore.signedIn === true,
        enabled: legacyFirestore.enabled === true,
        mode: legacyFirestore.mode || null,
        hasPendingWrites: legacyFirestore.hasPendingWrites === true,
        hasConflict: Boolean(legacyFirestore.conflict),
        hasError: Boolean(legacyFirestore.lastError),
        lastPullAt: legacyFirestore.lastPullAt || null,
        lastPushAt: legacyFirestore.lastPushAt || null,
        remoteUpdatedAt: legacyFirestore.remoteUpdatedAt || null,
      },
      cloudflare: {
        configured: Boolean(config.cfUrl && config.cfToken),
        enabled: config.cfSyncEnabled === true,
        url: safeUrl(config.cfUrl),
        tokenSaved: Boolean(config.cfToken),
        lastSyncAt: config.cfLastSyncAt || null,
        hasConflict: Boolean(config.cfConflict),
        hasError: Boolean(config.cfLastError),
      },
      drive: {
        connected: legacyDrive.connected === true,
        hasFileId: Boolean(state.driveFileId),
        lastSync: legacyDrive.lastSync || null,
      },
      manualSync: {
        lastManualSyncAt: config.lastManualSyncAt || null,
        lastOverall: config.lastManualSyncResults?.summary?.overall || null,
        lastFirestore: config.lastManualSyncResults?.firestore || null,
      },
    },
  };
}

export async function buildSyncDiagnostic() {
  const runtime = globalThis.window?.EstudoApp?.simpleRuntime || globalThis.EstudoApp?.simpleRuntime || null;
  const simpleSnapshot = getSimpleStatusSnapshot();
  const simpleAuthorityActive = (globalThis.window?.EstudoApp || globalThis.EstudoApp)?.simpleAuthorityActive === true;
  const legacyV1Context = getActiveV1Context();
  if (runtime?.session?.mode === 'simple' || simpleAuthorityActive ||
      (!legacyV1Context && simpleSnapshot?.authority === 'simple')) {
    const swInfo = await getServiceWorkerInfo();
    return buildSimpleDiagnostic({ runtime, snapshot: simpleSnapshot, swInfo });
  }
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
