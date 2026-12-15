const STATE_MAP = Object.freeze({
  synced: 'sincronizado',
  syncing: 'sincronizando',
  local: 'salvo-neste-dispositivo',
  attention: 'atencao-necessaria',
});

let latest = null;

/** Keep the simple runtime status separate from the retired V1 outbox status. */
export function setSimpleStatusSnapshot(status) {
  if (!status || typeof status !== 'object') return;
  const state = STATE_MAP[status.state] || 'atencao-necessaria';
  const conflictCount = Number(status.conflicts?.count) > 0
    ? Number(status.conflicts.count)
    : Number(status.conflictCount) > 0 ? Number(status.conflictCount) : 0;
  const recoveryDrafts = Array.isArray(status.recoveryDrafts)
    ? status.recoveryDrafts.map(draft => ({
      intentId: String(draft?.intentId || ''),
      action: String(draft?.action || 'action'),
      createdAt: draft?.createdAt || null,
      conflicts: Array.isArray(draft?.conflicts) ? draft.conflicts.map(conflict => ({
        kind: String(conflict?.kind || 'unknown'),
        docId: String(conflict?.docId || ''),
        path: conflict?.path ? String(conflict.path) : null,
        reason: String(conflict?.reason || 'conflict'),
      })) : [],
    })).filter(draft => draft.intentId)
    : [];
  latest = {
    state,
    label: status.label || 'Atenção necessária',
    message: status.detail || status.message || 'Revise a sincronização.',
    ariaLive: state === 'atencao-necessaria' ? 'assertive' : 'polite',
    pendingCount: 0,
    conflictCount,
    recoveryDrafts,
  };
}

export function getSimpleStatusSnapshot() {
  return latest;
}
