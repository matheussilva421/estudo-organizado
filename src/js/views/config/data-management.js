/**
 * Data Management
 * Archive, export, import, restore, and clear data operations
 */

import { showConfirm, showToast, openModal } from '../../app.js?v=8.37';
import { cutoffDateStr, esc, invalidateTodayCache, todayStr } from '../../utils.js?v=8.37';
import {
  state,
  setState,
  scheduleSave,
  runMigrations,
  createExportableState,
  clearData,
} from '../../store.js?v=8.37';
import {
  invalidateDiscCache,
  invalidateDashCaches,
  invalidateRevCache,
} from '../../logic.js?v=8.37';
import { renderCurrentView } from '../../components.js?v=8.37';
import {
  previewFirestoreRestore,
  pullFromFirestore,
} from '../../sync/firestore-sync-engine.js?v=8.37';
import {
  previewCloudflareRestore,
  pullFromCloudflare,
} from '../../cloud-sync.js?v=8.37';
import { previewDriveRestore, pullFromDrive } from '../../drive-sync.js?v=8.37';
import { previewRestoreImpact, validateBackupPayload } from '../../backup-restore.js?v=8.37';
import {
  isSimpleManualCloudflareInstalled,
  readLatestSimpleCloudflareBackup,
} from '../../sync/manual-sync.js?v=8.37';
import {
  buildInstalledBackupEnvelope,
  buildLegacyBackupEnvelope,
  createVerifiedPreRestoreBackup,
  getSimpleBackupAdapter,
  isBackupEnvelope,
  previewRestore as previewVerifiedRestore,
  registerSimpleBackupAdapter,
  restoreWithExpectedFingerprint,
  validateBackupEnvelope,
} from '../../sync/simple/backup.js?v=8.37';
import { renderRestoreImpactSummary } from './backup-settings.js?v=8.37';

function snapshotRecoveryState(snapshot) {
  const recovery = snapshot?.recovery;
  if (recovery?.state && typeof recovery.state === 'object') return recovery.state;
  if (recovery?.data && typeof recovery.data === 'object') return recovery.data;
  return recovery && typeof recovery === 'object' ? recovery : state;
}

function isBackupScope(scope) {
  return typeof scope?.uid === 'string' && scope.uid.length > 0 &&
    typeof scope?.generation === 'string' && scope.generation.length > 0;
}

export function archiveOldEvents(days = 90) {
  const cutoffStr = cutoffDateStr(days);
  const toArchive = state.eventos.filter(
    (e) => e.status === 'estudei' && e.data && e.data < cutoffStr
  );
  if (toArchive.length === 0) {
    showToast('Nenhum evento para arquivar.', 'info');
    return;
  }
  showConfirm(
    `Arquivar ${toArchive.length} evento(s) concluído(s) com mais de ${days} dias?\n\nEles continuarão no export/backup, mas não aparecerão nos relatórios.`,
    () => {
      state.arquivo = [...(state.arquivo || []), ...toArchive];
      const archiveIds = new Set(toArchive.map((e) => e.id));
      state.eventos = state.eventos.filter((e) => !archiveIds.has(e.id));
      scheduleSave();
      renderCurrentView();
      showToast(`${toArchive.length} evento(s) arquivados.`, 'success');
    },
    { label: 'Arquivar', title: `Arquivar eventos (>${days} dias)` }
  );
}

function downloadJsonBackup(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `estudo-organizado-backup-${todayStr()}.json`;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  showToast('Download do JSON solicitado.', 'info');
}

export function setSimpleBackupAdapter(adapter) {
  return registerSimpleBackupAdapter(adapter);
}

export function exportData() {
  const adapter = getSimpleBackupAdapter();
  if (adapter && !adapter.restoreOnly) {
    return buildInstalledBackupEnvelope()
      .then(downloadJsonBackup)
      .catch(() => showToast('Não foi possível criar um backup verificado neste contexto.', 'error'));
  }
  downloadJsonBackup(createExportableState());
}

