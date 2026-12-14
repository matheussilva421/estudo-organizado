const AUTHORITY_KEY = 'estudo_simple_authority_v1';
const PROJECTION_KEY = 'estudo_simple_projection_v1';

function storage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function saveSimpleAuthorityCache(control) {
  const store = storage();
  if (!store || !control || typeof control.uid !== 'string' ||
    typeof control.generationId !== 'string' || control.state !== 'simple') return false;
  try {
    store.setItem(AUTHORITY_KEY, JSON.stringify({
      schemaVersion: 1, uid: control.uid, generationId: control.generationId, state: 'simple',
    }));
    return true;
  } catch { return false; }
}

export function readSimpleAuthorityCache(uid, generationId) {
  const store = storage();
  if (!store) return null;
  try {
    const value = JSON.parse(store.getItem(AUTHORITY_KEY) || 'null');
    return value && value.schemaVersion === 1 && value.state === 'simple' &&
      value.uid === uid && (generationId === undefined || value.generationId === generationId) ? value : null;
  } catch { return null; }
}

export function saveSimpleProjectionCache(scope, projection) {
  const store = storage();
  if (!store || !projection?.scope || !projection?.data) return false;
  try {
    store.setItem(PROJECTION_KEY, JSON.stringify({
      schemaVersion: 1,
      scope: { uid: projection.scope.uid, generation: projection.scope.generation },
      data: projection.data,
    }));
    return true;
  } catch { return false; }
}

export function readSimpleProjectionCache(uid, generationId) {
  const store = storage();
  if (!store) return null;
  try {
    const value = JSON.parse(store.getItem(PROJECTION_KEY) || 'null');
    if (!value || value.schemaVersion !== 1 || value.scope?.uid !== uid ||
      value.scope?.generation !== generationId || !value.data) return null;
    return { complete: true, scope: value.scope, data: value.data };
  } catch { return null; }
}
