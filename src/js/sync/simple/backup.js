import { validateBackupPayload, previewRestoreImpact } from '../../backup-restore.js';
import { reconcileRetaFinalAgenda } from '../../logic/reta-final-agenda.js';
import { isPreservedEvent } from '../../logic/reta-final-events.js';
import { createExportableState } from '../../store/export-state.js';
import { todayStr, uid } from '../../utils.js?v=8.37';
import { buildCommand, normalizeStateRecords } from './domain-commands.js';
import {
  applyDelta, captureConsistentState, createProjection, getCompleteness, projectionToState,
} from './projection.js';
import { sha256Utf8 } from '../v1-next/sha256.js';

const FORMAT = 'estudo-organizado.backup';
const ENVELOPE_VERSION = 1;
const HASH_ALGORITHM = 'canonical-json-v1+sha256';
const PARTIAL_LABEL = 'BACKUP PARCIAL — não representa uma cópia completa restaurável';
const SECRET_KEY = /token|credential|password|secret|authorization|client.?secret|cache/i;
const OPERATIONAL_KEYS = new Set([
  'driveFileId', 'lastSync', 'localBackupAt', 'cfUrl', 'cfTokenSaved', 'cfConflict',
  'cfRemoteUpdatedAt', 'cfLastSyncAt', 'cfLastError', '_lastUpdated',
  'syncMergeConflicts', 'cfSyncEnabled', 'firestoreSync', 'entitySync',
  'globalSyncPaused', 'manualSyncHistory', 'lastManualSyncResults', 'lastManualSyncAt',
  'syncPerformance', 'syncHealth', 'lastEnvelopeBytes', '_timerStart', '_timerGoalDirty', 'cache', 'caches',
]);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
let simpleBackupAdapter = null;

/**
 * Explicit installation keeps the product's legacy backup path as the default.
 * The adapter's restore(envelope, { expectedFingerprint }) must compare the
 * fingerprint atomically with its mutation and reject mismatches.
 */
export function registerSimpleBackupAdapter(adapter) {
  if (adapter === null) {
    simpleBackupAdapter = null;
    return () => {};
  }
  if (!isObject(adapter) || typeof adapter.readSnapshot !== 'function' ||
    typeof adapter.createPreRestoreBackup !== 'function' ||
    typeof adapter.persistPreRestoreBackup !== 'function' ||
    typeof adapter.getStateFingerprint !== 'function' || typeof adapter.restore !== 'function') {
    throw new TypeError('Simple backup adapter requires readSnapshot, createPreRestoreBackup, persistPreRestoreBackup, getStateFingerprint, and restore callbacks.');
  }
  simpleBackupAdapter = adapter;
  return () => {
    if (simpleBackupAdapter === adapter) simpleBackupAdapter = null;
  };
}

export function getSimpleBackupAdapter() {
  return simpleBackupAdapter;
}

/** Delegate restore with the fingerprint the adapter must compare atomically before mutation. */
export async function restoreWithExpectedFingerprint(adapter, envelope, expectedFingerprint) {
  if (typeof adapter?.restore !== 'function' ||
    typeof expectedFingerprint !== 'string' || !expectedFingerprint) {
    throw new Error('A restore adapter and expected state fingerprint are required.');
  }
  return adapter.restore(envelope, { expectedFingerprint });
}

export async function createVerifiedPreRestoreBackup(adapter = simpleBackupAdapter, { expectedScope, expectedFingerprint } = {}) {
  if (typeof adapter?.createPreRestoreBackup !== 'function' ||
    typeof adapter.persistPreRestoreBackup !== 'function' ||
    typeof adapter.getStateFingerprint !== 'function') {
    throw new Error('A local pre-restore backup adapter is required.');
  }
  const beforeFingerprint = await adapter.getStateFingerprint();
  if (typeof beforeFingerprint !== 'string' || !beforeFingerprint) {
    throw new Error('A valid state fingerprint is required for pre-restore backup.');
  }
  if (expectedFingerprint !== undefined && beforeFingerprint !== expectedFingerprint) {
    throw Object.assign(new Error('The restore preview is no longer current.'), { code: 'restore-preview-stale' });
  }
  const created = await adapter.createPreRestoreBackup();
  const backup = isBackupEnvelope(created) ? created : created?.envelope;
  const validation = validateBackupEnvelope(backup, { expectedScope });
  if (!isBackupEnvelope(backup) || !validation.ok || validation.completeness?.complete !== true) {
    throw new Error('A verified complete pre-restore backup is required.');
  }
  const persisted = await adapter.persistPreRestoreBackup(backup);
  if (persisted !== true && persisted?.persisted !== true) {
    throw new Error('The pre-restore backup was not confirmed as persisted.');
  }
  const fingerprint = await adapter.getStateFingerprint();
  if (typeof fingerprint !== 'string' || !fingerprint || fingerprint !== beforeFingerprint) {
    throw new Error('State changed while creating the pre-restore backup.');
  }
  return { envelope: backup, persisted: true, fingerprint };
}

