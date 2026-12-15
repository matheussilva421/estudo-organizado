// =============================================
// APP ORCHESTRATOR
// Re-exports from domain sub-modules + init, prompts, ciclo toggle
// =============================================

// ── Domain sub-module imports (also re-exported below) ────────────────
import {
  THEME_OPTIONS,
  normalizeTheme,
  getThemeLabel,
  applyTheme,
} from './app/themes.js';
import {
  openModal,
  closeModal,
  showConfirm,
  setupConfirmHandlers,
  cancelConfirm,
  _confirmCallback,
} from './app/modals.js';
import {
  currentView,
  navigate,
  toggleSidebar,
  closeSidebar,
  toggleSidebarCollapse,
} from './app/navigation.js';
import { showToast } from './app/toast.js';
import {
  getLastSaveStatus,
  renderSaveStatus,
  initSaveStatusIndicator,
} from './app/save-status.js';

// ── Other module imports for orchestrator functions ──────────────────
import { renderCurrentView } from './components.js?v=8.37';
import { cacheLocalGenerationState, ensureDB, initDB, noteV1ChangeBaseline, saveStateToDB, saveTimeout, scheduleSave, setSimpleAuthorityActive, setState, state } from './store.js?v=8.37';
import { initGoogleAPIs, updateDriveUI } from './drive-sync.js?v=8.37';
import { esc } from './utils.js?v=8.37';
import { initNotifications } from './notifications.js?v=8.37';
import { initFirestoreSync } from './sync/firestore-sync-engine.js?v=8.37';
import { initSyncCoordinator } from './sync/sync-coordinator.js?v=8.37';
import { resumeV1SyncForUser, startV1Sync, stopV1Sync, suspendV1SyncForAuth } from './sync/v1-next/worker.js';
import { initializeV1SyncStatus, setV1SyncStatusAuth } from './sync/v1-next/status.js';
import { setHideConcluidosCiclo } from './views/ciclo-view.js?v=8.37';
import { reconcilePrincipalEdital } from './views/editais-crud.js';
import { syncRetaFinalToEventos } from './logic/reta-final.js';
import { invalidateDiscCache } from './logic/disc.js';
import { reconcileDerivedStateOnBoot } from './app/boot-reconciliation.js';
import { consumeDerivedRecoveryPending } from './store/boot-recovery.js';
import {
  V1_BOOTSTRAP_TEST_CONFIG,
  bootstrapConfiguredV1Generation,
  createFirestoreCutoverReader,
  inspectCutoverAuthority,
  isV1AuthFailure,
  isV1SyncEnabled,
  runV1FirstAccessLifecycle,
} from './sync/v1-next/bootstrap.js?v=8.37';
import {
  initFirebaseServices,
  observeFirebaseAuth,
  observeFirebaseIdToken,
} from './firebase/firebase-client.js?v=8.37';
import { wireFirestores } from './sync/v1-next/remote.js';
import { isSyntheticRuntime } from './sync/simple/authority.js';
import { startSimpleRuntime } from './sync/simple/runtime.js?v=8.37';
import { setSimpleStatusSnapshot } from './sync/simple/status-snapshot.js?v=8.37';
import {
  readSimpleAuthorityCache,
  readSimpleProjectionCache,
  saveSimpleAuthorityCache,
  saveSimpleProjectionCache,
} from './sync/simple/offline-cache.js';
import {
  installSimpleManualCloudflare,
  installSimpleManualFirestore,
} from './sync/manual-sync.js?v=8.37';
import { createCloudflareHttpTransport } from './sync/simple/cloudflare.js?v=8.37';
import * as simpleBackup from './sync/simple/backup.js?v=8.37';
import * as indexedStore from './store/indexeddb.js';
import { getCredential } from './credentials.js?v=8.37';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from '../vendor/firebase-client.bundle.js?v=8.37';

const V1_FIRESTORE_SDK = Object.freeze({
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  runTransaction,
  serverTimestamp,
});

// ── Re-exports ────────────────────────────────────────────────────────
export {
  THEME_OPTIONS,
  normalizeTheme,
  getThemeLabel,
  applyTheme,
  openModal,
  closeModal,
  showConfirm,
  setupConfirmHandlers,
  cancelConfirm,
  _confirmCallback,
  currentView,
  navigate,
  toggleSidebar,
  closeSidebar,
  toggleSidebarCollapse,
  showToast,
  getLastSaveStatus,
  renderSaveStatus,
  initSaveStatusIndicator,
};

