import { auditBusinessEquivalence, convertBackupV12, reconstituteBackupV12 } from '../v1-next/backup-codec.js';
import { applyPlanRevisionToState, resolveVisiblePlanRevision } from '../v1-next/reta-final.js';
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
  const snapshots = Array.isArray(localSnapshots) ? localSnapshots : [localSnapshots];
  if (!snapshots.length) return false;
  return snapshots.every(first => {
    if (!isObject(first)) return false;
    if (first.complete === false || first.completeness?.complete === false) return false;
    if (first.complete === true || first.completeness?.complete === true) return true;
    return Boolean(first.state || first.payload || first.data || first.schemaVersion);
  });
}

function statesFromSnapshots(localSnapshots) {
  const snapshots = Array.isArray(localSnapshots) ? localSnapshots : [localSnapshots];
  return snapshots.map(sourceState).filter(Boolean);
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
    const collection = item.collection || item.entityType || item.type || item.col;
    const id = item.id ?? item.entityId ?? item.key;
    return collection === 'retaFinalBlocos' ? String(id) : null;
  }).filter(Boolean);
}

function legacyBlockIds(state) {
  const sources = [state?.syncTombstones, state?.config?.entityTombstones];
  const ids = [];
  for (const entries of sources) {
    if (Array.isArray(entries)) {
      for (const item of entries) {
        const collection = item?.collection || item?.entityType || item?.type || item?.col;
        const id = item?.id ?? item?.entityId ?? item?.key;
        if (collection === 'retaFinalBlocos' && id !== undefined) ids.push(String(id));
      }
    } else if (isObject(entries)) {
      for (const [key, value] of Object.entries(entries)) {
        if (value === null || value === undefined) {
          if (key.startsWith('retaFinalBlocos:')) ids.push(key.slice('retaFinalBlocos:'.length));
          continue;
        }
        if (isObject(value)) {
          const collection = value.collection || value.entityType || value.type || value.col;
          const id = value.id ?? value.entityId ?? value.key;
          if (collection === 'retaFinalBlocos' && id !== undefined) ids.push(String(id));
          else if ((collection === undefined || collection === null) &&
            key.startsWith('retaFinalBlocos:')) ids.push(key.slice('retaFinalBlocos:'.length));
        } else if (key.startsWith('retaFinalBlocos:')) {
          ids.push(key.slice('retaFinalBlocos:'.length));
        }
      }
    }
  }
  return [...new Set(ids)];
}

function stateWithoutBlocks(state, ids) {
  if (!ids.length) return state;
  const next = clone(state);
  const blocks = next?.planejamento?.retaFinal?.blocos;
  if (Array.isArray(blocks)) {
    next.planejamento.retaFinal.blocos = blocks.filter(block => !ids.includes(String(block?.id)));
  }
  return next;
}

function mergeRecordSets(states, conflicts) {
  const merged = {};
  states.forEach((state, index) => {
    const converted = convertBackupV12(state);
    for (const [collection, items] of Object.entries(converted.records)) {
      merged[collection] ||= [];
      const byKey = new Map(merged[collection].map(record => [`${record.entityType}:${record.entityId}`, record]));
      for (const record of items) {
        const key = `${record.entityType}:${record.entityId}`;
        const existing = byKey.get(key);
        if (existing && canonical(existing.data) !== canonical(record.data)) {
          conflicts.push({ type: 'snapshot-conflict', snapshotIndex: index, key,
            existing: clone(existing.data), incoming: clone(record.data) });
        } else if (!existing) {
          byKey.set(key, clone(record));
          merged[collection].push(clone(record));
        }
      }
    }
  });
  return merged;
}