export async function buildInstalledBackupEnvelope({ allowPartial = false } = {}) {
  if (!simpleBackupAdapter) return null;
  const snapshot = await simpleBackupAdapter.readSnapshot();
  return buildBackupEnvelope({ ...snapshot, allowPartial });
}

export function isBackupEnvelope(value) {
  return isObject(value) && value.format === FORMAT;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new TypeError('Backup contains a non-JSON value.');
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError('Backup contains a non-plain object.');
  }
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!isObject(value)) return value;
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key) || OPERATIONAL_KEYS.has(key)) continue;
    clean[key] = sanitize(item);
  }
  return clean;
}

function freezeDeep(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(freezeDeep);
  return value;
}

function hashable(envelope) {
  const { contentHash: _contentHash, ...unsigned } = envelope;
  return unsigned;
}

function backupIdentity(envelope) {
  const { backupId: _backupId, contentHash: _contentHash, ...unsigned } = envelope;
  return sha256Utf8(canonicalJson(unsigned));
}

function readRecoveryState(recovery) {
  if (!isObject(recovery)) return null;
  if (isObject(recovery.state)) return recovery.state;
  if (isObject(recovery.data) && Number(recovery.data.schemaVersion)) return recovery.data;
  if (Number(recovery.schemaVersion)) return recovery;
  return null;
}

function projectionSnapshot(projection, evidence, allowPartial) {
  if (evidence.complete) {
    const captured = captureConsistentState(projection);
    return { data: captured.data, completeness: captured.completeness };
  }
  if (!allowPartial) {
    throw new Error('Cannot build a complete backup: projection completeness is unproven.');
  }
  const expectedKinds = Array.isArray(projection?.expectedKinds) ? projection.expectedKinds : [];
  const data = Object.fromEntries(expectedKinds.map(kind => [
    kind,
    structuredClone(projection?.data?.[kind] || {}),
  ]));
  return { data, completeness: evidence };
}

function normalizeCompleteness(evidence, projectionData, label) {
  return {
    complete: label === 'complete',
    label,
    source: evidence?.source || 'unknown',
    completeKinds: structuredClone(evidence?.completeKinds || []),
    missingKinds: structuredClone(evidence?.missingKinds || []),
    pendingKinds: structuredClone(evidence?.pendingKinds || []),
    errorKinds: structuredClone(evidence?.errorKinds || []),
    projectionHash: sha256Utf8(canonicalJson(projectionData)),
  };
}

function hasUnconfirmedRecovery(recovery, evidence) {
  const seen = new Set();
  const hasPending = value => {
    if (!isObject(value) || seen.has(value)) return false;
    seen.add(value);
    if (value.pendingUnconfirmed === true ||
      ['drafts', 'pendingOperations'].some(key => Array.isArray(value[key]) && value[key].length > 0)) {
      return true;
    }
    return ['recovery', 'recoveryEnvelope', 'envelope'].some(key => hasPending(value[key]));
  };
  return hasPending(recovery) || (Array.isArray(evidence?.pendingKinds) && evidence.pendingKinds.length > 0);
}

function recoveryEnvelope(recovery, pendingUnconfirmed) {
  if (!pendingUnconfirmed || !isObject(recovery)) return undefined;
  const source = recovery.recoveryEnvelope || recovery.envelope ||
    (Array.isArray(recovery.drafts) || Array.isArray(recovery.pendingOperations)
      ? { drafts: recovery.drafts || [], pendingOperations: recovery.pendingOperations || [] }
      : null);
  if (!isObject(source)) return undefined;
  return sanitize(structuredClone(source));
}

