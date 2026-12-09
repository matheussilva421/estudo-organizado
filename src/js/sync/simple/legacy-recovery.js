import { normalizeStateRecords } from './domain-commands.js';
import { getCompleteness } from './projection.js';
import {
  listLegacyRecoveryScopes,
  readLegacyRecoveryData,
} from '../v1-next/local.js';

const KINDS = new Set(['editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones']);
const OUTSTANDING = new Set(['pending', 'in-flight', 'retry', 'conflict']);
const MATERIAL_CONFLICT = new Set(['same-field-edit', 'delete-vs-existing',
  'delete-vs-stale-edit', 'create-vs-existing', 'ambiguous-ack', 'ambiguous-base',
  'field-removal-requires-review', 'legacy-conflict', 'unsupported-entity']);

const clone = value => value === undefined ? undefined : structuredClone(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

function stable(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function same(first, second) {
  return stable(first) === stable(second);
}

function readPath(value, path) {
  let current = value;
  for (const segment of path.split('.')) {
    if (!isRecord(current) || !own(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function flattenDiff(before, after, prefix = '', changes = {}) {
  if (same(before, after)) return changes;
  if (isRecord(before) && isRecord(after)) {
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      flattenDiff(before[key], after[key], prefix ? `${prefix}.${key}` : key, changes);
    }
    return changes;
  }
  if (prefix) changes[prefix] = { before: clone(before), after: clone(after) };
  return changes;
}

function entityTarget(operation) {
  const collection = operation?.collection;
  if (!KINDS.has(collection)) return null;
  let docId = operation?.entityId ?? operation?.docId;
  if (docId === undefined || docId === null) return null;
  docId = String(docId);
  if (!docId || docId.includes('/')) return null;
  if (collection === 'habitos' && !docId.includes(':') &&
    typeof operation.entityType === 'string' && operation.entityType.startsWith('habito.')) {
    docId = `${operation.entityType.slice('habito.'.length)}:${docId}`;
  }
  return { kind: collection, docId };
}

function stableIntentId(legacyGeneration, entityKey, opId, reason) {
  const source = stable({ legacyGeneration, entityKey, opId, reason });
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `legacy_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function intent({ uid, generation, legacyGeneration, kind, docId, entityKey, opId,
  status, reason, conflicts = [], pendingWrites = [], pendingPreconditions = [],
  changes = [] }) {
  return {
    uid,
    generation,
    legacyGeneration,
    entityKey,
    kind,
    docId,
    status,
    reason,
    intentId: stableIntentId(legacyGeneration, entityKey || `${kind}:${docId}`, opId, reason),
    conflicts: clone(conflicts),
    pendingWrites: clone(pendingWrites),
    pendingPreconditions: clone(pendingPreconditions),
    changes: clone(changes),
  };
}

function conflict({ uid, generation, legacyGeneration, kind, docId, entityKey, opId, reason,
  local, remote, path, base, changes, conflictReason = reason }) {
  return intent({
    uid, generation, legacyGeneration, kind, docId, entityKey, opId,
    status: 'conflict', reason,
    conflicts: [{ kind, docId, path: path || '$record', reason: conflictReason,
      base: clone(base), local: clone(local), remote: clone(remote) }],
    changes,
  });
}

function conflictChanges(kind, docId, local, remote) {
  return [{ kind, docId, before: clone(remote), after: clone(local) }];
}

function planForOperation({ uid, generation, legacyGeneration, operation, local, remote,
  records, conflicts }) {
  const target = entityTarget(operation);
  if (!target) {
    return intent({
      uid, generation, legacyGeneration, kind: 'meta', docId: 'unsupported',
      entityKey: operation.entityKey || 'unsupported', opId: operation.opId,
      status: 'conflict', reason: 'unsupported-entity',
      conflicts: [{ kind: 'meta', docId: 'unsupported', path: '$record',
        reason: 'unsupported-entity', local: null, remote: null }],
    });
  }
  const { kind, docId } = target;
  const openConflict = (conflicts || []).find(row => row.entityKey === operation.entityKey &&
    row.status !== 'resolved');
  const localFromState = records[kind]?.[docId];
  const localRecord = local !== undefined ? local : (operation.action === 'delete' ? undefined :
    (localFromState || operation.data));

  if (operation.status === 'conflict') {
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'legacy-conflict', local: localRecord, remote,
      changes: conflictChanges(kind, docId, localRecord, remote),
    });
  }

  if (openConflict) {
    const localVersion = openConflict.localVersion?.record || openConflict.local || localRecord;
    const remoteVersion = openConflict.remoteVersion?.record || openConflict.remote || remote;
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'legacy-conflict', conflictReason: 'legacy-conflict',
      local: localVersion, remote: remoteVersion,
      changes: conflictChanges(kind, docId, localVersion, remoteVersion),
    });
  }

  if (operation.action === 'delete') {
    if (remote === undefined || remote === null) {
      return intent({ uid, generation, legacyGeneration, kind, docId,
        entityKey: operation.entityKey, opId: operation.opId, status: 'already-applied',
        reason: 'delete-already-applied' });
    }
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'delete-vs-existing', local: null, remote,
      changes: conflictChanges(kind, docId, null, remote),
    });
  }

  if (!isRecord(localRecord)) {
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'unsupported-entity', local: localRecord, remote,
      changes: conflictChanges(kind, docId, localRecord, remote),
    });
  }

  if (operation.status === 'in-flight') {
    if (remote && same(remote, localRecord)) {
      return intent({ uid, generation, legacyGeneration, kind, docId,
        entityKey: operation.entityKey, opId: operation.opId, status: 'already-applied',
        reason: 'ambiguous-ack-equivalent' });
    }
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'ambiguous-ack', local: localRecord, remote,
      changes: conflictChanges(kind, docId, localRecord, remote),
    });
  }

  if (remote === undefined || remote === null) {
    if (operation.baseRevision === 0 || operation.baseRecord === null ||
      operation.baseRecord === undefined) {
      return intent({
        uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
        opId: operation.opId, status: 'recoverable', reason: 'legacy-create',
        pendingWrites: [{ action: 'create', kind, docId, data: clone(localRecord) }],
        pendingPreconditions: [{ kind, docId, expected: null, paths: null }],
        changes: conflictChanges(kind, docId, localRecord, null),
      });
    }
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'delete-vs-stale-edit', local: localRecord, remote: null,
      changes: conflictChanges(kind, docId, localRecord, null),
    });
  }

  const base = operation.baseRecord?.data;
  if (!isRecord(base)) {
    return conflict({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, reason: 'ambiguous-base', local: localRecord, remote,
      changes: conflictChanges(kind, docId, localRecord, remote),
    });
  }

  const changed = flattenDiff(base, localRecord);
  const patch = {};
  const material = [];
  for (const [path, values] of Object.entries(changed)) {
    if (values.after === undefined) {
      material.push({ kind, docId, path, reason: 'field-removal-requires-review',
        base: clone(values.before), local: null, remote: clone(readPath(remote, path)) });
      continue;
    }
    const remoteValue = readPath(remote, path);
    if (!same(remoteValue, values.before)) {
      material.push({ kind, docId, path, reason: 'same-field-edit',
        base: clone(values.before), local: clone(values.after), remote: clone(remoteValue) });
      continue;
    }
    patch[path] = clone(values.after);
  }
  if (material.length) {
    return intent({
      uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
      opId: operation.opId, status: 'conflict', reason: 'same-field-edit',
      conflicts: material,
      changes: conflictChanges(kind, docId, localRecord, remote),
    });
  }
  if (!Object.keys(patch).length) {
    return intent({ uid, generation, legacyGeneration, kind, docId,
      entityKey: operation.entityKey, opId: operation.opId, status: 'already-applied',
      reason: 'already-equivalent' });
  }
  return intent({
    uid, generation, legacyGeneration, kind, docId, entityKey: operation.entityKey,
    opId: operation.opId, status: 'recoverable', reason: 'legacy-patch',
    pendingWrites: [{ action: 'patch', kind, docId, changes: patch }],
    pendingPreconditions: [{ kind, docId, expected: clone(remote),
      paths: Object.keys(patch).sort() }],
    changes: conflictChanges(kind, docId, localRecord, remote),
  });
}

/** Build a read-only recovery plan from durable legacy state and outbox. */
export function buildLegacyReturnPlan({ uid, generation, legacyGeneration, legacyState,
  operations = [], conflicts = [], remoteRecords = {} }) {
  if (typeof uid !== 'string' || !uid || typeof generation !== 'string' || !generation ||
    typeof legacyGeneration !== 'string' || !legacyGeneration) {
    throw new TypeError('Legacy recovery requires uid, generation and legacy generation.');
  }
  const records = normalizeStateRecords(legacyState || {});
  const outstanding = (Array.isArray(operations) ? operations : [])
    .filter(operation => operation && OUTSTANDING.has(operation.status) &&
      operation.uid === uid && operation.generationId === legacyGeneration)
    .sort((left, right) => (Number(left.sequence) || 0) - (Number(right.sequence) || 0) ||
      String(left.opId).localeCompare(String(right.opId)));
  const heads = new Map();
  for (const operation of outstanding) {
    const key = operation.entityKey || `${operation.entityType}:${operation.entityId}`;
    if (!heads.has(key)) heads.set(key, operation);
  }
  const openConflicts = (Array.isArray(conflicts) ? conflicts : [])
    .filter(row => row && row.uid === uid && row.generationId === legacyGeneration &&
      row.status !== 'resolved');
  const intents = [];
  for (const operation of heads.values()) {
    const target = entityTarget(operation);
    if (!target) {
      intents.push(planForOperation({ uid, generation, legacyGeneration, operation,
        records, conflicts: openConflicts }));
      continue;
    }
    const local = records[target.kind]?.[target.docId];
    const remote = remoteRecords?.[target.kind]?.[target.docId];
    intents.push(planForOperation({ uid, generation, legacyGeneration, operation,
      local, remote, records, conflicts: openConflicts }));
  }
  for (const row of openConflicts) {
    if (!row.entityKey) continue;
    if (heads.has(row.entityKey)) continue;
    const target = entityTarget(row);
    if (!target) continue;
    const local = row.localVersion?.record || row.local;
    const remote = row.remoteVersion?.record || row.remote || remoteRecords?.[target.kind]?.[target.docId];
    intents.push(conflict({
      uid, generation, legacyGeneration, kind: target.kind, docId: target.docId,
      entityKey: row.entityKey, opId: row.opId, reason: 'legacy-conflict',
      local, remote, changes: conflictChanges(target.kind, target.docId, local, remote),
    }));
  }
  const visible = intents.filter(item => item.status !== 'already-applied');
  return {
    available: visible.length > 0,
    uid,
    generation,
    legacyGeneration,
    intents: visible,
    summary: {
      total: intents.length,
      recoverable: intents.filter(item => item.status === 'recoverable').length,
      conflicts: intents.filter(item => item.status === 'conflict').length,
      alreadyApplied: intents.filter(item => item.status === 'already-applied').length,
    },
  };
}

export function recoveryCommandFor(intentRecord) {
  if (!intentRecord?.uid || !intentRecord?.generation || !intentRecord?.intentId) {
    throw new TypeError('Legacy recovery intent requires uid, generation and intentId.');
  }
  return {
    uid: intentRecord.uid,
    generation: intentRecord.generation,
    intentId: intentRecord.intentId,
    action: 'legacy-return',
    writes: [],
    conflicts: clone(intentRecord.conflicts || []),
    recoveryDraft: {
      uid: intentRecord.uid,
      generation: intentRecord.generation,
      intentId: intentRecord.intentId,
      action: 'legacy-return',
      legacyGeneration: intentRecord.legacyGeneration,
      entityKey: intentRecord.entityKey,
      kind: intentRecord.kind,
      docId: intentRecord.docId,
      status: intentRecord.status,
      reason: intentRecord.reason,
      changes: clone(intentRecord.changes || []),
      conflicts: clone(intentRecord.conflicts || []),
      pendingWrites: clone(intentRecord.pendingWrites || []),
      pendingPreconditions: clone(intentRecord.pendingPreconditions || []),
    },
  };
}

/** Persist each intent before any attempt, keeping the original evidence immutable. */
export async function preserveLegacyReturn({ repository, plan }) {
  if (!plan?.available || !Array.isArray(plan.intents) || !plan.intents.length) {
    return { preserved: 0, outcomes: [] };
  }
  if (typeof repository?.preserveConflict !== 'function' &&
    typeof repository?.saveRecoveryDraft !== 'function') {
    throw new TypeError('Legacy recovery requires a repository with recovery storage.');
  }
  const existing = typeof repository.listRecoveryDrafts === 'function'
    ? await repository.listRecoveryDrafts() : [];
  const known = new Set((existing || []).map(draft => draft.intentId));
  const outcomes = [];
  for (const item of plan.intents) {
    if (known.has(item.intentId)) continue;
    const command = recoveryCommandFor(item);
    const outcome = typeof repository.preserveConflict === 'function'
      ? await repository.preserveConflict(command)
      : await repository.saveRecoveryDraft(command);
    outcomes.push(outcome);
  }
  return { preserved: outcomes.length, outcomes };
}

/** Discover a late legacy return only after the simple server projection is complete. */
export async function discoverLegacyReturn({ uid, generation, projection,
  localApi = { listLegacyRecoveryScopes, readLegacyRecoveryData } } = {}) {
  if (typeof uid !== 'string' || !uid || typeof generation !== 'string' || !generation) {
    throw new TypeError('Legacy discovery requires uid and generation.');
  }
  let completeness;
  try { completeness = getCompleteness(projection); } catch { return null; }
  if (completeness.source !== 'server' || completeness.complete !== true) return null;
  const scopes = await localApi.listLegacyRecoveryScopes(uid);
  for (const scope of scopes) {
    // The active simple generation also has a local state row. Its pending
    // operations belong to this runtime, not to a late legacy client.
    if (scope.generationId === generation) continue;
    const data = await localApi.readLegacyRecoveryData(uid, scope.generationId);
    if (!data) continue;
    const plan = buildLegacyReturnPlan({
      uid,
      generation,
      legacyGeneration: scope.generationId,
      legacyState: data.state,
      operations: data.operations,
      conflicts: data.conflicts,
      remoteRecords: projection.data || {},
    });
    if (plan.available) return plan;
  }
  return null;
}

export function isMaterialLegacyConflict(conflictValue) {
  return MATERIAL_CONFLICT.has(conflictValue?.reason);
}
