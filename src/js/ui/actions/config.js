/**
 * Ações de Configurações
 * Handlers para configurações, sync, backup e preferências
 */

import { registerAction } from './dispatcher.js';
import { adoptNotificationPermission } from '../../notifications.js?v=8.37';
import {
  updateConfig,
  toggleConfig,
  updateFrequencia,
  toggleCfSync,
  archiveOldEvents,
  clearAllData,
  setTheme,
  exportData,
  importData,
  restoreBackupFromSelectedSource,
  openDriveModal,
  driveDisconnect,
} from '../../views/config-view.js?v=8.37';
import { scheduleSave, state } from '../../store.js?v=8.37';
import { setCredential } from '../../credentials.js?v=8.37';
import { showToast, showConfirm } from '../../app.js?v=8.37';
import { renderCurrentView } from '../../components.js?v=8.37';
import {
  forceCloudflareSync,
  pullFromCloudflare,
  pushToCloudflare,
  mergeFromCloudflare,
} from '../../cloud-sync.js?v=8.37';
import {
  firestoreSignIn,
  firestoreSignOut,
  enableFirestoreSync,
  disableFirestoreSync,
  syncFirestoreNow,
  pullFromFirestore,
  mergeFromFirestore,
  forcePushFirestore,
  getFirestoreSyncStatus,
  downloadSyncDiagnosticLog,
  resolveEntityConflictKeepLocal,
  resolveEntityConflictKeepRemote,
} from '../../sync/firestore-sync-engine.js?v=8.37';
import { isLegacySyncBlocked } from '../../sync/v1-next/bootstrap.js?v=8.37';
import { flushPrimarySyncNow } from '../../sync/sync-coordinator.js?v=8.37';
import {
  syncAllChannels,
  isManualSyncRunning,
  syncFirestoreManually,
  syncCloudflareManually,
  isSimpleManualCloudflareInstalled,
} from '../../sync/manual-sync.js?v=8.37';
import { downloadSyncLog } from '../../sync/sync-diagnostic.js?v=8.37';
import {
  openDownloadFromSourceDialog,
  openCfActivationDirectionDialog,
} from '../../views/config/sync-dialogs.js?v=8.37';
import { toggleSyncPopover, setSyncPopoverOpen } from '../../sync/sync-status-ui.js?v=8.37';
import {
  syncWithDrive,
  pullFromDrive,
  mergeFromDrive,
  driveAction,
} from '../../drive-sync.js?v=8.37';

function registerLegacySyncAction(name, handler) {
  registerAction(name, (...args) => {
    if (isLegacySyncBlocked()) return false;
    return handler(...args);
  });
}

// Registrar ações
registerAction('update-config', (el) => {
  const key = el.dataset.configKey;
  if (!key) return;
  let value = el.value;
  if (el.dataset.valueType === 'number') {
    value = parseInt(value, 10);
    // Campo limpo/inválido viraria NaN no estado (e NaN ?? default não recupera).
    if (!Number.isFinite(value)) return;
  } else if (el.dataset.valueTransform === 'trim-url') {
    value = value.trim().replace(/\/$/, '');
  } else if (el.dataset.valueTransform === 'trim') {
    value = value.trim();
  }
  updateConfig(key, value);
});
registerAction('toggle-config', (el) => {
  const key = el.dataset.configKey;
  if (!key) return;
  toggleConfig(key, el);
  el.setAttribute('aria-pressed', el.classList.contains('on') ? 'true' : 'false');
});
registerAction('update-frequencia', (el) => updateFrequencia(el.value));
registerAction('toggle-password-visibility', (el) => {
  const input = document.getElementById(el.dataset.targetId);
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
});
registerLegacySyncAction('toggle-cf-sync', (el) => toggleCfSync(el.checked));
registerAction('archive-old-events', (el) => {
  const days = parseInt(el.dataset.days || '90', 10);
  archiveOldEvents(days);
});
registerAction('clear-all-data', clearAllData);
registerAction('set-theme', (el) => setTheme(el.value));
registerAction('export-data', exportData);
registerAction('import-data', importData);
registerAction('restore-backup', restoreBackupFromSelectedSource);
registerAction('open-restore-preview', restoreBackupFromSelectedSource);
registerAction('open-drive-modal', openDriveModal);
registerAction('drive-disconnect', driveDisconnect);
registerAction('disconnect-drive', driveDisconnect);
registerAction('request-notification-permission', () => {
  if (!('Notification' in window)) return;
  Notification.requestPermission()
    .then((permission) => {
      adoptNotificationPermission();
      if (permission === 'granted') showToast('Notificações ativadas!', 'success');
      renderCurrentView();
    })
    .catch((error) => console.warn(error));
});
registerAction('test-notification', () => {
  if ('Notification' in window) {
    new Notification('Estudo Organizado', { body: 'Notificações funcionando!', icon: '📚' });
    showToast('Lembretes enviados!', 'success');
  }
});