let v1GenerationBlocked = false;
let v1BlockedStatusListenerInstalled = false;

function installV1BlockedStatusGate() {
  if (v1BlockedStatusListenerInstalled || typeof document === 'undefined') return;
  v1BlockedStatusListenerInstalled = true;
  document.addEventListener('app:primarySyncStatus', (event) => {
    const detail = event?.detail;
    if (detail?.mode !== 'v1' || detail.status !== 'blocked') return;
    gateV1FirstAccess({ status: 'blocked', reason: detail.reason || 'V1_GENERATION_BLOCKED' });
  });
}

function setV1GateLocked(locked) {
  const inertNodes = [
    document.getElementById('sidebar'),
    document.querySelector?.('.topbar'),
    ...(document.querySelectorAll?.('.modal-overlay') || []),
  ].filter(Boolean);
  for (const node of inertNodes) {
    if (locked) node.setAttribute?.('inert', '');
    else node.removeAttribute?.('inert');
  }
  const main = document.getElementById('main');
  if (main) main.setAttribute('aria-busy', locked ? 'true' : 'false');
  if (locked) document.body?.classList?.add('v1-sync-gated');
  else document.body?.classList?.remove('v1-sync-gated');
}

function gateV1FirstAccess(result) {
  const status = result?.status || 'blocked';
  const preparing = status === 'preparing';
  const offline = status === 'requires-network';
  const needsLogin = result?.reason === 'V1_AUTH_REQUIRED' || isV1AuthFailure(result?.reason);
  const title = preparing
    ? 'Preparando seus dados'
    : offline
      ? 'Conecte-se para preparar seus dados'
      : 'Preparação segura indisponível';
  const message = preparing
    ? 'Validando a sessão e a geração antes de liberar a edição.'
    : offline
      ? 'A geração verificada será baixada e validada antes de liberar a edição.'
      : 'Não foi possível validar a geração remota. Recarregue a página para tentar novamente.';
  if (status === 'blocked') v1GenerationBlocked = true;
  const content = document.getElementById('main-content');
  if (content) {
    content.innerHTML = `
      <section class="v1-first-access" data-v1-sync-gate="${status}"
        role="status" aria-live="polite"
        style="max-width:560px;margin:72px auto;padding:28px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--surface);">
        <h2 style="margin-top:0;">${title}</h2>
        <p style="color:var(--text-secondary);line-height:1.6;">${needsLogin ? 'Entre com sua conta Google para carregar os dados desta conta.' : message}</p>
        ${needsLogin ? '<button type="button" class="btn btn-primary" data-action="firestore-sign-in">Entrar com Google</button>' : ''}
      </section>
    `;
  }
  const topbarTitle = document.getElementById('topbar-title');
  if (topbarTitle) topbarTitle.textContent = 'Preparando dados';
  setV1GateLocked(true);
}

async function releaseV1FirstAccess(result) {
  if (v1GenerationBlocked) return;
  if (result?.source === 'simple') return;
  if (result?.uid && result?.generationId) {
    await cacheLocalGenerationState({
      uid: result.uid,
      generationId: result.generationId,
      state,
      verified: true,
    });
  }
  setV1GateLocked(false);
}

// ── Initialization ────────────────────────────────────────────────────

