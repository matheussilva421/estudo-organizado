import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  initializeApp: vi.fn(() => ({ name: 'default' })),
  getApps: vi.fn(() => []),
  getAuth: vi.fn(() => ({ name: 'auth' })),
  initializeFirestore: vi.fn(() => ({ name: 'db' })),
  persistentLocalCache: vi.fn(() => ({ cache: true })),
  persistentMultipleTabManager: vi.fn(() => ({ tabs: true })),
}));

vi.mock('../../src/vendor/firebase-client.bundle.js?v=8.37', () => ({
  ...sdk,
  connectAuthEmulator: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  GoogleAuthProvider: class {},
  getRedirectResult: vi.fn(),
  onAuthStateChanged: vi.fn(),
  onIdTokenChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  initializeAppCheck: vi.fn(),
  ReCaptchaV3Provider: class {},
}));

vi.mock('../../src/js/firebase/firebase-config-default.js?v=8.37', () => ({
  getRuntimeFirebaseConfig: () => ({
    apiKey: 'synthetic',
    authDomain: 'demo.invalid',
    projectId: 'demo-session',
    appId: 'synthetic-app',
  }),
  getRuntimeAppCheckSiteKey: () => '',
}));

import { openSimpleSession } from '../../src/js/sync/simple/session.js';

function makeServices(overrides = {}) {
  const authCallbacks = new Set();
  const services = {
    configured: true,
    db: { name: 'shared-db' },
    auth: { currentUser: null },
    persistenceAvailable: false,
    observeAuth(callback) {
      authCallbacks.add(callback);
      return () => authCallbacks.delete(callback);
    },
    emitAuth(user) {
      for (const callback of [...authCallbacks]) callback(user);
    },
    ...overrides,
  };
  return services;
}

function harnessGate() {
  return { testHarness: true };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('simple Firebase session', () => {
  it('initializes_sdk_once', async () => {
    vi.resetModules();
    const { initFirebaseServices } = await import('../../src/js/firebase/firebase-client.js?v=8.37');

    const first = initFirebaseServices();
    const second = initFirebaseServices();

    expect(second).toBe(first);
    expect(sdk.initializeApp).toHaveBeenCalledTimes(1);
    expect(sdk.initializeFirestore).toHaveBeenCalledTimes(1);
  });

  it('no_dual_writer_start', () => {
    const services = makeServices();
    const first = openSimpleSession({ services, scope: {}, mode: 'legacy' });

    expect(() => openSimpleSession({
      services,
      scope: {},
      mode: 'simple',
      gate: harnessGate(),
    })).toThrow(/session.*active|active.*session/i);

    first.dispose();
    const simple = openSimpleSession({
      services,
      scope: {},
      mode: 'simple',
      gate: harnessGate(),
    });
    simple.dispose();
  });

  it('late_uid_a_callback_is_ignored', () => {
    const services = makeServices();
    const listeners = [];
    const applied = [];
    const scope = {
      subscribe({ uid, onSnapshot }) {
        listeners.push({ uid, onSnapshot });
        return () => {};
      },
      onSnapshot(value) { applied.push(value); },
    };
    const session = openSimpleSession({ services, scope, mode: 'simple', gate: harnessGate() });
    services.emitAuth({ uid: 'A' });
    services.emitAuth({ uid: 'B' });
    listeners[0].onSnapshot({ docs: [{ id: 'private-a' }], metadata: { fromCache: false } });
    listeners[1].onSnapshot({ docs: [{ id: 'private-b' }], metadata: { fromCache: false } });

    expect(listeners.map(({ uid }) => uid)).toEqual(['A', 'B']);
    expect(applied).toHaveLength(1);
    expect(applied[0].uid).toBe('B');
    expect(applied[0].records).toEqual([{ id: 'private-b' }]);
    session.dispose();
  });

  it('cold_offline_never_becomes_empty_remote', () => {
    const services = makeServices();
    let received;
    const session = openSimpleSession({
      services,
      scope: {
        subscribe({ onSnapshot }) {
          onSnapshot({ docs: [], metadata: { fromCache: true } });
          return () => {};
        },
        onSnapshot(value) { received = value; },
      },
      mode: 'simple',
      gate: harnessGate(),
    });
    services.emitAuth({ uid: 'A' });

    expect(received.knowledge).toBe('unknown');
    expect(received.records).toBeNull();
    session.dispose();
  });

  it('persistence_failure_is_not_durable', () => {
    const services = makeServices({ persistenceAvailable: false });
    let received;
    const session = openSimpleSession({
      services,
      scope: {
        subscribe({ onSnapshot }) {
          onSnapshot({ docs: [{ id: 'cached' }], metadata: { fromCache: true } });
          return () => {};
        },
        onSnapshot(value) { received = value; },
      },
      mode: 'simple',
      gate: harnessGate(),
    });
    services.emitAuth({ uid: 'A' });

    expect(received.durable).toBe(false);
    session.dispose();
  });

  it('cache_snapshot_config_alone_is_not_durable', () => {
    const services = makeServices({ persistenceAvailable: true });
    let received;
    const session = openSimpleSession({
      services,
      scope: {
        subscribe({ onSnapshot }) {
          onSnapshot({ docs: [{ id: 'cached' }], metadata: { fromCache: true } });
          return () => {};
        },
        onSnapshot(value) { received = value; },
      },
      mode: 'simple',
      gate: harnessGate(),
    });
    services.emitAuth({ uid: 'A' });

    expect(received.knowledge).toBe('cache');
    expect(received.durable).toBe(false);
    session.dispose();
  });

  it('rejects_forged_simple_gate_outside_synthetic_runtime', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubGlobal('window', {
      location: { hostname: 'app.example.com' },
      __ESTUDO_SIMPLE_SYNC_HARNESS__: 'estudo-simple-sync-harness-v1',
    });

    try {
      expect(() => openSimpleSession({
        services: makeServices(),
        scope: {},
        mode: 'simple',
        gate: harnessGate(),
      })).toThrow(/server-confirmed simple authority/i);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('opens_simple_with_server_confirmed_authority_outside_synthetic_runtime', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubGlobal('window', {
      location: { hostname: 'app.example.com' },
      navigator: { webdriver: false },
    });

    try {
      const session = openSimpleSession({
        services: makeServices(),
        scope: {},
        mode: 'simple',
        authority: 'simple',
      });
      session.dispose();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('rejects_forged_gate_on_loopback_without_webdriver', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubGlobal('window', {
      location: { hostname: '127.0.0.1' },
      navigator: { webdriver: false },
      __ESTUDO_SIMPLE_SYNC_HARNESS__: 'estudo-simple-sync-harness-v1',
    });

    try {
      expect(() => openSimpleSession({
        services: makeServices(),
        scope: {},
        mode: 'simple',
        gate: harnessGate(),
      })).toThrow(/server-confirmed simple authority/i);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('logout_preserves_unresolved_intents', () => {
    const services = makeServices();
    const unresolvedIntents = Object.freeze([{ id: 'intent-a', status: 'pending' }]);
    const scope = { unresolvedIntents };
    const session = openSimpleSession({ services, scope, mode: 'simple', gate: harnessGate() });
    services.emitAuth({ uid: 'A' });
    services.emitAuth(null);

    expect(scope.unresolvedIntents).toBe(unresolvedIntents);
    expect(scope.unresolvedIntents).toEqual([{ id: 'intent-a', status: 'pending' }]);
    expect(scope.uid).toBeNull();
    session.dispose();
  });
});