// Sync and advanced config actions
registerLegacySyncAction('force-cloudflare-sync', forceCloudflareSync);
registerAction('cloud-conflict-export-local', exportData);
registerLegacySyncAction('cloud-conflict-pull-remote', () => {
  showConfirm(
    'Baixar os dados remotos agora? Isso substituirá os dados locais. Exporte um backup local antes se tiver dúvida.',
    () => pullFromCloudflare(true),
    { label: 'Baixar remoto', title: 'Resolver conflito de sync' }
  );
});
registerLegacySyncAction('cloud-conflict-force-push', () => {
  showConfirm(
    'Forçar envio local para a nuvem? Isso sobrescreverá a versão remota mais recente.',
    () => pushToCloudflare(true),
    { label: 'Forçar envio', title: 'Sobrescrever remoto', danger: true }
  );
});
registerAction('firestore-sign-in', firestoreSignIn);
registerAction('firestore-sign-out', firestoreSignOut);
registerLegacySyncAction('firestore-enable-primary', () => enableFirestoreSync('primary'));
registerLegacySyncAction('firestore-enable-shadow', () => enableFirestoreSync('shadow'));
registerLegacySyncAction('firestore-disable-sync', disableFirestoreSync);
function runSimpleFirestoreSync() {
  const simpleAttempt = syncFirestoreManually();
  return simpleAttempt?.then(result => {
    showToast(result.detail, result.state === 'confirmed' ? 'success' : result.state === 'attention' ? 'error' : 'info');
    const runtime = globalThis.window?.EstudoApp?.simpleRuntime;
    if (typeof runtime?.recordManualResult === 'function') {
      void runtime.recordManualResult(result).catch(() => {});
    } else if (typeof runtime?.refreshRecoveryDrafts === 'function') {
      void runtime.refreshRecoveryDrafts(result).catch(() => {});
    }
    return result;
  });
}

