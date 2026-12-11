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
  latest = {
    state,
    label: status.label || 'Atenção necessária',
    message: status.detail || status.message || 'Revise a sincronização.',
    ariaLive: state === 'atencao-necessaria' ? 'assertive' : 'polite',
    pendingCount: 0,
    conflictCount: 0,
  };
}

export function getSimpleStatusSnapshot() {
  return latest;
}
