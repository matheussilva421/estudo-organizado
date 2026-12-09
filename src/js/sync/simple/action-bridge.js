import { buildCommand, executeCommand, isDomainAction } from './domain-commands.js';

let installedBridge = null;

function copyState(state) {
  return structuredClone(state);
}

/** Create a bounded adapter for one dispatcher action and one simple repository. */
export function createActionBridge({ scope, getState, getProjection, repository, onResult = null } = {}) {
  if (typeof getState !== 'function' || typeof getProjection !== 'function' ||
    !repository || typeof repository.submit !== 'function') {
    throw new TypeError('Action bridge requires state/projection readers and the simple repository.');
  }

  return {
    begin(action) {
      if (!isDomainAction(action)) return null;
      return { action, beforeState: copyState(getState()) };
    },
    async end(token, { succeeded = true } = {}) {
      if (!token || !succeeded) return null;
      const command = buildCommand({
        scope,
        action: token.action,
        input: { beforeState: token.beforeState, afterState: copyState(getState()) },
        projection: getProjection(),
        origin: 'user',
      });
      const result = await executeCommand(command, repository);
      if (onResult && command) onResult(result, command);
      return result;
    },
  };
}

/** The production app leaves this unset; test/simple-mode harnesses opt in explicitly. */
export function installActionBridgeForHarness(bridge) {
  if (!bridge || typeof bridge.begin !== 'function' || typeof bridge.end !== 'function') {
    throw new TypeError('Harness action bridge must provide begin and end.');
  }
  const previous = installedBridge;
  installedBridge = bridge;
  return () => {
    if (installedBridge === bridge) installedBridge = previous;
  };
}

export function beginAction(action) {
  return installedBridge?.begin(action) ?? null;
}

export function endAction(token, options) {
  if (token === null || token === undefined) return null;
  return installedBridge?.end(token, options) ?? null;
}

/**
 * Capture a synchronous user intent that is not dispatched as a data-action.
 * The returned value is preserved; command submission continues in background
 * so UI callbacks keep their existing synchronous contract.
 */
export function runUserIntent(action, operation) {
  if (typeof operation !== 'function') throw new TypeError('User intent requires an operation.');
  const token = beginAction(action);
  let value;
  try {
    value = operation();
  } catch (error) {
    if (token) void endAction(token, { succeeded: false });
    throw error;
  }
  if (token) void endAction(token, { succeeded: value !== false });
  return value;
}