async function completeInitialization(options = {}) {
  if (v1GenerationBlocked) return;

  // Notify modules that state is loaded from IndexedDB
  document.dispatchEvent(new Event('app:stateLoaded'));
  applyTheme();
  initNotifications();
  initSyncCoordinator();
  if (options.v1Context) {
    installV1BlockedStatusGate();
    await initializeV1SyncStatus(options.v1Context);
    const authority = options.v1Authority?.authority;
    if (authority === 'legacy') {
      void startV1Sync({
        ...options.v1Context,
        remoteApi: options.runtimeRemoteApi,
      }).catch((error) => {
        console.error('Falha ao iniciar worker V1:', error);
      });
    } else if (authority === 'simple') {
      setSimpleAuthorityActive(true);
      if (window.EstudoApp) window.EstudoApp.simpleAuthorityActive = true;
      try {
        const services = (options.initFirebaseServices || initFirebaseServices)();
        const localCloudflare = await getCredential(`simple-cloudflare:${options.v1Context.uid}`)
          .catch(() => null);
        if (localCloudflare) {
          state.config.cfUrl = localCloudflare.baseUrl;
          state.config.cfToken = localCloudflare.token;
        }
        let simpleRuntime = null;
        let adaptersInstalled = false;
        const installAdapters = runtime => {
          if (!runtime || adaptersInstalled || runtime.completeness?.complete !== true) return;
          adaptersInstalled = true;
          try {
            saveSimpleAuthorityCache({
              uid: options.v1Context.uid, generationId: options.v1Context.generationId,
              state: 'simple',
            });
            saveSimpleProjectionCache(options.v1Context, runtime.projection);
            installSimpleManualFirestore({
              session: runtime.session,
              repository: runtime.repository,
              projection: () => runtime.projection,
            });
            // During a service worker update this page can still load cached modules
            // from the previous release. Keep boot working until the graph updates.
            if (typeof simpleBackup.createSimpleRestoreAdapter === 'function' &&
              typeof indexedStore.persistSimplePreRestoreBackup === 'function' &&
              typeof runtime.repository.restoreFromBackup === 'function') {
              simpleBackup.registerSimpleBackupAdapter(
                simpleBackup.createSimpleRestoreAdapter(runtime, indexedStore.persistSimplePreRestoreBackup)
              );
            }
            const cloudflareConfig = globalThis.window?.__ESTUDO_SIMPLE_CLOUDFLARE__ ||
              localCloudflare ||
              (state.config?.cfUrl && state.config?.cfToken
                ? { baseUrl: state.config.cfUrl, token: state.config.cfToken } : null);
            if (cloudflareConfig) {
              const transport = createCloudflareHttpTransport({
                baseUrl: cloudflareConfig.baseUrl, token: cloudflareConfig.token,
              });
              installSimpleManualCloudflare({
                session: runtime.session,
                projection: () => runtime.projection,
                fromProjection: true,
                transport,
              });
            }
            if (window.EstudoApp) window.EstudoApp.simpleAdaptersReady = true;
          } catch (error) {
            adaptersInstalled = false;
            console.error('Falha ao instalar adapters simple:', error);
          }
        };
        const runtime = await startSimpleRuntime({
          services,
          uid: options.v1Context.uid,
          generationId: options.v1Context.generationId,
          getState: () => state,
          applyState: nextState => {
            const previousEvents = state.eventos;
            setState(nextState);
            invalidateDiscCache();
            if (typeof document !== 'undefined') {
              document.dispatchEvent(new Event('app:invalidateCaches'));
            }
            if (state.planejamento?.tipo !== 'reta_final') return;
            const agendaChanged = previousEvents.length !== state.eventos.length ||
              previousEvents.some((event, index) => {
                const next = state.eventos[index];
                return event.id !== next.id || event.data !== next.data ||
                  event.titulo !== next.titulo || event.status !== next.status;
              });
            if (!agendaChanged) return;
            document.dispatchEvent(new Event('app:updateBadges'));
            if (currentView === 'med' || currentView === 'calendar') {
              renderCurrentView({ background: true });
            }
          },
          onStatus: status => {
            setSimpleStatusSnapshot(status);
            const eventStatus = status.state === 'attention' ? 'error'
              : status.state === 'local' ? 'degraded'
                : status.state;
            document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
              detail: {
                mode: 'v1', status: eventStatus,
                reason: status.detail || 'simple-runtime-status',
                uid: options.v1Context.uid,
                generationId: options.v1Context.generationId,
              },
            }));
            document.dispatchEvent(new CustomEvent('app:simpleSyncStatus', {
              detail: { ...status, ...options.v1Context },
            }));
            if (status.completeness?.complete === true) installAdapters(simpleRuntime);
          },
          onError: error => console.error('Falha no runtime simple:', error),
          baseline: options.v1Authority?.baseline || null,
          authority,
        });
        runtime.ready.catch(error => {
          console.warn('Runtime simple aguardando snapshots completos:', error.message);
        });
        simpleRuntime = runtime;
        if (window.EstudoApp) window.EstudoApp.simpleRuntime = runtime;
        runtime.ready.then(() => installAdapters(runtime)).catch(() => {});
        if (options.waitForSimple) {
          await runtime.ready;
          if (!options.waitForSimple()) return;
          setState(runtime.toState(state));
        }
      } catch (error) {
        console.error('Falha ao iniciar runtime simple:', error);
        if (options.waitForSimple) {
          if (options.waitForSimple()) gateV1FirstAccess({ status: 'requires-network' });
          return;
        }
        document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
          detail: {
            mode: 'v1', status: 'error', reason: 'SIMPLE_RUNTIME_START_FAILED',
            uid: options.v1Context.uid, generationId: options.v1Context.generationId,
          },
        }));
      }
    } else {
      setSimpleAuthorityActive(false);
      if (window.EstudoApp) window.EstudoApp.simpleAuthorityActive = false;
      document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
        detail: {
          mode: 'v1',
          status: 'degraded',
          reason: options.v1Authority?.reason || 'V1_AUTHORITY_HOLD',
          uid: options.v1Context.uid,
          generationId: options.v1Context.generationId,
        },
      }));
    }
  } else {
    if (window.EstudoApp) window.EstudoApp.simpleAuthorityActive = false;
    initFirestoreSync();
  }

  // Restaurar estado da sidebar (collapsed/expanded)
  const sidebarCollapsed = localStorage.getItem('estudo_sidebar_collapsed') === 'true';
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    if (sidebarCollapsed && window.innerWidth > 768) {
      sidebar.classList.add('collapsed');
    } else {
      sidebar.classList.remove('collapsed');
    }
  }

  // Reta Final: rolagem/reconcile no boot — bloco de ontem "empilha" em
  // hoje antes do primeiro render (renderRetaFinal cobre a virada de dia
  // com o app aberto).
  if (consumeDerivedRecoveryPending()) {
    const { syncCicloToEventos } = await import('./logic/cycle.js');
    reconcileDerivedStateOnBoot(state.planejamento, {
      syncCiclo: syncCicloToEventos,
      recoveryPending: true,
    });
  } else if (state.planejamento?.ativo && state.planejamento.tipo === 'reta_final') {
    syncRetaFinalToEventos();
  }

  if (v1GenerationBlocked) return;
  if (options.waitForSimple) {
    if (!options.waitForSimple()) return;
    setV1GateLocked(false);
  }
  if (window.EstudoApp) {
    window.EstudoApp.recoverySafe = true;
    window.EstudoApp.importInProgress = false;
  }
  // Render UI first — user can interact, sync only runs on manual click.
  navigate('home');

  // Modelo de edital principal único: na 1ª abertura após a atualização, se
  // houver mais de um edital ativo, pede ao usuário qual é o principal
  // (uma vez por dispositivo). Não toca em sync — só flags em state.editais.
  reconcilePrincipalEdital();

  // Drive: load Google APIs if a client ID was previously saved, but do
  // NOT trigger any sync. The user starts sync via the manual button.
  updateDriveUI('disconnected', 'Google Drive');
  const savedClientId = localStorage.getItem('estudo_drive_client_id');
  if (savedClientId) {
    initGoogleAPIs();
  }
}

