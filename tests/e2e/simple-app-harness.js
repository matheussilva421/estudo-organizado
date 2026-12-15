import { doc, setDoc } from 'firebase/firestore';
import { createV1T11Harness } from './v1-next-t11-harness.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';

export const SIMPLE_KINDS = ['editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones'];
export const AUTH_HOST = process.env.AUTH_EMULATOR_HOST ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
export const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';

let sequence = 0;

export function nextSimpleEmail(prefix = 'simple-app') {
  sequence += 1;
  return `${prefix}-${Date.now()}-${sequence}@example.test`;
}

export async function signUpSimpleUser(email, password, projectId) {
  const response = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true, projectId }),
    },
  );
  if (!response.ok) throw new Error(`Auth Emulator signUp: ${response.status}`);
  return response.json();
}

export async function createSimpleAppHarness({ projectId = 'demo-estudo-v1-simple-app' } = {}) {
  const created = await createV1T11Harness({ projectId });
  const environment = created.environment;
  const hub = created.hub;
  await hub.reset();

  async function seed({ uid, generationId, state }) {
    await hub.seedUser({ uid, generationId, state });
    const records = normalizeStateRecords(state);
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      for (const kind of SIMPLE_KINDS) {
        for (const [id, data] of Object.entries(records[kind] || {})) {
          await setDoc(doc(db, 'users', uid, 'v1SimpleNamespaces', generationId, kind, id), data);
        }
      }
      await setDoc(doc(db, 'users', uid, 'v1SimpleControl', 'current'), {
        schemaVersion: 1, generationId, state: 'simple',
      });
    });
  }

  async function open(browser, {
    email, password, uid, generationId, readyTimeout = 20_000, allowServiceWorker = false,
  }) {
    const context = await browser.newContext({
      bypassCSP: true,
      serviceWorkers: allowServiceWorker ? 'allow' : 'block',
    });
    const page = await context.newPage();
    await page.addInitScript(({ authHost, firestoreHost, projectId }) => {
      // Keep storage across reloads in the same context: Firebase auth,
      // the simple authority cache and the projection baseline must survive
      // a real reload. Clear it only for the first document of a new context.
      if (localStorage.getItem('estudo_simple_test_boot') !== '1') {
        localStorage.clear();
        sessionStorage.clear();
      }
      localStorage.setItem('estudo_v1_sync_enabled', 'true');
      localStorage.setItem('estudo_simple_test_boot', '1');
      window.ESTUDO_FIREBASE_CONFIG = {
        apiKey: 'demo-key', authDomain: 'localhost', projectId, appId: 'demo-app',
      };
      window.__ESTUDO_FIREBASE_EMULATOR__ = { authHost, firestoreHost };
    }, { authHost: AUTH_HOST, firestoreHost: FIRESTORE_HOST, projectId });
    await page.route('**/js/firebase/firebase-runtime-config.js*', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.ESTUDO_FIREBASE_CONFIG = ${JSON.stringify({
        apiKey: 'demo-key', authDomain: 'localhost', projectId, appId: 'demo-app',
      })}; window.ESTUDO_APP_CHECK_SITE_KEY = '';`,
    }));
    await page.goto('/');
    await page.evaluate(async ({ email: value, password: secret }) => {
      const client = await import('/js/firebase/firebase-client.js?v=8.37');
      await client.signInWithTestEmail(value, secret);
    }, { email, password });
    await page.waitForFunction(() => Boolean(window.EstudoApp?.simpleRuntime), null,
      { timeout: readyTimeout });
    await page.waitForFunction((generation) => {
      const runtime = window.EstudoApp?.simpleRuntime;
      return runtime?.projection?.serverSeen?.eventos === true &&
        Object.values(runtime.projection.serverSeen).every(Boolean) &&
        runtime?.session?.scope?.uid && runtime.session.scope.generation === generation;
    }, generationId, { timeout: readyTimeout });
    await page.waitForFunction(() => window.EstudoApp?.simpleAdaptersReady === true, null,
      { timeout: readyTimeout });
    await page.waitForFunction(() => !document.body.classList.contains('v1-sync-gated'), null,
      { timeout: readyTimeout });
    return { context, page, uid, generationId };
  }

  async function readSimpleDoc(page, { uid, generationId, kind, id }) {
    return page.evaluate(async ({ uid: accountUid, generationId: generation, kind: collectionName, id: docId }) => {
      const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
      const db = window.EstudoApp.simpleRuntime.session.db;
      const snapshot = await sdk.getDocFromServer(sdk.doc(db, 'users', accountUid,
        'v1SimpleNamespaces', generation, collectionName, docId));
      return snapshot.exists() ? snapshot.data() : null;
    }, { uid, generationId, kind, id });
  }

  return { environment, hub, seed, open, readSimpleDoc, cleanup: () => environment.cleanup() };
}