registerAction('firestore-sync-now', (...args) => {
  const attempt = runSimpleFirestoreSync();
  if (attempt) return attempt;
  if (!isLegacySyncBlocked()) return syncFirestoreNow(...args);
  showToast('Aguarde a conexão com o Firestore para sincronizar.', 'info');
  return false;
});
registerLegacySyncAction('firestore-force-sync', async () => {
  const ok = await syncFirestoreNow();
  showToast(
    ok ? 'Sincronização forçada concluída.' : 'Sincronização forçada falhou. Verifique o log.',
    ok ? 'success' : 'error'
  );
});
registerLegacySyncAction('firestore-pull-remote', () => {
  showConfirm(
    'Baixar snapshot do Firestore? Isso pode substituir dados locais. Exporte um backup local antes de confirmar.',
    () => pullFromFirestore(true, { discardPending: true }),
    { label: 'Baixar Firestore', title: 'Restaurar Firestore' }
  );
});
registerLegacySyncAction('firestore-merge-remote', () => {
  showConfirm(
    'Mesclar Firestore com os dados locais? Itens locais e remotos serão preservados quando possível, e o resultado será enviado ao Firestore.',
    () => mergeFromFirestore(),
    { label: 'Mesclar Firestore', title: 'Mesclar dados' }
  );
});
registerLegacySyncAction('firestore-force-push', () => {
  showConfirm(
    'Enviar dados locais para o Firestore e sobrescrever o snapshot remoto?',
    () => forcePushFirestore(),
    { label: 'Forçar envio', title: 'Sobrescrever Firestore', danger: true }
  );
});
registerAction('firestore-export-local', exportData);
registerAction('firestore-open-conflict-review', () => {
  showToast('Revise as entidades afetadas nas opções avançadas de sync.', 'info');
});
registerLegacySyncAction('entity-conflict-keep-local', async () => {
  const ok = await resolveEntityConflictKeepLocal();
  showToast(
    ok ? 'Conflito resolvido: dados locais enviados.' : 'Erro ao resolver conflito.',
    ok ? 'success' : 'error'
  );
});
registerLegacySyncAction('entity-conflict-keep-remote', async () => {
  const ok = await resolveEntityConflictKeepRemote({ discardPending: true });
  showToast(
    ok ? 'Conflito resolvido: dados da nuvem aplicados.' : 'Erro ao resolver conflito.',
    ok ? 'success' : 'error'
  );
});
registerAction('firestore-download-log', async () => {
  try {
    await downloadSyncDiagnosticLog();
    showToast('Log de sync baixado', 'success');
  } catch (err) {
    showToast('Erro ao gerar log: ' + err.message, 'error');
  }
});
registerLegacySyncAction('cloud-merge-remote', () => {
  showConfirm(
    'Mesclar Cloudflare com os dados locais? Itens locais e remotos serão preservados quando possível, e o resultado será enviado ao Worker.',
    () => mergeFromCloudflare(),
    { label: 'Mesclar Cloudflare', title: 'Mesclar dados' }
  );
});
registerLegacySyncAction('drive-sync-now', () => {
  syncWithDrive()
    .then(() => showToast('Sincronizado!', 'success'))
    .catch(() => showToast('Erro ao sincronizar', 'error'));
});
registerLegacySyncAction('pull-from-drive', pullFromDrive);
registerLegacySyncAction('merge-from-drive', () => {
  showConfirm(
    'Mesclar Google Drive com os dados locais? Itens locais e remotos serão preservados quando possível, e o resultado será reenviado ao Drive.',
    () => mergeFromDrive(),
    { label: 'Mesclar Drive', title: 'Mesclar dados' }
  );
});
registerLegacySyncAction('drive-action', driveAction);
registerLegacySyncAction('sync-center-smart-sync', async () => {
  if (state.config?.globalSyncPaused) {
    showToast('Sync global pausado. Retome o sync para enviar dados à nuvem.', 'info');
    return;
  }
  const status = getFirestoreSyncStatus();
  if (status?.conflict) {
    showToast('Firebase tem conflito. Use Mesclar, Baixar ou Enviar local.', 'info');
    return;
  }
  if (status?.configured && status?.signedIn && status?.enabled) {
    const ok = await flushPrimarySyncNow({ manual: true, reason: 'smart-sync' });
    showToast(
      ok ? 'Firestore primário sincronizado.' : 'Firestore aguardando revisão ou nova tentativa.',
      ok ? 'success' : 'info'
    );
    return;
  }
  showToast(
    'Ative o Firestore primário para sincronizar entre dispositivos. Cloudflare e Drive ficam como backups manuais.',
    'info'
  );
});
registerAction('toggle-global-sync', () => {
  if (!state.config) state.config = {};
  const paused = state.config.globalSyncPaused !== true;
  state.config.globalSyncPaused = paused;
  scheduleSave();
  document.dispatchEvent(
    new CustomEvent('app:globalSyncPauseChanged', {
      detail: { paused },
    })
  );
  document.dispatchEvent(
    new CustomEvent('app:primarySyncStatus', {
      detail: { status: paused ? 'paused' : 'idle', reason: 'global-toggle' },
    })
  );
  showToast(
    paused
      ? 'Sync global pausado. O salvamento local continua ativo.'
      : 'Sync global retomado. O app voltará a sincronizar automaticamente.',
    paused ? 'info' : 'success'
  );
});
async function runManualSync(trigger) {
  if (isManualSyncRunning()) {
    showToast('Sincronização já em andamento.', 'info');
    return;
  }

  if (!navigator.onLine) {
    showToast('Sem conexão. Sincronize quando estiver online.', 'info');
    return;
  }

  const result = await syncAllChannels({ trigger });
  const { summary } = result;

  if (summary.overall === 'no-channels') {
    showToast(
      'Nenhum canal de sincronização configurado. Vá em Configurações → Central de Sincronização.',
      'info'
    );
    return;
  }

  if (summary.overall === 'offline') {
    showToast('Sem conexão. Sincronize quando estiver online.', 'info');
    return;
  }

  if (summary.overall === 'synced') {
    showToast('Sincronização concluída.', 'success');
    renderCurrentView();
    return;
  }

  if (summary.overall === 'conflict') {
    showToast(
      'Conflito detectado. Resolva em Configurações → Central de Sincronização → Avançado.',
      'error'
    );
    renderCurrentView();
    return;
  }

  if (summary.overall === 'partial') {
    const failed = [];
    if (result.firestore.status === 'error' || result.firestore.status === 'conflict') failed.push('Firebase');
    if (result.cloudflare.status === 'error' || result.cloudflare.status === 'conflict') failed.push('Cloudflare');
    if (result.drive.status === 'error' || result.drive.status === 'conflict') failed.push('Google Drive');
    showToast(
      `Sincronização parcial. Verifique: ${failed.join(', ')}.`,
      'info'
    );
    renderCurrentView();
    return;
  }

  showToast('Sincronização falhou. Verifique o log.', 'error');
  renderCurrentView();
}
registerAction('sync-now', () => {
  setSyncPopoverOpen(false);
  const attempt = runSimpleFirestoreSync();
  if (attempt) return attempt;
  if (isLegacySyncBlocked()) {
    showToast('Aguarde a conexão com o Firestore para sincronizar.', 'info');
    return false;
  }
  return runManualSync('header-button');
});
registerLegacySyncAction('manual-sync-all', () => runManualSync('config-button'));
registerAction('reload-app', async () => {
  const value = document.getElementById('config-cf-url')?.value.trim();
  const token = document.getElementById('config-cf-token')?.value.trim();
  let url;
  try { url = new URL(value); } catch { /* invalid input */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      url.search || url.hash || !token) {
    showToast('Informe a URL HTTPS do Worker e o token do Cloudflare.', 'error');
    return false;
  }
  const uid = globalThis.window?.EstudoApp?.simpleRuntime?.session?.scope?.uid;
  if (!uid) {
    showToast('Aguarde o Firestore carregar antes de configurar o Cloudflare.', 'info');
    return false;
  }
  try {
    await setCredential(`simple-cloudflare:${uid}`, { baseUrl: url.href, token });
  } catch {
    showToast('Não foi possível salvar a configuração do Cloudflare neste dispositivo.', 'error');
    return false;
  }
  globalThis.location?.reload();
  return true;
});
registerAction('simple-cloudflare-backup', async () => {
  if (!isSimpleManualCloudflareInstalled()) return false;
  const result = await syncCloudflareManually();
  const tone = result?.state === 'verified' ? 'success'
    : result?.state === 'uploaded_unverified' ? 'info' : 'error';
  showToast(result?.detail || 'O backup Cloudflare não foi concluído.', tone);
  renderCurrentView();
  return result;
});
registerAction('simple-discard-recovery', (el) => {
  const intentId = el?.dataset?.intentId;
  const runtime = globalThis.window?.EstudoApp?.simpleRuntime;
  if (!intentId || typeof runtime?.discardRecoveryDraft !== 'function') return false;
  return showConfirm(
    'Descartar este rascunho local não confirmado? O estado atual do Firestore será preservado e esta alteração local não será reaplicada.',
    async () => {
      try {
        await runtime.discardRecoveryDraft(intentId);
        renderCurrentView();
        showToast('Rascunho local descartado. Dados da nuvem preservados.', 'success');
        return true;
      } catch (error) {
        showToast(
          error?.code === 'draft-write-pending'
            ? 'A gravação original ainda está em andamento. Aguarde a confirmação antes de descartar.'
            : 'Não foi possível descartar o rascunho local.',
          'error',
        );
        return false;
      }
    },
    { danger: true, label: 'Descartar rascunho', title: 'Descartar alteração local' },
  );
});
registerAction('download-sync-log', async () => {
  setSyncPopoverOpen(false);
  try {
    await downloadSyncLog();
    showToast('Log de sync baixado.', 'success');
  } catch (err) {
    showToast('Erro ao gerar log: ' + (err?.message || 'desconhecido'), 'error');
  }
});
registerLegacySyncAction('download-from-source', () => {
  setSyncPopoverOpen(false);
  openDownloadFromSourceDialog();
});
registerAction('toggle-sync-popover', () => {
  toggleSyncPopover();
});
registerAction('sync-center-export-local', exportData);
registerAction('sync-center-import-local', () => importData());
registerAction('force-sw-cache-clear', async () => {
  if (!('serviceWorker' in navigator)) {
    showToast('Service Worker não suportado neste browser.', 'error');
    return;
  }
  try {
    showToast('Limpando cache...', 'info');
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.map((name) => caches.delete(name)));
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      await reg.update();
    }
    window.location.reload(true);
  } catch (err) {
    console.error('Erro ao limpar cache do SW:', err);
    showToast('Erro ao limpar cache. Tente Ctrl+Shift+R.', 'error');
  }
});