function showInitializationError(err) {
  if (window.EstudoApp) window.EstudoApp.recoverySafe = false;
  console.error('Falha ao inicializar o aplicativo:', err);
  const content = document.getElementById('main-content');
  if (content) {
    content.innerHTML =
      '<div style="padding:40px;text-align:center;color:var(--danger);"><h2>Erro ao carregar o aplicativo</h2><p>Tente recarregar a página. Se o erro persistir, limpe os dados do navegador.</p></div>';
  }
}

/**
 * Inicializa aplicação: gate seguro, DB, tema, sync e navegação.
 */
export function init(options = {}) {
  const v1Enabled = options.v1Enabled ?? isV1SyncEnabled({
    windowRef: options.windowRef,
    storage: options.storage,
  });
  if (!v1Enabled) {
    return initDB().then(completeInitialization).catch(showInitializationError);
  }

  let session = 0;
  let lastUid;
  let boot;
  function onAuthChange(user, initialUid) {
    const uid = user?.uid ?? null;
    setV1SyncStatusAuth(user);
    if (uid === (lastUid === undefined ? initialUid : lastUid)) {
      if (uid) Promise.resolve(resumeV1SyncForUser(uid)).catch(showInitializationError);
      return;
    }
    lastUid = uid;
    const version = ++session;
    gateV1FirstAccess({ status: 'blocked', reason: uid ? null : 'V1_AUTH_REQUIRED' });
    // Capture a debounced edit under the departing identity before clearing its context.
    const saved = saveTimeout ? saveStateToDB() : Promise.resolve();
    stopV1Sync();
    simpleBackup.registerSimpleBackupAdapter(null);
    try { window.EstudoApp?.simpleRuntime?.dispose?.(); } catch { /* keep auth transition moving */ }
    if (window.EstudoApp) {
      delete window.EstudoApp.simpleRuntime;
      window.EstudoApp.simpleAdaptersReady = false;
      window.EstudoApp.simpleAuthorityActive = false;
    }
    setState({});
    boot = Promise.all([boot, saved]).then(() => {
      if (version !== session) return;
      stopV1Sync();
      if (uid) return openSession(version, user);
    }).catch(showInitializationError);
  }

  function onIdTokenChange(user, initialUid) {
    const uid = user?.uid ?? null;
    setV1SyncStatusAuth(user);
    const knownUid = lastUid === undefined ? initialUid : lastUid;
    if (!uid || uid !== knownUid) return;
    Promise.resolve(resumeV1SyncForUser(uid)).catch(showInitializationError);
  }

  function openSession(version, authUser) {
    v1GenerationBlocked = false;
    let authFailure;
    return runV1FirstAccessLifecycle({
      gate: result => { if (version === session) gateV1FirstAccess(result); },
      openStorage: ensureDB,
      prepare: () => bootstrapConfiguredV1Generation({
        windowRef: options.windowRef,
        storage: options.storage,
        initFirebaseServices: options.initFirebaseServices || initFirebaseServices,
        wireFirestores: options.wireFirestores || wireFirestores,
        firestoreSdk: options.firestoreSdk || V1_FIRESTORE_SDK,
        observeFirebaseAuth: options.observeFirebaseAuth || observeFirebaseAuth,
        observeFirebaseIdToken: options.observeFirebaseIdToken || observeFirebaseIdToken,
        authUser,
        onAuthChange,
        onIdTokenChange,
        remoteApi: options.remoteApi,
        online: options.online,
        local: options.local,
        resolveSimpleGeneration: async (uid, { online }) => {
          if (online) {
            const services = (options.initFirebaseServices || initFirebaseServices)();
            const readControl = options.readCutoverControl || createFirestoreCutoverReader({
              db: services.db, firestore: options.firestoreSdk || V1_FIRESTORE_SDK,
            });
            const result = await inspectCutoverAuthority({ uid, readControl, discoverGeneration: true });
            if (result.authority === 'simple' || result.reason !== 'V1_AUTHORITY_UNAVAILABLE') return result;
          }
          const cached = readSimpleAuthorityCache(uid);
          const baseline = cached && readSimpleProjectionCache(uid, cached.generationId);
          return baseline ? { ...cached, authority: 'simple', baseline } : null;
        },
        onBackgroundResult: result => {
          if (version !== session) return;
          if (isV1AuthFailure(result.reason)) {
            authFailure = result.reason;
            suspendV1SyncForAuth(authFailure);
          } else if (result.status === 'blocked') {
            gateV1FirstAccess(result);
          }
        },
      }),
      initDB: () => initDB({ loadState: false }),
      applyState: nextState => {
        if (version !== session) return;
        setState(nextState);
        noteV1ChangeBaseline(state);
      },
      release: result => { if (version === session) return releaseV1FirstAccess(result); },
    }).then(async result => {
      if (result?.status !== 'ready' || version !== session || v1GenerationBlocked) return;
      let v1Authority = result.simpleAuthority;
      const testConfig = (options.windowRef || globalThis.window)?.[V1_BOOTSTRAP_TEST_CONFIG] ||
        globalThis.window?.[V1_BOOTSTRAP_TEST_CONFIG];
      if (v1Authority) {
        return completeInitialization({
          v1Context: { uid: result.uid, generationId: result.generationId }, v1Authority,
          waitForSimple: () => version === session,
        });
      }
      if (testConfig?.enabled === true && isSyntheticRuntime() &&
        typeof options.readCutoverControl !== 'function' &&
        typeof testConfig.readCutoverControl !== 'function') {
        v1Authority = { authority: 'legacy', reason: null };
      } else {
        try {
          let readControl = options.readCutoverControl;
          if (typeof readControl !== 'function' && isSyntheticRuntime() &&
            typeof testConfig?.readCutoverControl === 'function') {
            readControl = testConfig.readCutoverControl;
          }
          if (typeof readControl !== 'function') {
            const services = (options.initFirebaseServices || initFirebaseServices)();
            readControl = createFirestoreCutoverReader({
              db: services?.db,
              firestore: V1_FIRESTORE_SDK,
            });
          }
          v1Authority = await inspectCutoverAuthority({
            uid: result.uid,
            generationId: result.generationId,
            readControl,
          });
          // A freshly restored or interactive auth session can reach Firestore
          // before its token is visible to the first request. Retry a transient
          // server-read failure before falling back to the cached authority.
          for (let attempt = 0; attempt < 2 &&
            v1Authority.reason === 'V1_AUTHORITY_UNAVAILABLE'; attempt += 1) {
            if (globalThis.navigator?.onLine === false) break;
            await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
            v1Authority = await inspectCutoverAuthority({
              uid: result.uid,
              generationId: result.generationId,
              readControl,
            });
          }
          if (v1Authority.authority === 'simple') {
            saveSimpleAuthorityCache({
              uid: result.uid, generationId: result.generationId, state: 'simple',
            });
          } else if (v1Authority.authority === 'blocked' &&
            v1Authority.reason === 'V1_AUTHORITY_UNAVAILABLE') {
            const cached = readSimpleAuthorityCache(result.uid, result.generationId);
            if (cached) {
              v1Authority = {
                authority: 'simple', reason: 'V1_AUTHORITY_CACHED_SIMPLE', cached: true,
                baseline: readSimpleProjectionCache(result.uid, result.generationId),
              };
            }
          }
        } catch {
          v1Authority = { authority: 'blocked', reason: 'V1_AUTHORITY_UNAVAILABLE' };
        }
      }
      if (version !== session || v1GenerationBlocked) return;
      return completeInitialization({
        v1Context: { uid: result.uid, generationId: result.generationId, authFailure },
        runtimeRemoteApi: result.runtimeRemoteApi || options.remoteApi,
        v1Authority,
      });
    });
  }
  boot = openSession(session).catch(showInitializationError);
  return boot;
}

