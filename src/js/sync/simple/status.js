const SYNCED = {
  state: 'synced',
  label: 'Tudo sincronizado',
  detail: 'Dados atualizados na nuvem',
};

const SYNCING = {
  state: 'syncing',
  label: 'Sincronizando',
  detail: 'Continue utilizando normalmente',
};

const LOCAL = {
  state: 'local',
  label: 'Salvo neste dispositivo',
  detail: 'Aguardando conexão ou disponibilidade',
};

function hasBlockingError(error) {
  if (error === true) return true;
  if (typeof error === 'string') return error.trim().length > 0;
  return Boolean(error && typeof error === 'object' && Object.keys(error).length);
}

function hasLegacyConflictData(conflict) {
  const identityFields = ['conflictId', 'entityKey', 'kind', 'opId'];
  if (identityFields.some((field) => {
    const value = conflict[field];
    return value !== undefined && value !== null &&
      (typeof value !== 'string' || value.trim().length > 0);
  })) return true;

  return ['base', 'local', 'remote'].some((field) =>
    Object.hasOwn(conflict, field) && conflict[field] !== undefined && conflict[field] !== null);
}

function hasUnresolvedConflicts(conflicts) {
  if (conflicts === true) return true;
  if (typeof conflicts === 'number') return conflicts > 0;
  if (Array.isArray(conflicts)) {
    return conflicts.some(hasUnresolvedConflicts);
  }
  if (conflicts && typeof conflicts === 'object') {
    if (conflicts.unresolved === true) return true;
    if (conflicts.unresolved === false) return false;
    if (Array.isArray(conflicts.unresolved) && conflicts.unresolved.some(hasUnresolvedConflicts)) return true;
    if (typeof conflicts.status === 'string' && conflicts.status.trim()) {
      return !['resolved', 'closed', 'dismissed'].includes(conflicts.status.trim().toLowerCase());
    }
    if (conflicts.open === true || conflicts.resolved === false) return true;

    const nestedItems = [conflicts.conflicts, conflicts.items, conflicts.records];
    if (nestedItems.some((items) => Array.isArray(items) && items.some(hasUnresolvedConflicts))) return true;
    if (typeof conflicts.count === 'number' && conflicts.count > 0) return true;
    return hasLegacyConflictData(conflicts);
  }
  return false;
}

function hasRealActiveWork(activeWork) {
  if (activeWork === true) return true;
  if (typeof activeWork === 'number') return activeWork > 0;
  if (Array.isArray(activeWork)) return activeWork.length > 0;
  if (!activeWork || typeof activeWork !== 'object') return false;
  return activeWork.active === true || activeWork.inFlight === true ||
    activeWork.count > 0 || activeWork.activeCount > 0;
}

function hasDurableLocalData(localDurable) {
  return localDurable === true || localDurable?.durable === true;
}

function attentionDetail(blockingError, conflicts) {
  const errorType = [
    typeof blockingError === 'string' ? blockingError : '',
    blockingError?.type,
    blockingError?.code,
    blockingError?.name,
    blockingError?.message,
  ].filter(Boolean).join(' ').toLowerCase();
  if (errorType.includes('storage') || errorType.includes('indexeddb') || errorType.includes('quota')) {
    return 'Não foi possível salvar neste dispositivo. Libere espaço e tente novamente.';
  }
  if (errorType.includes('reject') || errorType.includes('permission-denied')) {
    return 'Uma alteração foi rejeitada. Revise o item e tente novamente.';
  }
  if (hasUnresolvedConflicts(conflicts)) {
    return 'Há alterações em conflito. Revise os itens pendentes.';
  }
  const recovery = blockingError?.recoveryDetail;
  if (typeof recovery === 'string' && recovery.trim()) {
    return recovery.trim().replace(/\s+/g, ' ').slice(0, 140);
  }
  if (hasBlockingError(blockingError)) {
    return 'Não foi possível concluir a operação. Revise e tente novamente.';
  }
  return 'Aguardando confirmação do estado da sincronização.';
}

/** Derive one of the four user-facing sync states from proven status inputs. */
export function deriveSimpleStatus({
  completeness,
  localDurable,
  pendingWrites,
  activeWork,
  blockingError,
  conflicts,
  serverConfirmed,
} = {}) {
  if (hasBlockingError(blockingError) || hasUnresolvedConflicts(conflicts)) {
    return {
      state: 'attention',
      label: 'Atenção necessária',
      detail: attentionDetail(blockingError, conflicts),
    };
  }

  if (hasRealActiveWork(activeWork)) return { ...SYNCING };

  const isComplete = completeness === true || completeness?.complete === true;
  if (isComplete && serverConfirmed === true && pendingWrites === false) {
    return { ...SYNCED };
  }

  if (hasDurableLocalData(localDurable)) return { ...LOCAL };

  return {
    state: 'attention',
    label: 'Atenção necessária',
    detail: 'Aguardando confirmação do estado da sincronização.',
  };
}