function normalizeMigratedDocumentIds(data) {
  const normalized = { ...data, habitos: { ...data.habitos }, meta: { ...data.meta } };
  const useLogicalId = (records, storedId, logicalId) => {
    if (Object.hasOwn(records, logicalId)) throw new Error('Duplicate migrated document identity.');
    records[logicalId] = records[storedId];
    delete records[storedId];
  };
  if (Object.hasOwn(normalized.meta, '%24root')) useLogicalId(normalized.meta, '%24root', '$root');
  for (const [storedId, habit] of Object.entries(normalized.habitos)) {
    if (typeof habit?.category !== 'string' || habit.id == null) continue;
    const logicalId = `${habit.category}:${habit.id}`;
    if (storedId === encodeURIComponent(logicalId)) useLogicalId(normalized.habitos, storedId, logicalId);
  }
  return normalized;
}

function canonicalizeMigratedRecords(snapshot) {
  const records = structuredClone(snapshot);
  const root = records.meta?.$root;
  const nullSlots = value => Array.isArray(value) && value.every(item => item === null);
  if (isObject(root)) {
    for (const key of ['editais', 'eventos', 'syncTombstones']) {
      if (nullSlots(root[key])) delete root[key];
    }
    if (isObject(root.habitos) && Object.values(root.habitos).every(nullSlots)) delete root.habitos;
    for (const key of ['config', 'ciclo', 'planejamento', 'cronoLivre', 'bancaRelevance']) {
      if (root[key] === null && Object.hasOwn(records.meta, key)) delete root[key];
    }
    if (root.schemaVersion === 12) delete root.schemaVersion;
  }
  for (const [id, item] of Object.entries(records.tombstones || {})) {
    if (item?.source !== undefined || String(item?.id) !== id) continue;
    const [[key, normalized]] = Object.entries(normalizeStateRecords({ syncTombstones: [item] }).tombstones);
    if (Object.hasOwn(records.tombstones, key)) throw new Error('Duplicate migrated tombstone identity.');
    delete records.tombstones[id];
    records.tombstones[key] = normalized;
  }
  return records;
}

function reconcileBackupAgenda(data) {
  const plan = data.planejamento;
  if (!plan?.ativo || plan.tipo !== 'reta_final' || !Array.isArray(plan.retaFinal?.blocos)) return;

  const blockIds = new Set(plan.retaFinal.blocos.map(block => block?.id));
  const preserve = new Map();
  const orphanNotes = [];
  for (const event of data.eventos) {
    if (!event.rfBlocoId || event.isAutoGenerated !== true || event.status !== 'agendado' ||
        isPreservedEvent(event)) {
      preserve.set(event.id, event);
    } else if (!blockIds.has(event.rfBlocoId) && typeof event.notas === 'string' &&
        event.notas.trim() && event.notas !== event.rfNotasAutomaticas) {
      orphanNotes.push(event);
    }
  }
  data.eventos = structuredClone(data.eventos);
  reconcileRetaFinalAgenda(data, { today: todayStr(), makeId: uid });
  // Keep history verbatim and retain personal notes with no active block to receive them.
  data.eventos = data.eventos.map(event => preserve.get(event.id) ?? event).concat(orphanNotes);
}