export function openRestorePreviewModal(payload = state, options = {}) {
  const modal = document.getElementById('modal-prompt');
  const title = document.getElementById('modal-prompt-title');
  const body = document.getElementById('modal-prompt-body');
  const saveBtn = document.getElementById('modal-prompt-save');
  if (!modal || !title || !body || !saveBtn) {
    showToast('Modal de restauração indisponível.', 'error');
    return false;
  }

  const sourceLabel = options.sourceLabel || 'backup selecionado';
  const impact = options.impact || previewRestoreImpact(state, payload || {});
  const downloadOnly = typeof options.onDownload === 'function';
  const warnings = (options.verification?.conflicts || []).map(conflict => {
    if (conflict.reason === 'pending-unconfirmed') return 'O backup contém alterações ainda não confirmadas.';
    if (conflict.reason === 'partial-backup') return 'O backup é parcial e não pode ser restaurado como estado completo.';
    if (conflict.reason === 'existing-record-changed') return 'Há registros existentes com conteúdo diferente.';
    if (conflict.reason === 'existing-deletion') return 'O backup não inclui exclusões que já foram registradas.';
    if (conflict.reason === 'invalid-envelope' || conflict.reason === 'content-hash-mismatch') return 'A integridade do backup não foi verificada.';
    return 'O backup requer revisão antes de continuar.';
  });
  title.textContent = options.title || 'Prévia de restauração';
  body.innerHTML = `
    <div class="restore-preview-modal">
      <div class="config-desc">Origem: <strong>${esc(sourceLabel)}</strong>. ${downloadOnly
        ? 'Cópia verificada. Confira as diferenças em relação aos dados exibidos no app.'
        : 'Revise o impacto antes de substituir os dados locais.'}</div>
      ${renderRestoreImpactSummary(impact)}
      ${downloadOnly ? '' : `
      <div class="restore-preview-warning">
        A restauração pode substituir eventos, editais, hábitos, revisões e configurações locais.
      </div>`}
      ${warnings.map(warning => `<div class="restore-preview-warning">${esc(warning)}</div>`).join('')}
      ${downloadOnly ? '' : `
      <div class="config-actions-row">
        <button type="button" class="btn btn-ghost btn-sm" data-action="export-data">
          <i class="fa fa-download"></i> Exportar antes de restaurar
        </button>
      </div>`}
    </div>
  `;
  saveBtn.textContent = options.label || 'Restaurar';
  saveBtn.className = downloadOnly ? 'btn btn-primary' : 'btn btn-danger';
  saveBtn.disabled = options.canConfirm === false;
  saveBtn.onclick = () => {
    if (downloadOnly) return options.onDownload();
    if (typeof options.onConfirm === 'function') {
      return Promise.resolve(options.onConfirm()).catch(() => {
        showToast('A restauração foi cancelada porque uma etapa de segurança falhou.', 'error');
        return false;
      });
    }
    return undefined;
  };
  openModal('modal-prompt');
  return true;
}

export function importData() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.className = 'sr-only';
  input.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) {
      input.remove();
      return;
    }
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const imported = JSON.parse(ev.target.result);
        if (typeof imported !== 'object' || imported === null || Array.isArray(imported)) {
          showToast('Arquivo inválido! O JSON não contém um objeto de dados válido.', 'error');
          return;
        }
        if (isBackupEnvelope(imported)) {
          await previewVerifiedBackupRestore(imported, file);
          return;
        }
        const hasValidStructure =
          (Array.isArray(imported.editais) || imported.editais === undefined) &&
          (Array.isArray(imported.eventos) || imported.eventos === undefined) &&
          (typeof imported.config === 'object' || imported.config === undefined);
        const validation = validateBackupPayload(imported);
        if (!hasValidStructure || !validation.ok) {
          showToast(
            'Arquivo inválido! Este JSON não parece ser um backup do Estudo Organizado.',
            'error'
          );
          return;
        }
        const adapter = getSimpleBackupAdapter();
        if (adapter) {
          try {
            const snapshot = await adapter.readSnapshot();
            const scope = snapshot?.scope || adapter.scope;
            const envelope = await buildLegacyBackupEnvelope(imported, { scope });
            await previewVerifiedBackupRestore(envelope, file);
          } catch {
            showToast('Não foi possível preparar a restauração do JSON local para o Firestore.', 'error');
          }
          return;
        }
        openRestorePreviewModal(imported, {
          sourceLabel: file.name,
          label: 'Importar',
          onConfirm: () => {
            setState(imported);
            runMigrations();
            invalidateDiscCache();
            invalidateDashCaches();
            invalidateRevCache();
            invalidateTodayCache();
            scheduleSave();
            renderCurrentView();
            showToast('Dados importados com sucesso!', 'success');
          },
        });
      } catch {
        showToast(
          'Arquivo inválido! Verifique se é um JSON de backup do Estudo Organizado.',
          'error'
        );
      }
    };
    reader.onloadend = () => {
      input.remove();
    };
    reader.readAsText(file);
  };
  document.body.appendChild(input);
  input.click();
}

