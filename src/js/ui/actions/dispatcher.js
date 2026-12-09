/**
 * Action Dispatcher Registry
 * Registry central de ações e setup de event delegation
 */

import { addCleanupListener } from '../../utils.js?v=8.37';
import { debugLog } from '../../debug.js?v=8.37';
import { beginAction, endAction } from '../../sync/simple/action-bridge.js?v=8.37';
import { getPendingConfirm } from '../../app/modals.js';

/**
 * Registry de ações disponíveis
 * Cada ação recebe o elemento e o evento
 */
const actions = {};

function safeActionStatus(actionName, phase, status = 'attention') {
  const action = typeof actionName === 'string' && /^[a-z0-9-]{1,80}$/i.test(actionName)
    ? actionName
    : 'unknown';
  const safePhase = ['handler', 'command', 'bridge'].includes(phase) ? phase : 'action';
  const safeStatus = ['pending', 'rejected', 'unknown', 'conflict', 'attention'].includes(status)
    ? status
    : 'attention';
  try {
    console.warn(`[actions.js] ${safePhase} status=${safeStatus} action=${action}`);
  } catch { /* feedback must not create a second action failure */ }
  try {
    globalThis.dispatchEvent?.(new CustomEvent('app:simple-command-status', {
      detail: { action, phase: safePhase, status: safeStatus },
    }));
  } catch { /* status feedback is optional in non-browser harnesses */ }
}

async function finishBridgedAction(token, actionName, succeeded) {
  try {
    const result = await endAction(token, { succeeded });
    if (['pending', 'rejected', 'unknown', 'conflict'].includes(result?.status)) {
      safeActionStatus(actionName, 'command', result.status);
    }
  } catch {
    // The repository already stores its recovery draft before writes. Never
    // rethrow a command failure into the DOM event loop.
    safeActionStatus(actionName, 'command');
  }
}

function waitForConfirmation() {
  const pending = getPendingConfirm();
  return pending ? pending.then(value => value !== false) : null;
}

export function invokeActionHandler(actionName, target, event, handler) {
  let token;
  try {
    token = beginAction(actionName);
  } catch {
    safeActionStatus(actionName, 'bridge');
  }
  let result;
  try {
    result = handler(target, event);
  } catch (error) {
    if (!token) throw error;
    safeActionStatus(actionName, 'handler');
    void finishBridgedAction(token, actionName, false);
    return undefined;
  }
  if (!token) return result;
  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).then(
      async value => {
        const confirmation = waitForConfirmation();
        const succeeded = confirmation ? await confirmation : true;
        await finishBridgedAction(token, actionName, succeeded);
        return value;
      },
      async () => {
        safeActionStatus(actionName, 'handler');
        await finishBridgedAction(token, actionName, false);
        return undefined;
      },
    );
  }
  const confirmation = waitForConfirmation();
  if (confirmation) {
    return confirmation.then(async succeeded => {
      await finishBridgedAction(token, actionName, succeeded);
      return result;
    });
  }
  void finishBridgedAction(token, actionName, true);
  return result;
}

/**
 * Register a new action handler
 * @param {string} name - Action name (matches data-action attribute)
 * @param {Function} handler - Handler function receiving (element, event)
 */
export function registerAction(name, handler) {
  actions[name] = handler;
}

/**
 * Setup global event delegation
 * Deve ser chamado uma vez na inicialização do app
 */
export function setupActionDispatcher() {
  // Click handler principal
  addCleanupListener(document, 'click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;

    // Don't prevent default on select elements - it breaks the dropdown UI
    if (target.tagName === 'SELECT') {
      return;
    }

    const actionName = target.dataset.action;
    const handler = actions[actionName];

    if (handler) {
      event.preventDefault();
      event.stopPropagation();
      invokeActionHandler(actionName, target, event, handler);
    } else {
      console.warn(`[actions.js] Action "${actionName}" not found`);
    }
  });

  // Change handler para selects e inputs
  addCleanupListener(document, 'change', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;

    const actionName = target.dataset.action;
    const handler = actions[actionName];

    if (handler) {
      event.preventDefault();
      event.stopPropagation();
      invokeActionHandler(actionName, target, event, handler);
    }
  });

  // Keyboard activation para elementos com role="button" (ex.: cards clicáveis)
  // Botões/links nativos já disparam click no Enter/Space — ficam de fora para não duplicar.
  const NATIVE_INTERACTIVE = ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'];
  addCleanupListener(document, 'keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;

    const target = event.target.closest('[data-action]');
    if (!target) return;
    if (NATIVE_INTERACTIVE.includes(target.tagName)) return;
    if (target.getAttribute('role') !== 'button') return;

    const handler = actions[target.dataset.action];
    if (handler) {
      event.preventDefault();
      event.stopPropagation();
      invokeActionHandler(target.dataset.action, target, event, handler);
    }
  });

  // Input handler para search
  addCleanupListener(document, 'input', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;

    const actionName = target.dataset.action;
    const handler = actions[actionName];

    if (handler) {
      invokeActionHandler(actionName, target, event, handler);
    }
  });

  // Focus/blur handlers
  addCleanupListener(document, 'focusin', (event) => {
    const target = event.target.closest('[data-focus-action]');
    if (!target) return;

    const actionName = target.dataset.focusAction;
    const handler = actions[actionName];

    if (handler) {
      handler(target, event);
    }
  });

  addCleanupListener(document, 'focusout', (event) => {
    const target = event.target.closest('[data-blur-action]');
    if (!target) return;

    const actionName = target.dataset.blurAction;
    const handler = actions[actionName];

    if (handler) {
      handler(target, event);
    }
  });

  debugLog('ui', '[actions.js] Dispatcher initialized');
}

export { actions };
