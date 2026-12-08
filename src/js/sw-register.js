import { canActivateUpdate } from './sw-update-policy.js?v=10.47';

if ('serviceWorker' in navigator) {
  const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

  function getUpdateState() {
    const provider = window.__ESTUDO_SW_UPDATE_STATE__;
    if (typeof provider === 'function') {
      try {
        return provider();
      } catch (error) {
        console.error('Não foi possível conferir se a atualização é segura:', error);
        return {};
      }
    }
    if (provider && typeof provider === 'object') return provider;

    const app = window.EstudoApp;
    const state = app?.state;
    const events = Array.isArray(state?.eventos) ? state.eventos : [];
    const timerActive = Boolean(state?.cronoLivre?._timerStart || events.some((event) => event?._timerStart));
    const dirtyForm = Array.from(document.querySelectorAll('form')).some((form) => {
      if (form.dataset.dirty === 'true') return true;
      return Array.from(form.elements).some((field) => {
        if (field.disabled || field.type === 'button' || field.type === 'submit' || field.type === 'reset') return false;
        if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
        return typeof field.value === 'string' && field.value !== field.defaultValue;
      });
    });

    return {
      timerActive,
      dirtyForm,
      // Without an explicit lifecycle provider these flags are unknown, not
      // safe. An update must wait for the app to confirm completion.
      localCommitInProgress: app?.localCommitInProgress === true ||
        window.__ESTUDO_LOCAL_COMMIT_ACTIVE__ === true ||
        Number(window.__ESTUDO_LOCAL_COMMIT_COUNT__) > 0 ||
        window.__ESTUDO_LOCAL_COMMIT_FAILED__ === true ||
        Boolean(app?.saveTimeout),
      localCommitFailed: window.__ESTUDO_LOCAL_COMMIT_FAILED__ === true,
      importInProgress: app?.importInProgress === true,
      recoverySafe: app?.recoverySafe === true,
    };
  }

  function getUnsafeReason(state) {
    if (state.timerActive !== false) return 'o cronômetro está ativo';
    if (state.dirtyForm !== false) return 'há alterações de formulário ainda não salvas';
    if (state.localCommitFailed === true) return 'a gravação local falhou e precisa ser recuperada';
    if (state.localCommitInProgress !== false) return 'uma gravação local está em andamento';
    if (state.importInProgress !== false) return 'uma importação está em andamento';
    if (state.recoverySafe !== true) return 'a recuperação local ainda não foi confirmada';
    return '';
  }

  window.addEventListener('load', async () => {
    try {
      const hadServiceWorkerController = Boolean(navigator.serviceWorker.controller);
      let registration;
      let updateAccepted = false;
      let reloadRequested = false;
      let reloadStarted = false;
      let evaluationQueued = false;
      let bannerMessage;
      let actionButton;

      const readState = () => {
        const state = getUpdateState();
        return {
          timerActive: state?.timerActive,
          dirtyForm: state?.dirtyForm,
          localCommitInProgress: state?.localCommitInProgress,
          localCommitFailed: state?.localCommitFailed,
          importInProgress: state?.importInProgress,
          recoverySafe: state?.recoverySafe,
        };
      };

      const showBanner = (message) => {
        let banner = document.getElementById('sw-update-banner');
        if (!banner) {
          banner = document.createElement('div');
          banner.id = 'sw-update-banner';
          banner.setAttribute('role', 'status');
          banner.style.cssText = [
            'position:fixed', 'bottom:16px', 'right:16px', 'z-index:99999',
            'background:var(--card)', 'color:var(--text-primary)', 'padding:12px 16px',
            'border-radius:var(--radius-sm)', 'box-shadow:var(--shadow)',
            'border:1px solid var(--border)', 'font:14px system-ui,sans-serif',
            'display:flex', 'align-items:center', 'gap:12px', 'max-width:360px',
          ].join(';');
          bannerMessage = document.createElement('span');
          actionButton = document.createElement('button');
          actionButton.type = 'button';
          actionButton.id = 'sw-update-now';
          actionButton.textContent = 'Atualizar';
          actionButton.style.cssText = 'background:var(--accent);color:var(--accent-text);border:0;padding:6px 12px;border-radius:var(--radius-tight);cursor:pointer;font:inherit;';
          actionButton.addEventListener('click', () => {
            updateAccepted = true;
            reloadRequested = true;
            evaluateUpdate();
          });
          const dismissButton = document.createElement('button');
          dismissButton.type = 'button';
          dismissButton.setAttribute('aria-label', 'Dispensar');
          dismissButton.textContent = '×';
          dismissButton.style.cssText = 'background:transparent;color:var(--text-muted);border:0;cursor:pointer;font:18px system-ui;line-height:1;padding:0 4px;';
          dismissButton.addEventListener('click', () => banner.remove());
          banner.append(bannerMessage, actionButton, dismissButton);
          document.body.appendChild(banner);
        }
        bannerMessage.textContent = message;
        actionButton.textContent = updateAccepted ? 'Aguardando segurança' : 'Atualizar';
        actionButton.disabled = updateAccepted;
      };

      const promoteWaitingWorker = () => {
        if (registration?.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      };

      function evaluateUpdate() {
        const state = readState();
        if (!canActivateUpdate(state)) {
          if (updateAccepted || registration?.waiting || reloadRequested) {
            showBanner(updateAccepted
              ? `Atualização adiada enquanto ${getUnsafeReason(state)}. Ela será aplicada quando for seguro.`
              : `Nova versão disponível. Atualização segura quando ${getUnsafeReason(state)}.`,
            );
          }
          return;
        }

        if (updateAccepted && registration?.waiting) {
          promoteWaitingWorker();
          showBanner('Atualização segura. Aplicando a nova versão…');
          return;
        }
        if (reloadRequested && !reloadStarted) {
          reloadStarted = true;
          window.location.reload();
        }
      }

      function scheduleEvaluation() {
        if (evaluationQueued) return;
        evaluationQueued = true;
        queueMicrotask(() => {
          evaluationQueued = false;
          evaluateUpdate();
        });
      }

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadServiceWorkerController) return;
        if (!canActivateUpdate(readState())) {
          evaluateUpdate();
          return;
        }
        if (!updateAccepted) {
          showBanner('Atualização disponível. Recarregue quando estiver pronto.');
          return;
        }
        evaluateUpdate();
      });

      registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      if (!registration) return;
      console.log('SW Registrado com escopo:', registration.scope);

      const handleWaitingWorkerReady = () => {
        if (!hadServiceWorkerController) return;
        showBanner('Nova versão disponível. Escolha quando atualizar.');
        evaluateUpdate();
      };

      if (registration.waiting) handleWaitingWorkerReady();
      if (typeof registration.addEventListener === 'function') {
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              handleWaitingWorkerReady();
            }
          });
        });
      }

      const checkForUpdate = () => {
        if (typeof registration.update === 'function') registration.update().catch(() => {});
      };
      checkForUpdate();

      let updateInterval = null;
      const startPeriodicUpdates = () => {
        if (!updateInterval) updateInterval = setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
      };
      const stopPeriodicUpdates = () => {
        if (!updateInterval) return;
        clearInterval(updateInterval);
        updateInterval = null;
      };
      if (document.visibilityState === 'visible') startPeriodicUpdates();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          startPeriodicUpdates();
          checkForUpdate();
          scheduleEvaluation();
        } else stopPeriodicUpdates();
      });

      for (const eventName of [
        'estudo:sw-update-statechange', 'app:stateReady', 'app:localCommitSettled',
        'app:importSettled', 'app:timerStateChanged', 'app:renderCurrentView',
        'input', 'change', 'click',
      ]) document.addEventListener(eventName, scheduleEvaluation, true);

      window.__ESTUDO_SW_UPDATE_STATE_CHANGED__ = () => {
        window.dispatchEvent(new Event('estudo:sw-update-statechange'));
      };
    } catch (err) {
      console.error('Erro no registro do SW:', err);
    }
  });
}
