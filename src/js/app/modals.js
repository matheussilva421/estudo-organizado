// =============================================
// MODAL MANAGEMENT
// =============================================
// openModal/closeModal vivem em ui/dialog.js (controller único: pilha, focus
// trap e restauração de foco por modal). Re-exportados aqui para os
// consumidores de app.js continuarem funcionando sem mudança.

import { openModal, closeModal } from '../ui/dialog.js?v=8.37';
export { openModal, closeModal };

// Custom Confirm

/**
 * Exibe modal de confirmação customizado
 * @param {string} msg - Mensagem de confirmação
 * @param {Function} onYes - Callback ao confirmar
 * @param {{title?: string, label?: string, danger?: boolean}} [opts] - Opções
 */
export let _confirmCallback = null;
let _confirmResolve = null;

function settleConfirm(value) {
  const resolve = _confirmResolve;
  _confirmResolve = null;
  if (resolve) resolve(value);
}

/** Return the pending confirmation promise, if one is waiting for the user. */
export function getPendingConfirm() {
  return _confirmResolve ? _confirmPromise : null;
}

let _confirmPromise = null;
export function showConfirm(msg, onYes, opts = {}) {
  if (_confirmCallback || _confirmResolve) cancelConfirm();
  const { title = 'Confirmar', label = 'Confirmar', danger = false } = opts;
  const titleEl = document.getElementById('confirm-title');
  const msgEl = document.getElementById('confirm-msg');
  const okBtn = document.getElementById('confirm-ok-btn');

  if (!titleEl || !msgEl || !okBtn) {
    console.error('showConfirm: elementos do modal não encontrados');
    return;
  }

  titleEl.textContent = title;
  msgEl.textContent = msg;
  okBtn.textContent = label;
  okBtn.className = `btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`;
  _confirmCallback = onYes;
  _confirmPromise = new Promise(resolve => { _confirmResolve = resolve; });
  openModal('modal-confirm');
  return _confirmPromise;
}

/**
 * Configura handlers dos botões de confirmação
 */
export function setupConfirmHandlers() {
  const okBtn = document.getElementById('confirm-ok-btn');
  const cancelBtn = document.getElementById('confirm-cancel-btn');
  if (okBtn)
    okBtn.addEventListener('click', () => {
      const cb = _confirmCallback;
      const resolve = _confirmResolve;
      _confirmCallback = null;
      _confirmResolve = null;
      closeModal('modal-confirm');
      let value;
      try {
        value = cb?.();
      } catch {
        resolve?.(false);
        return;
      }
      if (value && typeof value.then === 'function') {
        Promise.resolve(value).then(
          result => resolve?.(result === undefined ? true : result),
          () => resolve?.(false),
        );
      } else {
        resolve?.(value === undefined ? true : value);
      }
    });
  if (cancelBtn)
    cancelBtn.addEventListener('click', () => {
      cancelConfirm();
    });
}

/**
 * Cancela confirmação e fecha modal
 */
export function cancelConfirm() {
  _confirmCallback = null;
  settleConfirm(false);
  closeModal('modal-confirm');
}

if (typeof document !== 'undefined') {
  document.addEventListener('app:modalClosed', event => {
    if (event?.detail?.modalId !== 'modal-confirm') return;
    if (!_confirmCallback || !_confirmResolve) return;
    _confirmCallback = null;
    settleConfirm(false);
  });
}
