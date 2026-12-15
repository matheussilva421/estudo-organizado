import { buildCommand, executeCommand, isDomainAction } from './domain-commands.js';

let installedBridge = null;

function copyState(state) {
  return structuredClone(state);
}

function stableValue(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
}

function readPath(value, path) {
  let current = value;
  for (const segment of path.split('.')) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function projectionContainsWrite(projection, write) {
  const records = projection?.data?.[write.kind];
  if (!records) return false;
  const current = records[write.docId];
  if (write.action === 'delete') return current === undefined;
  if (current === undefined) return false;
  if (write.action === 'create') return stableValue(current) === stableValue(write.data);
  if (write.action !== 'patch') return false;
  return Object.entries(write.changes || {}).every(([path, value]) =>
    stableValue(readPath(current, path)) === stableValue(value));
}

async function waitForProjection(getProjection, repository, command) {
  if (typeof repository?.confirmPending !== 'function' ||
      typeof repository?.getWriteRevision !== 'function') return;
  const writes = Array.isArray(command.writes) ? command.writes : [command];
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const projection = getProjection();
    const pending = writes.some(write => projection?.pendingByKind?.[write.kind] === true);
    if (!pending && writes.every(write => projectionContainsWrite(projection, write))) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

/** Create a bounded adapter for one dispatcher action and one simple repository. */
export function createActionBridge({ scope, getState, getProjection, repository, onResult = null, onIdle = null } = {}) {
  if (typeof getState !== 'function' || typeof getProjection !== 'function' ||
    !repository || typeof repository.submit !== 'function') {
    throw new TypeError('Action bridge requires state/projection readers and the simple repository.');
  }

  let tail = Promise.resolve();
  const pendingTokens = new Set();
  let queuedTasks = 0;
  const notifyIfIdle = () => {
    if (pendingTokens.size === 0 && queuedTasks === 0 && typeof onIdle === 'function') onIdle();
  };
  return {
    begin(action) {
      if (!isDomainAction(action)) return null;
      const token = { action, beforeState: copyState(getState()) };
      pendingTokens.add(token);
      return token;
    },
    end(token, { succeeded = true } = {}) {
      if (!token) return Promise.resolve(null);
      if (!pendingTokens.delete(token)) return Promise.resolve(null);
      if (!succeeded) {
        notifyIfIdle();
        return Promise.resolve(null);
      }
      const afterState = copyState(getState());
      queuedTasks += 1;
      const run = async () => {
        const command = buildCommand({
          scope,
          action: token.action,
          input: { beforeState: token.beforeState, afterState },
          projection: getProjection(),
          origin: 'user',
        });
        const result = await executeCommand(command, repository);
        if (result?.status === 'confirmed' && command) {
          await waitForProjection(getProjection, repository, command);
        }
        if (onResult && command) onResult(result, command);
        return result;
      };
      const task = tail.catch(() => {}).then(run);
      tail = task.then(() => undefined, () => undefined);
      return task.finally(() => {
        queuedTasks -= 1;
        notifyIfIdle();
      });
    },
    hasPending() {
      return pendingTokens.size > 0 || queuedTasks > 0;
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
