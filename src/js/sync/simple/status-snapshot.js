const STATE_MAP = Object.freeze({
  synced: 'sincronizado',
  syncing: 'sincronizando',
  local: 'salvo-neste-dispositivo',
  attention: 'atencao-necessaria',
});

const RESULT_STATUSES = new Set([
  'confirmed', 'pending', 'conflict', 'rejected', 'unknown',
  'attention', 'blocked', 'error', 'unavailable', 'noop',
]);
const CHANGE_ACTIONS = new Set(['create', 'delete', 'modify']);

let latest = null;

function text(value, max = 160) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized ? normalized.slice(0, max) : null;
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function isoTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function sanitizeConflicts(conflicts) {
  if (!Array.isArray(conflicts)) return [];
  return conflicts.slice(0, 80).map(conflict => ({
    kind: text(conflict?.kind, 40) || 'unknown',
    docId: text(conflict?.docId, 120) || '',
    path: text(conflict?.path, 100),
    reason: text(conflict?.reason, 60) || 'conflict',
  })).filter(conflict => conflict.kind && conflict.reason);
}

function sanitizeGrouped(entries, key) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 24).map(entry => ({
    [key]: text(entry?.[key], 60) || 'other',
    count: count(entry?.count),
  })).filter(entry => entry.count > 0);
}

function sanitizeChangeSummary(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 24).map(entry => ({
    kind: text(entry?.kind, 40) || 'unknown',
    action: CHANGE_ACTIONS.has(entry?.action) ? entry.action : 'modify',
    count: count(entry?.count),
  })).filter(entry => entry.count > 0);
}

function sanitizeAffectedPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;
  const planId = text(plan.planId, 120);
  const tipo = text(plan.tipo, 40);
  const name = text(plan.name, 140);
  if (!planId && !tipo && !name) return null;
  return {
    planId,
    name,
    tipo,
    revision: Number.isSafeInteger(plan.revision) ? plan.revision : null,
    blockCount: Number.isSafeInteger(plan.blockCount) ? Math.max(0, plan.blockCount) : null,
    removedBlocks: Number.isSafeInteger(plan.removedBlocks) ? Math.max(0, plan.removedBlocks) : null,
    affectsCurrentPlan: typeof plan.affectsCurrentPlan === 'boolean' ? plan.affectsCurrentPlan : null,
  };
}

function groupedCounts(values, key) {
  const counts = new Map();
  for (const value of values) {
    const label = text(String(value || ''), 60) || 'other';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, amount]) => ({ [key]: label, count: amount }));
}

function changeKind(change) {
  const hasBefore = Object.hasOwn(change || {}, 'before') &&
    change.before !== undefined && change.before !== null;
  const hasAfter = Object.hasOwn(change || {}, 'after') &&
    change.after !== undefined && change.after !== null;
  if (hasBefore && !hasAfter) return 'delete';
  if (!hasBefore && hasAfter) return 'create';
  return 'modify';
}

/** Summarize durable drafts without copying academic records into runtime status. */
export function summarizeRecoveryDrafts(drafts, projection) {
  if (!Array.isArray(drafts)) return [];
  const currentPlan = projection?.data?.meta?.planejamento;
  const currentPlanId = currentPlan?.planId ? String(currentPlan.planId) : null;
  return drafts.map(draft => {
    const source = draft?.command || draft || {};
    const recovery = source?.recoveryDraft || {};
    const conflicts = Array.isArray(source?.conflicts) ? source.conflicts
      : Array.isArray(recovery?.conflicts) ? recovery.conflicts : [];
    const changes = Array.isArray(recovery?.changes) ? recovery.changes : [];
    const safeConflicts = conflicts.map(conflict => ({
      kind: text(String(conflict?.kind || 'unknown'), 40) || 'unknown',
      docId: text(String(conflict?.docId || ''), 120) || '',
      path: conflict?.path ? text(String(conflict.path), 100) : null,
      reason: text(String(conflict?.reason || 'conflict'), 60) || 'conflict',
    }));
    const groupedChanges = new Map();
    let removedBlocks = 0;
    for (const change of changes) {
      const kind = text(String(change?.kind || 'unknown'), 40) || 'unknown';
      const action = changeKind(change);
      const key = `${kind}\u0000${action}`;
      groupedChanges.set(key, {
        kind,
        action,
        count: (groupedChanges.get(key)?.count || 0) + 1,
      });
      if (kind === 'retaFinalBlocos' && action === 'delete') removedBlocks += 1;
    }
    const planChange = changes.find(change =>
      change?.kind === 'meta' && change?.docId === 'planejamento');
    const planSource = planChange?.before?.planId ? planChange.before
      : planChange?.after?.planId ? planChange.after : null;
    let affectedPlan = null;
    if (planSource) {
      const planId = text(String(planSource.planId), 120);
      const blocks = planSource.retaFinal?.blocos;
      affectedPlan = {
        planId,
        name: text(planSource.retaFinal?.nome, 140),
        tipo: text(planSource.tipo, 40),
        revision: Number.isSafeInteger(planSource.revision) ? planSource.revision : null,
        blockCount: Array.isArray(blocks) ? blocks.length : null,
        removedBlocks,
        affectsCurrentPlan: planId && currentPlanId ? planId === currentPlanId : null,
      };
    }
    return {
      intentId: text(String(draft?.intentId || ''), 120) || '',
      action: text(String(source?.action || 'action'), 80) || 'action',
      createdAt: typeof draft?.createdAt === 'string' ? draft.createdAt : null,
      conflicts: safeConflicts,
      conflictCount: safeConflicts.length,
      conflictReasons: groupedCounts(safeConflicts.map(conflict => conflict.reason), 'reason'),
      conflictKinds: groupedCounts(safeConflicts.map(conflict => conflict.kind), 'kind'),
      changesCount: changes.length,
      changeSummary: [...groupedChanges.values()]
        .sort((left, right) => left.kind.localeCompare(right.kind) || left.action.localeCompare(right.action)),
      affectedPlan,
      confirmationState: 'unconfirmed',
    };
  }).filter(draft => draft.intentId);
}