export async function previewVerifiedBackupRestore(envelope, file = { name: 'backup verificado' }) {
  const adapter = getSimpleBackupAdapter();
  if (!adapter) {
    showToast('Backup verificado inválido ou sem adapter simples instalado.', 'error');
    return false;
  }
  let previewSnapshot;
  let previewFingerprint;
  try {
    const before = await adapter.getStateFingerprint();
    previewSnapshot = await adapter.readSnapshot();
    previewFingerprint = await adapter.getStateFingerprint();
    if (typeof before !== 'string' || !before || before !== previewFingerprint) throw new Error('State changed during preview capture.');
  } catch {
    showToast('Não foi possível confirmar o estado atual para a prévia do backup.', 'error');
    return false;
  }
  const previewScope = previewSnapshot?.scope || adapter.scope;
  if (!isBackupScope(previewScope)) {
    showToast('O adapter de backup não forneceu o escopo atual da conta.', 'error');
    return false;
  }
  const validation = validateBackupEnvelope(envelope, { expectedScope: previewScope });
  if (!validation.ok) {
    showToast('Backup verificado inválido ou incompatível com o escopo atual.', 'error');
    return false;
  }
  const preview = previewVerifiedRestore(envelope, snapshotRecoveryState(previewSnapshot));
  const blockingReasons = preview.blockingReasons || preview.conflicts?.map(conflict => conflict.reason) || [];
  return openRestorePreviewModal(envelope.data, {
    sourceLabel: file.name || 'backup verificado',
    label: 'Restaurar backup verificado',
    impact: preview.changes,
    verification: preview,
    canConfirm: preview.complete && blockingReasons.length === 0,
    onConfirm: async () => {
      const latestPreview = previewVerifiedRestore(envelope, snapshotRecoveryState(previewSnapshot));
      const latestBlocking = latestPreview.blockingReasons || latestPreview.conflicts?.map(conflict => conflict.reason) || [];
      if (!latestPreview.complete || latestBlocking.length > 0) {
        showToast('Resolva os conflitos do backup e revise novamente antes de restaurar.', 'error');
        return false;
      }
      try {
        const preRestore = await createVerifiedPreRestoreBackup(adapter, {
          expectedScope: previewScope, expectedFingerprint: previewFingerprint,
        });
        const currentSnapshot = await adapter.readSnapshot();
        const currentFingerprint = await adapter.getStateFingerprint();
        const currentScope = currentSnapshot?.scope || adapter.scope || previewScope;
        if (!isBackupScope(currentScope)) {
          showToast('O escopo atual não pôde ser confirmado antes da restauração.', 'error');
          return false;
        }
        const currentValidation = validateBackupEnvelope(envelope, { expectedScope: currentScope });
        const latestPreview = previewVerifiedRestore(envelope, snapshotRecoveryState(currentSnapshot));
        const latestBlocking = latestPreview.blockingReasons || latestPreview.conflicts?.map(conflict => conflict.reason) || [];
        if (!currentValidation.ok || currentFingerprint !== previewFingerprint ||
          currentFingerprint !== preRestore.fingerprint || !latestPreview.complete || latestBlocking.length > 0) {
          showToast('O estado ou os conflitos mudaram após a prévia; revise o backup novamente antes de restaurar.', 'error');
          return false;
        }
      } catch (error) {
        const message = error?.code === 'restore-preview-stale'
          ? 'O estado mudou após a prévia; revise o backup novamente antes de restaurar.'
          : 'Não foi possível criar um backup local verificável; a restauração foi cancelada.';
        showToast(message, 'error');
        return false;
      }
      try {
        const restored = await restoreWithExpectedFingerprint(adapter, envelope, previewFingerprint);
        if (restored === true) showToast('Backup restaurado e confirmado no Firestore.', 'success');
        return restored;
      } catch (error) {
        const partial = error?.partialRestore;
        if (partial?.confirmedWrites > 0) {
          showToast(`Restauração interrompida após ${partial.confirmedWrites} de ${partial.totalWrites} registros confirmados. Os dados já gravados foram preservados; revise uma nova prévia para continuar.`, 'error');
        } else {
          showToast('O Firestore não confirmou a restauração. Confira os dados e abra uma nova prévia.', 'error');
        }
        return false;
      }
    },
  });
}