/** Build a detached V12 JSON backup whose completeness is bound to a T04 projection snapshot. */
export async function buildBackupEnvelope({ projection, recovery, scope, allowPartial = false,
  fromProjection = false } = {}) {
  if (typeof scope?.uid !== 'string' || !scope.uid ||
    typeof scope?.generation !== 'string' || !scope.generation ||
    scope.uid !== projection?.scope?.uid || scope.generation !== projection?.scope?.generation) {
    throw new TypeError('Backup scope requires matching UID and generation strings.');
  }
  let evidence;
  try {
    evidence = getCompleteness(projection);
  } catch {
    evidence = { complete: false, source: 'unknown', completeKinds: [], missingKinds: [],
      pendingKinds: [], errorKinds: [] };
  }
  const captured = projectionSnapshot(projection, evidence, allowPartial);
  // The migrated namespace stores some document IDs URL-encoded. Rehydrate
  // and compare their logical identities while keeping the captured evidence.
  const projectionData = fromProjection ? normalizeMigratedDocumentIds(captured.data) : captured.data;
  const state = fromProjection
    ? projectionToState({ ...projection, data: projectionData }, {}, { forBackup: true })
    : readRecoveryState(recovery);
  if (!state) throw new TypeError('A legacy JSON recovery state is required for export.');
  const data = sanitize(createExportableState(structuredClone(state)));
  const validation = validateBackupPayload(data);
  if (!validation.ok) throw new TypeError('Recovery state is not a valid legacy JSON backup.');

  let label = evidence.complete ? 'complete' : 'partial';
  const records = normalizeStateRecords(data, { includeAutomaticEvents: fromProjection });
  if (fromProjection && !Object.hasOwn(projectionData.meta, 'config') &&
      Object.keys(records.meta.config || {}).length === 0) {
    delete records.meta.config;
    delete data.config;
  }
  const expectedRecords = fromProjection ? canonicalizeMigratedRecords(projectionData) : projectionData;
  if (evidence.complete && canonicalJson(expectedRecords) !== canonicalJson(records)) {
    if (!allowPartial) {
      throw new Error('Cannot build a complete backup: recovery state differs from the consistent projection snapshot.');
    }
    label = 'partial';
  }
  // Verify the raw projection first, then regenerate its disposable calendar events.
  if (fromProjection && label === 'complete') reconcileBackupAgenda(data);
  const pendingUnconfirmed = hasUnconfirmedRecovery(recovery, evidence);
  const envelope = {
    format: FORMAT,
    envelopeVersion: ENVELOPE_VERSION,
    schemaVersion: validation.schemaVersion,
    createdAt: new Date().toISOString(),
    scope: sanitize(structuredClone(scope)),
    completeness: normalizeCompleteness(captured.completeness, captured.data, label),
    pendingUnconfirmed,
    data,
    hashAlgorithm: HASH_ALGORITHM,
  };
  if (label === 'partial') envelope.partialLabel = PARTIAL_LABEL;
  const recoveryData = recoveryEnvelope(recovery, pendingUnconfirmed);
  if (recoveryData) envelope.recovery = recoveryData;
  envelope.backupId = backupIdentity(envelope);
  envelope.contentHash = sha256Utf8(canonicalJson(hashable(envelope)));
  return freezeDeep(envelope);
}

/** Bind a validated legacy JSON export to the active simple scope as a restorable envelope. */
export async function buildLegacyBackupEnvelope(payload, { scope } = {}) {
  if (!isObject(payload) || isBackupEnvelope(payload)) {
    throw new TypeError('Legacy JSON backup must be a plain backup object.');
  }
  if (typeof scope?.uid !== 'string' || !scope.uid ||
      typeof scope?.generation !== 'string' || !scope.generation) {
    throw new TypeError('Legacy backup conversion requires an active account and generation scope.');
  }
  const validation = validateBackupPayload(payload);
  if (!validation.ok) throw new TypeError('Legacy JSON backup is invalid: ' + validation.errors.join('; '));
  const data = createExportableState(structuredClone(payload));
  const records = normalizeStateRecords(data, { includeAutomaticEvents: true });
  const expectedKinds = ['editais', 'disciplinas', 'eventos', 'habitos',
    'retaFinalBlocos', 'meta', 'tombstones'];
  let projection = createProjection({
    scope: { uid: scope.uid, generation: scope.generation },
    expectedKinds,
  });
  for (const kind of expectedKinds) {
    projection = applyDelta(projection, {
      uid: scope.uid,
      generation: scope.generation,
      kind,
      documents: Object.entries(records[kind]).map(([id, item]) => ({ id, data: item })),
      metadata: { fromCache: false, hasPendingWrites: false },
    }).projection;
  }
  return buildBackupEnvelope({ projection, scope, fromProjection: true });
}

function validateLegacy(payload) {
  const result = validateBackupPayload(payload);
  return {
    ok: result.ok,
    ...(result.ok ? {} : { reason: 'invalid-legacy-json' }),
    completeness: { complete: result.ok, label: 'legacy', source: 'legacy-json' },
  };
}

