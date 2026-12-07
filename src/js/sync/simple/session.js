import {
  initFirebaseServices,
  observeFirebaseAuth,
} from '../../firebase/firebase-client.js?v=8.37';

const activeSessions = new WeakMap();
const SIMPLE_HARNESS_MARKER = 'estudo-simple-sync-harness-v1';

function isSyntheticRuntime() {
  if (globalThis.process?.env?.NODE_ENV === 'test') return true;
  const windowRef = globalThis.window;
  const hostname = windowRef?.location?.hostname?.toLowerCase();
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  return loopback && windowRef.__ESTUDO_SIMPLE_SYNC_HARNESS__ === SIMPLE_HARNESS_MARKER;
}

function authorizeMode(mode, gate) {
  if (mode !== 'legacy' && mode !== 'simple') {
    throw new TypeError('Session mode must be legacy or simple.');
  }
  if (mode === 'simple' && (gate?.testHarness !== true || !isSyntheticRuntime())) {
    throw new Error('Simple session requires the synthetic runtime and test harness gate.');
  }
}

function snapshotState(snapshot) {
  const fromCache = snapshot?.metadata?.fromCache;
  const documents = Array.isArray(snapshot?.docs) ? snapshot.docs : null;
  const hasDocuments = documents !== null && documents.length > 0;
  const knownServerState = fromCache === false && documents !== null;
  const knownCacheState = fromCache === true && hasDocuments;
  const records = knownServerState || knownCacheState
    ? documents.map((doc) => typeof doc.data === 'function'
      ? { id: doc.id, ...doc.data() }
      : doc)
    : null;
  return {
    knowledge: records === null ? 'unknown' : knownServerState ? 'server' : 'cache',
    records,
    // SDK cache configuration and fromCache metadata do not prove durability.
    durable: false,
    hasPendingWrites: snapshot?.metadata?.hasPendingWrites === true,
  };
}

/**
 * Opens one mutually exclusive sync mode over the existing Firebase singleton.
 * Scope hooks: subscribe({uid, epoch, onSnapshot, onError}) returns unsubscribe;
 * onSnapshot(state) receives knowledge/records/durable/pending metadata.
 * Auth changes advance epoch; unresolvedIntents are owned by scope and preserved.
 */
export function openSimpleSession({ services, scope, mode, gate } = {}) {
  authorizeMode(mode, gate);
  if (!scope || typeof scope !== 'object') throw new TypeError('A session scope is required.');

  const firebase = services ?? initFirebaseServices();
  if (firebase?.configured === false) throw new Error('Firebase is not configured.');
  const db = firebase?.db;
  if (!db) throw new Error('Firebase Firestore is unavailable.');

  const key = firebase.auth || firebase;
  const current = activeSessions.get(key);
  if (current && current.mode !== mode) {
    throw new Error('An active sync session already owns this Firebase service.');
  }
  if (current) throw new Error('A sync session is already active for this Firebase service.');

  let epoch = 0;
  let uid = null;
  let disposed = false;
  let unsubscribeAuth = () => {};
  let unsubscribeScope = () => {};
  const session = { mode };
  activeSessions.set(key, session);

  const clearScopeSubscription = () => {
    const unsubscribe = unsubscribeScope;
    unsubscribeScope = () => {};
    try { unsubscribe(); } catch { /* scope cleanup must not retain the session lock */ }
  };

  const handleAuth = (user) => {
    if (disposed) return;
    const nextUid = user?.uid ?? null;
    if (nextUid === uid) return;
    uid = nextUid;
    epoch += 1;
    clearScopeSubscription();
    scope.uid = uid;
    scope.epoch = epoch;
    scope.onIdentityChange?.({ uid, epoch });
    if (!uid || mode !== 'simple' || typeof scope.subscribe !== 'function') return;

    const capturedUid = uid;
    const capturedEpoch = epoch;
    const isCurrent = () => !disposed && uid === capturedUid && epoch === capturedEpoch;
    const returned = scope.subscribe({
      uid: capturedUid,
      epoch: capturedEpoch,
      onSnapshot(snapshot) {
        if (!isCurrent()) return;
        scope.onSnapshot?.({
          uid: capturedUid,
          epoch: capturedEpoch,
          ...snapshotState(snapshot),
        });
      },
      onError(error) {
        if (!isCurrent()) return;
        scope.onError?.(error, { uid: capturedUid, epoch: capturedEpoch });
      },
    });
    const stop = typeof returned === 'function' ? returned : () => {};
    if (isCurrent()) unsubscribeScope = stop;
    else stop();
  };

  try {
    const observeAuth = firebase.observeAuth;
    if (typeof observeAuth === 'function') {
      const returned = observeAuth.call(firebase, handleAuth);
      unsubscribeAuth = typeof returned === 'function' ? returned : () => {};
    } else {
      const returned = observeFirebaseAuth(handleAuth);
      unsubscribeAuth = typeof returned === 'function' ? returned : () => {};
    }
  } catch (error) {
    disposed = true;
    clearScopeSubscription();
    activeSessions.delete(key);
    throw error;
  }

  return {
    scope,
    db,
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch += 1;
      uid = null;
      clearScopeSubscription();
      try { unsubscribeAuth(); } finally {
        scope.uid = null;
        scope.epoch = epoch;
        scope.onIdentityChange?.({ uid: null, epoch });
        if (activeSessions.get(key) === session) activeSessions.delete(key);
      }
    },
  };
}
