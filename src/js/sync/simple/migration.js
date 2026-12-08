import { auditBusinessEquivalence, convertBackupV12, reconstituteBackupV12 } from '../v1-next/backup-codec.js';
import { sha256Utf8 } from '../v1-next/sha256.js';

const clone = value => value === undefined ? undefined : structuredClone(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function sourceState(localSnapshots) {
  const first = Array.isArray(localSnapshots) ? localSnapshots[0] : localSnapshots;
  if (!isObject(first)) return null;
  if (isObject(first.state)) return clone(first.state);
  if (isObject(first.payload) && first.payload.schemaVersion) return clone(first.payload);
  if (isObject(first.data) && first.data.schemaVersion) return clone(first.data);
  return first.schemaVersion ? clone(first) : null;
}

function snapshotComplete(localSnapshots) {
  const first = Array.isArray(localSnapshots) ? localSnapshots[0] : localSnapshots;
  if (!isObject(first)) return false;
  if (first.complete === false || first.completeness?.complete === false) return false;
  if (first.complete === true || first.completeness?.complete === true) return true;
  return Boolean(first.state || first.payload || first.data || first.schemaVersion);
}

function sortedRecords(records) {
  return Object.entries(records || {}).flatMap(([collection, items]) =>
    (items || []).map(record => ({ collection, ...clone(record) })))
    .sort((a, b) => a.collection.localeCompare(b.collection) ||
      String(a.entityType).localeCompare(String(b.entityType)) ||
      String(a.entityId).localeCompare(String(b.entityId)));
}

function recordHash(record) {
  return sha256Utf8(canonical({ collection: record.collection, entityType: record.entityType,
    entityId: record.entityId, path: record.path, data: record.data }));
}

function tombstonedBlockIds(records) {
  return (records?.tombstones || []).map(record => record.data).filter(Boolean).map(item => {
    const collection = item.collection || item.entityType || item.type;
    const id = item.id ?? item.entityId ?? item.key;
    return collection === 'retaFinalBlocos' ? String(id) : null;
  }).filter(Boolean);
}

export function convertLegacy({ scope, localSnapshots, remoteRecords, receipts = [], conflicts = [] } = {}) {
  if (!isObject(scope) || !scope.uid || !scope.generation) {
    throw new TypeError('Migration requires uid and generation scope.');
  }
  let state = sourceState(localSnapshots);
  if (!state && remoteRecords) {
    state = reconstituteBackupV12(remoteRecords);
  }
  if (!state) throw new TypeError('Migration source is unavailable.');
  const converted = convertBackupV12(state);
  const records = clone(converted.records);
  const deletedBlocks = tombstonedBlockIds(records);
  records.retaFinalBlocos = records.retaFinalBlocos.filter(record => !deletedBlocks.includes(String(record.entityId)));
  const unresolved = [];
  for (const receipt of receipts || []) {
    const status = String(receipt?.status || receipt?.state || '').toLowerCase();
    if (!['confirmed', 'acknowledged', 'acked'].includes(status)) {
      unresolved.push({ type: status.includes('ambig') ? 'ambiguous-ack' : 'unsent', receiptId: receipt?.id || receipt?.intentId });
    }
  }
  for (const conflict of conflicts || []) {
    if (conflict?.status !== 'resolved') unresolved.push({ type: 'conflict', conflictId: conflict?.id });
  }
  const complete = snapshotComplete(localSnapshots) && unresolved.length === 0;
  const ordered = sortedRecords(records);
  const manifest = {
    schemaVersion: converted.manifestDraft.schemaVersion,
    digestAlgorithm: 'SHA-256',
    businessDigest: converted.manifestDraft.businessDigest,
    counts: converted.manifestDraft.counts,
    collectionDigests: converted.manifestDraft.collectionDigests,
    records: ordered.map(record => ({ collection: record.collection, entityType: record.entityType,
      entityId: record.entityId, hash: recordHash(record) })),
    deletedIds: deletedBlocks.map(id => `retaFinalBlocos:${id}`).sort(),
    planIds: [state.planejamento?.planId, converted.manifestDraft.planId].filter(Boolean),
    revision: Number(state.planejamento?.revision) || null,
    complete,
    cutoverBlocked: !complete || unresolved.length > 0 || conflicts.some(conflict => conflict?.status !== 'resolved'),
  };
  manifest.hash = sha256Utf8(canonical(manifest));
  return {
    records,
    manifest,
    decisions: receipts.map(receipt => ({ receiptId: receipt?.id || receipt?.intentId,
      decision: ['confirmed', 'acknowledged', 'acked'].includes(String(receipt?.status || '').toLowerCase())
        ? 'confirmed' : 'preserved' })),
    decisionByReceipt: Object.fromEntries(receipts.map(receipt => [receipt?.id || receipt?.intentId,
      ['confirmed', 'acknowledged', 'acked'].includes(String(receipt?.status || '').toLowerCase())
        ? 'confirmed' : 'unresolved'])),
    conflicts: clone(conflicts),
    unresolved,
  };
}

export function verifySemanticEquivalence(source, converted) {
  try {
    const reconstructed = reconstituteBackupV12(converted.records);
    return auditBusinessEquivalence(source, reconstructed);
  } catch (error) {
    return { ok: false, differences: [{ path: '$', kind: 'invalid-conversion', reason: error.message }] };
  }
}

export function planRollback({ source, target, postCutoverChanges = [] } = {}) {
  if (!source || !target) {
    return { mode: 'blocked', reason: 'source-and-target-required', steps: [] };
  }
  if (Array.isArray(postCutoverChanges) && postCutoverChanges.length > 0) {
    return {
      mode: 'forward-recovery',
      reason: 'post-cutover-changes-must-be-preserved',
      steps: ['freeze-writers', 'export-post-cutover-changes', 'forward-fix-or-reverse-convert'],
    };
  }
  return {
    mode: 'reverse-conversion',
    reason: 'no-post-cutover-changes',
    steps: ['verify-source-and-target', 'reverse-conversion', 'validate-equivalence'],
  };
}

