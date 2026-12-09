const AUTHORITY_GENERATION = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Classify the server-controlled cutover state without allowing client promotion.
 * `null` means the server confirmed no control document; `undefined` is unknown.
 */
export function classifyAuthority(control, clientVersion, scope) {
  if (control === null) return 'legacy';
  if (control === undefined) return 'blocked';
  if (!control || typeof control !== 'object' || Array.isArray(control) ||
    !Number.isSafeInteger(clientVersion) || clientVersion !== 1 || control.schemaVersion !== 1 ||
    control.schemaVersion !== clientVersion ||
    !AUTHORITY_GENERATION.test(control.generationId || '') ||
    !['legacy', 'maintenance', 'simple'].includes(control.state) ||
    !scope || typeof scope.uid !== 'string' || scope.uid.length === 0 ||
    scope.generation !== control.generationId) return 'blocked';
  return control.state;
}

/** Test-only authority bypass is bounded to loopback WebDriver or NODE_ENV=test. */
export function isSyntheticRuntime() {
  if (globalThis.process?.env?.NODE_ENV === 'test') return true;
  const windowRef = globalThis.window;
  const hostname = windowRef?.location?.hostname?.toLowerCase();
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  return loopback && windowRef?.navigator?.webdriver === true;
}