function sanitizeDraft(draft) {
  const conflicts = sanitizeConflicts(draft?.conflicts);
  const conflictCount = Math.max(count(draft?.conflictCount), conflicts.length);
  return {
    intentId: text(draft?.intentId, 120) || '',
    action: text(draft?.action, 80) || 'action',
    createdAt: isoTimestamp(draft?.createdAt),
    conflicts,
    conflictCount,
    conflictReasons: sanitizeGrouped(draft?.conflictReasons, 'reason'),
    conflictKinds: sanitizeGrouped(draft?.conflictKinds, 'kind'),
    changesCount: count(draft?.changesCount),
    changeSummary: sanitizeChangeSummary(draft?.changeSummary),
    affectedPlan: sanitizeAffectedPlan(draft?.affectedPlan),
    confirmationState: 'unconfirmed',
  };
}

function sanitizeResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const raw = String(result.status ?? result.state ?? '').toLowerCase();
  const status = RESULT_STATUSES.has(raw) ? raw : 'unknown';
  const codeValue = result.code ?? result.error?.code ?? null;
  const code = typeof codeValue === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(codeValue)
    ? codeValue : null;
  return {
    status,
    detail: text(result.detail ?? result.reason ?? null, 180),
    code,
    at: isoTimestamp(result.observedAt),
  };
}

function sanitizeCompleteness(completeness, projection) {
  if (!completeness || typeof completeness !== 'object') return null;
  const list = value => (Array.isArray(value) ? value.map(item => text(item, 40)).filter(Boolean) : []);
  const pendingByKind = projection?.pendingByKind || {};
  const errorsByKind = projection?.errorsByKind || {};
  return {
    complete: completeness.complete === true,
    source: text(completeness.source, 40) || 'unknown',
    completeKinds: list(completeness.completeKinds),
    missingKinds: list(completeness.missingKinds),
    pendingKinds: list(completeness.pendingKinds).length
      ? list(completeness.pendingKinds)
      : Object.keys(pendingByKind).filter(kind => pendingByKind[kind] === true),
    errorKinds: list(completeness.errorKinds).length
      ? list(completeness.errorKinds)
      : Object.keys(errorsByKind).filter(kind => errorsByKind[kind] === true),
  };
}

/** Keep the simple runtime status separate from the retired V1 outbox status. */
export function setSimpleStatusSnapshot(status) {
  if (!status || typeof status !== 'object') return;
  const state = STATE_MAP[status.state] || 'atencao-necessaria';
  const recoveryDrafts = Array.isArray(status.recoveryDrafts)
    ? status.recoveryDrafts.map(sanitizeDraft).filter(draft => draft.intentId)
    : [];
  const conflictCount = Math.max(
    count(status.conflicts?.count),
    count(status.conflictCount),
    recoveryDrafts.length,
  );
  const operationResult = Object.hasOwn(status, 'lastOperationResult')
    ? status.lastOperationResult : status.result;
  latest = {
    state,
    label: status.label || 'Atenção necessária',
    message: status.detail || status.message || 'Revise a sincronização.',
    ariaLive: state === 'atencao-necessaria' ? 'assertive' : 'polite',
    pendingCount: 0,
    conflictCount,
    recoveryDrafts,
    authority: 'simple',
    completeness: sanitizeCompleteness(status.completeness, status.projection),
    lastServerConfirmedAt: isoTimestamp(status.lastServerConfirmedAt),
    lastOperationResult: sanitizeResult(operationResult),
    manualResult: sanitizeResult(status.manualResult),
  };
}

export function getSimpleStatusSnapshot() {
  return latest;
}