// ── Interactive Prompts ───────────────────────────────────────────────

/**
 * Abre modal para definir data da prova
 */
export function promptDataProva() {
  const atual = state.config.dataProva || '';

  document.getElementById('modal-prompt-title').textContent = 'Data da Prova';
  document.getElementById('modal-prompt-body').innerHTML = `
    <div style="margin-bottom:12px;color:var(--text-secondary);font-size:14px;">Informe a data final para os contadores regressivos.</div>
    <input type="date" id="prompt-input-data" class="form-control" value="${esc(atual)}">
  `;

  const saveBtn = document.getElementById('modal-prompt-save');
  saveBtn.onclick = () => {
    const nova = document.getElementById('prompt-input-data').value;
    if (nova.trim() === '') {
      state.config.dataProva = null;
    } else {
      if (/^\d{4}-\d{2}-\d{2}$/.test(nova)) {
        state.config.dataProva = nova;
      } else {
        showToast('Data inválida.', 'error');
        return;
      }
    }
    scheduleSave();
    if (currentView === 'home') renderCurrentView();
    closeModal('modal-prompt');
  };

  openModal('modal-prompt');
}

/**
 * Abre modal para definir metas semanais
 */
export function promptMetas() {
  const horas = state.config.metas?.horasSemana || 20;
  const quest = state.config.metas?.questoesSemana || 150;

  document.getElementById('modal-prompt-title').textContent = 'Metas da Semana';
  document.getElementById('modal-prompt-body').innerHTML = `
    <div style="margin-bottom:12px;">
      <label class="form-label">Meta de Horas (por semana)</label>
      <input type="number" id="prompt-input-horas" class="form-control" value="${esc(horas)}" min="1" max="168">
    </div>
    <div style="margin-bottom:12px;">
      <label class="form-label">Meta de Questões (por semana)</label>
      <input type="number" id="prompt-input-quest" class="form-control" value="${esc(quest)}" min="1">
    </div>
  `;

  const saveBtn = document.getElementById('modal-prompt-save');
  saveBtn.onclick = () => {
    const h = parseInt(document.getElementById('prompt-input-horas').value, 10);
    const q = parseInt(document.getElementById('prompt-input-quest').value, 10);

    if (!isNaN(h) && !isNaN(q) && h > 0 && q > 0) {
      if (!state.config.metas) state.config.metas = {};
      state.config.metas.horasSemana = h;
      state.config.metas.questoesSemana = q;
      scheduleSave();
      if (currentView === 'home') renderCurrentView();
      closeModal('modal-prompt');
    } else {
      showToast('Valores inválidos. Insira números maiores que 0.', 'error');
    }
  };

  openModal('modal-prompt');
}

// ── Ciclo Toggle ─────────────────────────────────────────────────────

/**
 * Toggle filtro de concluídos no Ciclo
 * @param {boolean} checked - Se true, esconde concluídos
 */
export function toggleCicloFin(checked) {
  setHideConcluidosCiclo(checked);
  if (currentView === 'ciclo') renderCurrentView();
}