/** Validate envelope integrity or the existing schema 12 JSON format. */
export function validateBackupEnvelope(envelope, { expectedScope } = {}) {
  if (!isObject(envelope)) {
    return { ok: false, reason: 'invalid-envelope', completeness: { complete: false, label: 'invalid' } };
  }
  if (envelope.format !== FORMAT) return validateLegacy(envelope);
  const completeness = isObject(envelope.completeness) ? envelope.completeness : {};
  if (envelope.envelopeVersion !== ENVELOPE_VERSION ||
    !Number.isInteger(envelope.schemaVersion) ||
    typeof envelope.backupId !== 'string' || !envelope.backupId ||
    !Number.isFinite(Date.parse(envelope.createdAt)) ||
    !isObject(envelope.scope) || typeof envelope.scope.uid !== 'string' || !envelope.scope.uid ||
    typeof envelope.scope.generation !== 'string' || !envelope.scope.generation ||
    !isObject(envelope.data) ||
    envelope.data.schemaVersion !== envelope.schemaVersion ||
    typeof envelope.contentHash !== 'string' ||
    envelope.hashAlgorithm !== HASH_ALGORITHM ||
    typeof envelope.pendingUnconfirmed !== 'boolean' ||
    typeof completeness.complete !== 'boolean' ||
    (completeness.label !== 'complete' && completeness.label !== 'partial') ||
    (completeness.label === 'partial' &&
      (completeness.complete || typeof envelope.partialLabel !== 'string' || !envelope.partialLabel))) {
    return { ok: false, reason: 'invalid-envelope', completeness };
  }
  if (expectedScope && (typeof expectedScope.uid !== 'string' || !expectedScope.uid ||
    typeof expectedScope.generation !== 'string' || !expectedScope.generation ||
    envelope.scope.uid !== expectedScope.uid || envelope.scope.generation !== expectedScope.generation)) {
    return { ok: false, reason: 'scope-mismatch', completeness };
  }
  const payloadValidation = validateBackupPayload(envelope.data);
  if (!payloadValidation.ok) return { ok: false, reason: 'invalid-data', completeness };
  try {
    const expected = sha256Utf8(canonicalJson(hashable(envelope)));
    if (expected !== envelope.contentHash) {
      return { ok: false, reason: 'content-hash-mismatch', completeness };
    }
  } catch {
    return { ok: false, reason: 'invalid-content', completeness };
  }
  return { ok: true, completeness };
}

/** Read-only impact preview for a verified envelope or legacy JSON backup. */
export function previewRestore(envelope, current = {}) {
  const validation = validateBackupEnvelope(envelope);
  if (!validation.ok) {
    return { changes: null, conflicts: [{ reason: validation.reason }], complete: false };
  }
  const incoming = envelope.format === FORMAT ? envelope.data : envelope;
  const changes = previewRestoreImpact(current, incoming);
  const currentRecords = normalizeStateRecords(current);
  const incomingRecords = normalizeStateRecords(incoming);
  for (const kind of ['retaFinalBlocos', 'meta', 'tombstones']) {
    const before = currentRecords[kind];
    const after = incomingRecords[kind];
    const counts = { current: 0, incoming: 0, added: 0, removed: 0, kept: 0, changed: 0 };
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      // Archive and reviews already have their own rows in the preview.
      if (kind === 'meta' && id === '$root') continue;
      const hadRecord = Object.hasOwn(before, id);
      const hasRecord = Object.hasOwn(after, id);
      if (hadRecord) counts.current += 1;
      if (hasRecord) counts.incoming += 1;
      if (!hadRecord) counts.added += 1;
      else if (!hasRecord) counts.removed += 1;
      else {
        const comparable = record => {
          if (kind !== 'meta' || id !== 'planejamento' || !record?.retaFinal) return record;
          return { ...record, retaFinal: { ...record.retaFinal, blocos: [] } };
        };
        if (canonicalJson(comparable(before[id])) === canonicalJson(comparable(after[id]))) counts.kept += 1;
        else counts.changed += 1;
      }
    }
    changes.collections[kind] = counts;
    for (const key of Object.keys(counts)) changes.totals[key] += counts[key];
  }
  changes.totals.preserved = changes.totals.kept;
  changes.destructive = changes.totals.removed > 0;
  const conflicts = [];
  for (const [collection, counts] of Object.entries(changes.collections)) {
    if (counts.changed > 0) conflicts.push({ reason: 'existing-record-changed', collection, count: counts.changed });
  }
  if (envelope.format === FORMAT && envelope.pendingUnconfirmed) {
    conflicts.push({ reason: 'pending-unconfirmed' });
  }
  if (validation.completeness.label === 'partial') conflicts.push({ reason: 'partial-backup' });
  if (changes.collections.tombstones.removed > 0) conflicts.push({ reason: 'existing-deletion' });
  const blockingReasons = [...new Set(conflicts.map(conflict => conflict.reason))];
  return {
    changes,
    conflicts,
    blockingReasons,
    complete: validation.completeness.complete === true,
  };
}