function openRemoteRestorePreview(sourceLabel, previewPromise, onConfirm, label) {
  showToast(`Lendo backup ${sourceLabel} para prévia...`, 'info');
  return previewPromise
    .then((payload) => {
      if (!payload || typeof payload !== 'object') {
        showToast(`Nenhum backup valido encontrado em ${sourceLabel}.`, 'error');
        return false;
      }
      return openRestorePreviewModal(payload, {
        sourceLabel,
        label,
        onConfirm,
      });
    })
    .catch((err) => {
      console.error(`Erro ao preparar restore ${sourceLabel}:`, err);
      showToast(`Não foi possível ler o backup ${sourceLabel}.`, 'error');
      return false;
    });
}

async function openSimpleCloudflareBackupPreview() {
  showToast('Lendo backup Cloudflare para prévia...', 'info');
  try {
    const envelope = await readLatestSimpleCloudflareBackup();
    if (!envelope) {
      showToast('Nenhum backup Cloudflare encontrado para a conta e a geração atuais.', 'info');
      return false;
    }
    const verification = previewVerifiedRestore(envelope, state);
    return openRestorePreviewModal(envelope.data, {
      sourceLabel: 'Cloudflare',
      title: 'Prévia do backup Cloudflare',
      label: 'Baixar JSON verificado',
      impact: verification.changes,
      verification,
      onDownload: () => downloadJsonBackup(envelope),
    });
  } catch {
    showToast('Não foi possível ler e verificar o backup Cloudflare.', 'error');
    return false;
  }
}

export function restoreBackupFromSelectedSource() {
  const source = document.getElementById('backup-restore-source')?.value || 'local';

  if (source === 'local') {
    importData();
    return;
  }

  if (source === 'firestore') {
    if (!state.config?.firestoreSync?.enabled) {
      showToast('Ative o Firestore e entre com Google antes de restaurar por ele.', 'error');
      return;
    }
    return openRemoteRestorePreview(
      'Firestore',
      previewFirestoreRestore(),
      () => pullFromFirestore(true, { discardPending: true }),
      'Restaurar Firestore'
    );
  }

  if (source === 'cloudflare') {
    if (isSimpleManualCloudflareInstalled()) return openSimpleCloudflareBackupPreview();
    if (!state.config?.cfSyncEnabled || !state.config?.cfUrl || !state.config?.cfToken) {
      showToast('Configure a sincronização Cloudflare antes de restaurar por ela.', 'error');
      return;
    }
    return openRemoteRestorePreview(
      'Cloudflare',
      previewCloudflareRestore(),
      () => pullFromCloudflare(true),
      'Restaurar Cloudflare'
    );
  }

  if (source === 'drive') {
    if (!state.driveFileId) {
      showToast('Conecte o Google Drive antes de restaurar por ele.', 'error');
      return;
    }
    return openRemoteRestorePreview(
      'Google Drive',
      previewDriveRestore(),
      () => pullFromDrive().catch((err) => console.error('Erro ao restaurar do Drive:', err)),
      'Restaurar Drive'
    );
  }
}

export function clearAllData() {
  showConfirm(
    '⚠️ Apagar TODOS os dados permanentemente?\n\nEditais, eventos, hábitos e configurações serão removidos.\n\nEsta ação é irreversível.',
    () => {
      showConfirm('Última confirmação: isso não pode ser desfeito.', () => clearData(), {
        danger: true,
        label: 'Apagar tudo definitivamente',
        title: '⚠️ Confirmação final',
      });
    },
    { danger: true, label: 'Continuar com exclusão', title: '⚠️ Apagar todos os dados' }
  );
}