export function convertLegacy({ scope, localSnapshots, remoteRecords, receipts = [], conflicts = [],
  planRevision = null } = {}) {
  if (!isObject(scope) || !scope.uid || !scope.generation) {
    throw new TypeError('Migration requires uid and generation scope.');
  }
  let state = sourceState(localSnapshots);
  if (!state && remoteRecords) {
    state = reconstituteBackupV12(remoteRecords);
  }
  if (!state) throw new TypeError('Migration source is unavailable.');
  let states = statesFromSnapshots(localSnapshots);
  if (!states.length && state) states = [state];
  if (planRevision && states.length) {
    try {
      const revision = resolveVisiblePlanRevision(planRevision.pointer, planRevision.records);
      states = states.map(candidate => applyPlanRevisionToState(candidate, revision, {
        pointerCommit: planRevision.pointer?.committedAt,
        planningCommit: planRevision.planningCommit,
      }));
      state = states[0];
    } catch (error) {
      conflicts.push({ type: 'plan-revision-incomplete', reason: error?.code || error?.message });
    }
  }
  const unresolved = [];
  const mergedConflicts = clone(conflicts);
  const rawSnapshots = clone(localSnapshots);
  const snapshotCount = states.length;
  const allSnapshots = snapshotCount > 1 ? clone(states) : undefined;
  if (states.length > 1) {
    unresolved.push({ type: 'multiple-snapshots', count: states.length });
    states = [states[0]];
  }
  const deletedBlockIds = legacyBlockIds(states[0]);
  const convertibleState = stateWithoutBlocks(states[0], deletedBlockIds);
  const converted = convertBackupV12(convertibleState);
  const records = clone(converted.records);
  const deletedBlocks = tombstonedBlockIds(records).concat(deletedBlockIds);
  for (const receipt of receipts || []) {
    const status = String(receipt?.status || receipt?.state || '').toLowerCase();
    if (!['confirmed', 'acknowledged', 'acked'].includes(status)) {
      unresolved.push({ type: status.includes('ambig') ? 'ambiguous-ack' : 'unsent', receiptId: receipt?.id || receipt?.intentId });
    }
  }
  for (const conflict of mergedConflicts) {
    if (conflict?.status !== 'resolved') unresolved.push({ type: 'conflict', conflictId: conflict?.id });
  }
  const complete = snapshotComplete(localSnapshots) && unresolved.length === 0;
  const ordered = sortedRecords(records);
  const countsByCollection = Object.fromEntries(Object.entries(records).map(([collection, items]) => [collection, items.length]));
  const collectionDigests = Object.fromEntries(Object.entries(records).map(([collection, items]) =>
    [collection, sha256Utf8(canonical([...items].sort((a, b) =>
      String(a.entityType).localeCompare(String(b.entityType)) || String(a.entityId).localeCompare(String(b.entityId)))))]));
  const manifest = {
    schemaVersion: converted.manifestDraft.schemaVersion,
    digestAlgorithm: 'SHA-256',
    businessDigest: sha256Utf8(canonical(ordered)),
    counts: { total: Object.values(countsByCollection).reduce((sum, count) => sum + count, 0), byCollection: countsByCollection },
    collectionDigests,
    records: ordered.map(record => ({ collection: record.collection, entityType: record.entityType,
      entityId: record.entityId, hash: recordHash(record) })),
    deletedIds: deletedBlocks.map(id => `retaFinalBlocos:${id}`).sort(),
    planIds: [state.planejamento?.planId, converted.manifestDraft.planId, planRevision?.pointer?.planId].filter(Boolean),
    revision: Number(state.planejamento?.revision || planRevision?.pointer?.revision) || null,
    complete,
    cutoverBlocked: !complete || unresolved.length > 0 || mergedConflicts.some(conflict => conflict?.status !== 'resolved'),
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
    conflicts: mergedConflicts,
    unresolved,
    recovery: { receipts: clone(receipts), conflicts: mergedConflicts, snapshots: rawSnapshots || allSnapshots },
  };
}

export function verifySemanticEquivalence(source, converted) {
  try {
    const normalizedSource = clone(source);
    const deleted = (converted.manifest?.deletedIds || [])
      .filter(value => value.startsWith('retaFinalBlocos:'))
      .map(value => value.slice('retaFinalBlocos:'.length));
    if (deleted.length && Array.isArray(normalizedSource?.planejamento?.retaFinal?.blocos)) {
      normalizedSource.planejamento.retaFinal.blocos =
        normalizedSource.planejamento.retaFinal.blocos.filter(block => !deleted.includes(String(block?.id)));
    }
    const reconstructed = reconstituteBackupV12(converted.records);
    return auditBusinessEquivalence(normalizedSource, reconstructed);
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
  if (!isObject(source.state) || !isObject(target.state) ||
    source.state.schemaVersion !== 12 || target.state.schemaVersion !== 12) {
    return { mode: 'blocked', reason: 'rollback-states-required', steps: [] };
  }
  try {
    convertBackupV12(structuredClone(source.state));
    convertBackupV12(structuredClone(target.state));
  } catch {
    return { mode: 'blocked', reason: 'invalid-rollback-state', steps: [] };
  }
  const equivalence = auditBusinessEquivalence(source.state, target.state);
  if (!equivalence.ok) {
    return { mode: 'blocked', reason: 'semantic-equivalence-failed', steps: equivalence.differences };
  }
  if (!source.manifestHash || !target.manifestHash ||
    target.sourceManifestHash !== source.manifestHash ||
    target.semanticEquivalence?.targetHash !== target.manifestHash ||
    target.semanticEquivalence?.ok !== true ||
    !Array.isArray(target.semanticEquivalence.differences) ||
    target.semanticEquivalence.differences.length > 0) {
    return { mode: 'blocked', reason: 'semantic-equivalence-not-proven', steps: [] };
  }
  return {
    mode: 'reverse-conversion',
    reason: 'no-post-cutover-changes',
    steps: ['verify-source-and-target', 'reverse-conversion', 'validate-equivalence'],
  };
}