/** Keep recovery scoped to the active simple session and require an online transaction. */
export function createSimpleRestoreAdapter(runtime, persistPreRestoreBackup) {
  const readProjection = () => {
    const projection = runtime.projection;
    const session = runtime.session.scope;
    if (!projection || session.uid !== projection.scope.uid ||
      session.generation !== projection.scope.generation) {
      throw new Error('The active backup scope has changed.');
    }
    return projection;
  };
  const getStateFingerprint = () => {
    const projection = readProjection();
    return sha256Utf8(canonicalJson({
      scope: projection.scope, records: projection.data,
      source: getCompleteness(projection).source,
      epoch: runtime.session.scope.epoch, revision: runtime.repository.getWriteRevision(),
    }));
  };
  const createPreRestoreBackup = () => {
    const projection = readProjection();
    return buildBackupEnvelope({ projection, scope: projection.scope, fromProjection: true });
  };

  return {
    restoreOnly: true,
    getStateFingerprint,
    createPreRestoreBackup,
    persistPreRestoreBackup,
    async readSnapshot() {
      const backup = await createPreRestoreBackup();
      return { scope: backup.scope, recovery: backup.data };
    },
    async restore(envelope, { expectedFingerprint }) {
      const projection = readProjection();
      const repository = runtime.repository;
      const matchesPreviewState = () => {
        try {
          return globalThis.navigator?.onLine !== false &&
            getCompleteness(readProjection()).source === 'server' &&
            getStateFingerprint() === expectedFingerprint;
        } catch {
          return false;
        }
      };
      const validation = validateBackupEnvelope(envelope, { expectedScope: projection.scope });
      if (!matchesPreviewState() || !isBackupEnvelope(envelope) || !validation.ok ||
        validation.completeness.complete !== true || envelope.pendingUnconfirmed ||
        (await repository.confirmPending()).status !== 'confirmed' ||
        (await repository.listRecoveryDrafts()).length) {
        throw new Error('Restore requires the current confirmed server state and no recovery drafts.');
      }
      const backup = await createPreRestoreBackup();
      const preview = previewRestore(envelope, backup.data);
      if (!matchesPreviewState() || !preview.complete || preview.blockingReasons.length) {
        throw new Error('The backup no longer matches a safe restore preview.');
      }

      const before = normalizeStateRecords(backup.data);
      const command = buildCommand({
        scope: projection.scope, action: 'restore-backup', origin: 'user',
        input: { beforeState: backup.data, afterState: envelope.data },
        projection: { ...projection, data: before },
      });
      if (!command) return true;
      const writes = command.writes || [command];
      const blockedIds = new Set(Object.values(projection.data.tombstones).map(item =>
        String(item.id ?? item.entityId ?? item.key)));
      if (command.conflicts?.length || writes.some(write =>
        (write.kind === 'tombstones' && write.action !== 'create') ||
        (write.action === 'create' && blockedIds.has(String(write.data?.id ?? write.docId))))) {
        throw new Error('Restore conflicts with an existing deletion or a newer record.');
      }
      const preconditions = writes.map(write => {
        const records = projection.data[write.kind];
        const migratedId = encodeURIComponent(write.docId);
        if (!Object.hasOwn(records, write.docId) && Object.hasOwn(records, migratedId)) {
          write.docId = migratedId;
        }
        const expected = Object.hasOwn(records, write.docId) ? records[write.docId] : null;
        if ((write.action === 'create') !== (expected === null)) {
          throw new Error('Restore conflicts with a stored record identity.');
        }
        return { kind: write.kind, docId: write.docId, expected };
      });
      const canContinue = ({ batchIndex = 0 } = {}) => {
        try {
          if (globalThis.navigator?.onLine === false) return false;
          const current = readProjection();
          if (Object.values(current.errorsByKind || {}).some(Boolean)) return false;
          return batchIndex === 0 ? matchesPreviewState() : true;
        } catch {
          return false;
        }
      };
      await repository.restoreFromBackup({
        uid: projection.scope.uid, generation: projection.scope.generation,
        intentId: command.intentId, writes, preconditions,
      }, canContinue);
      return true;
    },
  };
}
