import { expect, test } from '@playwright/test';
import { doc, setDoc } from 'firebase/firestore';
import { createSingleEventState, createV1T11Harness } from './v1-next-t11-harness.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { createBaseState, createDisciplina, createEdital, createEvento } from '../helpers/state-builders.js';

const PROJECT_ID = 'demo-estudo-v1-simple-app';
const GENERATION = 'gen_simple_app';
const AUTH_HOST = process.env.AUTH_EMULATOR_HOST ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones'];
let environment;
let hub;
let sequence = 0;

test.skip(!process.env.AUTH_EMULATOR_HOST && !process.env.FIREBASE_AUTH_EMULATOR_HOST,
  'exige Auth/Firestore Emulator');

function nextEmail() {
  sequence += 1;
  return `simple-app-${Date.now()}-${sequence}@example.test`;
}

async function signUp(email, password) {
  const response = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!response.ok) throw new Error(`Auth Emulator signUp: ${response.status}`);
  return response.json();
}

async function seedSimple(uid, state) {
  const records = normalizeStateRecords(state);
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const kind of KINDS) {
      for (const [id, data] of Object.entries(records[kind] || {})) {
        await setDoc(doc(db, 'users', uid, 'v1SimpleNamespaces', GENERATION, kind, id), data);
      }
    }
    await setDoc(doc(db, 'users', uid, 'v1SimpleControl', 'current'), {
      schemaVersion: 1, generationId: GENERATION, state: 'simple',
    });
  });
}

async function openSimpleApp(browser, {
  email, password, uid, expectedEventId = 'ev_simple_app', allowServiceWorker = false,
  cachedStore = false,
}) {
  const context = await browser.newContext({
    bypassCSP: true,
    serviceWorkers: allowServiceWorker ? 'allow' : 'block',
  });
  const page = await context.newPage();
  if (cachedStore) {
    await page.route('**/js/store/indexeddb.js', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        'export async function persistSimplePreRestoreBackup',
        'async function persistSimplePreRestoreBackup',
      );
      await route.fulfill({ response, body });
    });
  }
  await page.addInitScript(({ authHost, firestoreHost }) => {
    if (localStorage.getItem('estudo_simple_test_boot') !== '1') {
      localStorage.clear();
      sessionStorage.clear();
    }
    localStorage.setItem('estudo_v1_sync_enabled', 'true');
    localStorage.setItem('estudo_simple_test_boot', '1');
    window.ESTUDO_FIREBASE_CONFIG = {
      apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-estudo-v1-simple-app',
      appId: 'demo-app',
    };
    window.__ESTUDO_FIREBASE_EMULATOR__ = { authHost, firestoreHost };
    window.__ESTUDO_SIMPLE_CLOUDFLARE__ = {
      baseUrl: 'http://127.0.0.1:8787', token: 'synthetic-backup-token',
    };
  }, { authHost: AUTH_HOST, firestoreHost: FIRESTORE_HOST });
  await page.route('**/js/firebase/firebase-runtime-config.js*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.ESTUDO_FIREBASE_CONFIG = ${JSON.stringify({
      apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT_ID, appId: 'demo-app',
    })}; window.ESTUDO_APP_CHECK_SITE_KEY = '';`,
  }));
  await page.goto('/');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.evaluate(async ({ email: value, password: secret }) => {
        const client = await import('/js/firebase/firebase-client.js?v=8.37');
        await client.signInWithTestEmail(value, secret);
      }, { email, password });
      break;
    } catch (error) {
      if (attempt === 2) throw error;
      await page.waitForTimeout(400);
    }
  }
  await page.waitForFunction(() => Boolean(window.EstudoApp?.simpleRuntime), null, { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() =>
    window.EstudoApp.simpleRuntime.projection?.serverSeen?.eventos === true), {
    timeout: 20_000,
  }).toBe(true);
  await page.waitForFunction(() => Object.values(
    window.EstudoApp.simpleRuntime.projection?.serverSeen || {}).every(Boolean), null,
    { timeout: 20_000 });
  await page.waitForFunction(() => window.EstudoApp?.simpleAdaptersReady === true, null,
    { timeout: 20_000 });
  await expect(page.locator('body')).not.toHaveClass(/v1-sync-gated/);
  if (expectedEventId) {
    await expect.poll(() => page.evaluate(eventId =>
      window.state?.eventos?.some(event => event.id === eventId), expectedEventId), {
      timeout: 20_000,
    }).toBe(true);
  }
  return { context, page, uid };
}

test.describe('simple runtime UI integration', () => {
  for (const cachedStore of [false, true]) test(
    `opens the active simple namespace with ${cachedStore ? 'a cached store module' : 'no legacy data'}`,
    async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    await seedSimple(account.localId, createSingleEventState('Geração ativa', 'simple-only'));
    const { page, context } = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: 'simple-only', cachedStore,
    });
    try {
      await expect(page.locator('body')).not.toHaveClass(/v1-sync-gated/);
      await page.locator('#sidebar [data-view="med"]').click();
      await expect(page.locator('#topbar-title')).toHaveText('Study Organizer');
    } finally {
      await context.close();
    }
  });

  test.beforeEach(async () => {
    const created = await createV1T11Harness({ projectId: PROJECT_ID });
    environment = created.environment;
    hub = created.hub;
    await hub.reset();
  });

  test.afterEach(async () => { await environment?.cleanup(); });

  test('hydrates the real app from the simple namespace and keeps the legacy worker off', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Evento simple inicial', 'ev_simple_app');
    await hub.seedUser({ uid: account.localId, generationId: GENERATION, state });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, { email, password, uid: account.localId });

    expect(await session.page.evaluate(() => window.EstudoApp.simpleRuntime.session.mode)).toBe('simple');
    expect(await session.page.evaluate(() =>
      window.EstudoApp.simpleRuntime.projection.serverSeen.eventos)).toBe(true);
    await expect.poll(() => session.page.evaluate(() => window.state.eventos[0].titulo))
      .toBe('Evento simple inicial');
    await session.context.close();
  });

  test('creates an event through the real dispatcher and confirms the simple document', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Evento simple inicial', 'ev_simple_app');
    await hub.seedUser({ uid: account.localId, generationId: GENERATION, state });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, { email, password, uid: account.localId });

    await session.page.evaluate(() => window.EstudoApp.navigate('med'));
    await session.page.locator('[data-action="open-add-event"]').first().click();
    await session.page.locator('#event-titulo').fill('Evento criado pela interface');
    await session.page.locator('#event-data').fill('2026-12-10');
    await session.page.locator('[data-action="save-event"]').click();

    await expect.poll(() => session.page.evaluate(() =>
      window.state.eventos.some(event => event.titulo === 'Evento criado pela interface')), {
      timeout: 20_000,
    }).toBe(true);
    const eventId = await session.page.evaluate(() =>
      window.state.eventos.find(event => event.titulo === 'Evento criado pela interface')?.id);
    const remoteFromClient = await session.page.evaluate(async ({ uid, eventId, generation }) => {
      const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
      const db = window.EstudoApp.simpleRuntime.session.db;
      const ref = sdk.doc(db, 'users', uid, 'v1SimpleNamespaces', generation, 'eventos', eventId);
      const snapshot = await sdk.getDocFromServer(ref);
      return snapshot.exists() ? snapshot.data() : null;
    }, { uid: account.localId, eventId, generation: GENERATION });
    expect(remoteFromClient).toMatchObject({ titulo: 'Evento criado pela interface' });
    await session.context.close();
  });

  test('restores a missing event from a verified backup through the real app', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Evento preservado', 'ev_simple_app');
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, { email, password, uid: account.localId });
    try {
      const { page } = session;
      const envelope = await page.evaluate(async () => {
        const { buildBackupEnvelope } = await import('/js/sync/simple/backup.js');
        const { applyDelta } = await import('/js/sync/simple/projection.js?v=8.37');
        const current = window.EstudoApp.simpleRuntime.projection;
        const { uid, generation } = current.scope;
        const restored = {
          ...current.data.eventos.ev_simple_app,
          id: 'ev_simple_restore',
          titulo: 'Evento recuperado do backup',
        };
        const { projection } = applyDelta(current, {
          uid, generation, kind: 'eventos',
          changes: [{ type: 'added', id: restored.id, data: restored }],
          metadata: { fromCache: false, hasPendingWrites: false },
        });
        return buildBackupEnvelope({ projection, scope: current.scope, fromProjection: true });
      });
      await page.locator('#sidebar [data-view="config"]').click();
      const confirm = page.locator('#modal-prompt-save');
      const unavailable = page.getByText('Backup verificado inválido ou sem adapter simples instalado.');
      const openPreview = async () => {
        const picker = page.waitForEvent('filechooser');
        await page.locator('[data-action="import-data"]').click();
        await (await picker).setFiles({
          name: 'backup-verificado.json', mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(envelope)),
        });
        await expect(confirm.or(unavailable).filter({ visible: true })).toBeVisible({ timeout: 5_000 });
        expect(await unavailable.isVisible(), 'O app precisa instalar o adaptador de restauração').toBe(false);
        await expect(confirm).toHaveText('Restaurar backup verificado');
      };
      const titles = () => page.evaluate(() => window.state.eventos.map(event => event.titulo).sort());
      await openPreview();
      expect(await titles()).toEqual(['Evento preservado']);

      await seedSimple(account.localId, createSingleEventState('Alteração em outro cliente', 'ev_simple_app'));
      await expect.poll(titles).toEqual(['Alteração em outro cliente']);
      await confirm.click();
      await expect.poll(() => page.locator('.toast').allTextContents()).toEqual(
        expect.arrayContaining([expect.stringMatching(/restauração foi cancelada|revise o backup/i)]),
      );
      expect(await titles()).toEqual(['Alteração em outro cliente']);
      await page.locator('#modal-prompt').getByRole('button', { name: 'Cancelar', exact: true })
        .click({ timeout: 5_000 });

      await seedSimple(account.localId, state);
      await expect.poll(titles).toEqual(['Evento preservado']);
      await openPreview();
      await confirm.click();
      await expect.poll(titles).toEqual(['Evento preservado', 'Evento recuperado do backup']);
      const protectedBackup = await page.evaluate(async scope => {
        const { ensureDB, STORE_NAME } = await import('/js/store/indexeddb.js');
        const database = await ensureDB();
        return new Promise((resolve, reject) => {
          const key = JSON.stringify(['simple-pre-restore', scope.uid, scope.generation]);
          const request = database.transaction(STORE_NAME).objectStore(STORE_NAME).get(key);
          request.onsuccess = () => resolve(request.result?.data.eventos.map(event => event.titulo));
          request.onerror = () => reject(request.error);
        });
      }, envelope.scope);
      expect(protectedBackup).toEqual(['Evento preservado']);
      await page.reload();
      await expect.poll(titles).toEqual(['Evento preservado', 'Evento recuperado do backup']);
    } finally {
      await session.context.close();
    }
  });

  test('restores a large legacy JSON backup through the simple adapter in bounded batches', async ({ browser }) => {
    test.setTimeout(120_000);
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    await seedSimple(account.localId, { schemaVersion: 12 });
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: null,
    });
    try {
      const { page } = session;
      const eventos = Array.from({ length: 140 }, (_, index) => createEvento({
        id: `ev_restore_${index}`,
        titulo: `Evento restaurado ${index}`,
        data: '2026-12-20',
      }));
      const legacy = createBaseState({ schemaVersion: 12, eventos, config: {
        ...createBaseState().config, tema: 'codex', mostrarNumeroSemana: true,
      } });
      await page.locator('#sidebar [data-view="config"]').click();
      const picker = page.waitForEvent('filechooser');
      await page.locator('[data-action="import-data"]').click();
      await (await picker).setFiles({
        name: 'backup-legado.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(legacy)),
      });
      const confirm = page.locator('#modal-prompt-save');
      await expect(confirm).toHaveText('Restaurar backup verificado', { timeout: 20_000 });
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect.poll(() => page.evaluate(() => window.state.eventos?.length), {
        timeout: 90_000,
      }).toBe(140);
      await expect(page.locator('.toast')).toContainText('Backup restaurado e confirmado no Firestore.');
      await expect.poll(() => page.evaluate(async ({ uid, generation }) => {
        const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
        const db = window.EstudoApp.simpleRuntime.session.db;
        const snapshot = await sdk.getDocsFromServer(sdk.collection(
          db, 'users', uid, 'v1SimpleNamespaces', generation, 'eventos'));
        return snapshot.size;
      }, { uid: account.localId, generation: GENERATION }), { timeout: 30_000 }).toBe(140);
      await page.reload();
      await expect.poll(() => page.evaluate(() => window.state.eventos?.length), {
        timeout: 30_000,
      }).toBe(140);
    } finally {
      await session.context.close();
    }
  });

  test('serializes rapid same-tab discipline edits without losing a confirmed projection', async ({ browser }) => {
    test.setTimeout(120_000);
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createBaseState({
      schemaVersion: 12,
      editais: [createEdital({ id: 'ed_rapid', nome: 'Edital rápido', disciplinas: [
        createDisciplina({ id: 'disc_rapid', nome: 'Disciplina rápida', assuntos: [], aulas: [] }),
      ] })],
    });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: null,
    });
    try {
      const { page } = session;
      await page.locator('#sidebar [data-view="editais"]').click();
      await page.locator('[data-action="open-disc-manager"][data-disc-id="disc_rapid"]:visible').click();
      await page.locator('#new-assunto-nome').fill('Tópico rápido');
      await page.locator('[data-action="add-assunto"]:visible').click();
      await page.locator('[data-action="switch-manager-tab"][data-tab="aulas"]:visible').click();
      await page.locator('#new-aula-bulk').fill('Aula rápida 1\nAula rápida 2');
      await page.locator('[data-action="add-bulk-aulas"]:visible').click();
      await page.locator('#tab-manager-aulas input[data-action="toggle-aula-estudada"]:visible').first().check();
      await page.locator('#dm-nome').fill('Disciplina rápida editada');
      await page.locator('[data-action="save-disc-manager"]:visible').click();
      await page.locator('#modal-disc-manager').waitFor({ state: 'hidden' });

      await expect.poll(() => page.evaluate(async ({ uid, generation }) => {
        const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
        const db = window.EstudoApp.simpleRuntime.session.db;
        const snap = await sdk.getDocFromServer(sdk.doc(
          db, 'users', uid, 'v1SimpleNamespaces', generation, 'disciplinas', 'disc_rapid'));
        const data = snap.exists() ? snap.data() : null;
        return data && {
          nome: data.nome, assuntos: data.assuntos?.length,
          aulas: data.aulas?.length, primeiraEstudada: data.aulas?.[0]?.estudada === true,
        };
      }, { uid: account.localId, generation: GENERATION }), { timeout: 30_000 }).toEqual({
        nome: 'Disciplina rápida editada', assuntos: 1, aulas: 2, primeiraEstudada: true,
      });
      await expect.poll(() => page.evaluate(async () =>
        (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length), {
        timeout: 10_000,
      }).toBe(0);
      await page.reload();
      await expect.poll(() => page.evaluate(() => {
        const disc = window.state.editais.flatMap(e => e.disciplinas || [])
          .find(item => item.id === 'disc_rapid');
        return disc && {
          nome: disc.nome, assuntos: disc.assuntos?.length,
          aulas: disc.aulas?.length, primeiraEstudada: disc.aulas?.[0]?.estudada === true,
        };
      }), { timeout: 30_000 }).toEqual({
        nome: 'Disciplina rápida editada', assuntos: 1, aulas: 2, primeiraEstudada: true,
      });
    } finally {
      await session.context.close();
    }
  });

  test('deletes an edital through both confirmations and keeps it deleted after reload', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createBaseState({
      schemaVersion: 12,
      editais: [createEdital({ id: 'ed_delete', nome: 'Edital para excluir', disciplinas: [
        createDisciplina({ id: 'disc_delete', nome: 'Disciplina para excluir', assuntos: [], aulas: [] }),
      ] })],
    });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: null,
    });
    try {
      const { page } = session;
      await page.locator('#sidebar [data-view="editais"]').click();
      await page.locator('[data-action="delete-edital"][data-edital-id="ed_delete"]:visible').click();
      await expect(page.locator('#modal-confirm')).toHaveClass(/open/);
      await page.locator('#confirm-ok-btn').click();
      await expect(page.locator('#confirm-title')).toHaveText('Excluir edital');
      await page.locator('#confirm-ok-btn').click();

      await expect.poll(() => page.evaluate(async ({ uid, generation }) => {
        const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
        const db = window.EstudoApp.simpleRuntime.session.db;
        const snap = await sdk.getDocFromServer(sdk.doc(
          db, 'users', uid, 'v1SimpleNamespaces', generation, 'editais', 'ed_delete'));
        return snap.exists();
      }, { uid: account.localId, generation: GENERATION }), { timeout: 20_000 }).toBe(false);
      await page.reload();
      await expect.poll(() => page.evaluate(() =>
        window.EstudoApp?.simpleRuntime?.completeness?.complete === true &&
        window.state.editais.length), { timeout: 30_000 }).toBe(0);
      await expect.poll(() => page.evaluate(async () =>
        (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);
    } finally {
      await session.context.close();
    }
  });

  test('archives the active edital by promoting an archived successor and persists both sides', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createBaseState({
      schemaVersion: 12,
      editais: [
        createEdital({ id: 'ed_archived', nome: 'Sucessor arquivado', arquivado: true, arquivadoEm: '2026-10-01T10:00:00.000Z' }),
        createEdital({ id: 'ed_active', nome: 'Principal ativo', arquivado: false, arquivadoEm: null }),
      ],
    });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: null,
    });
    try {
      const { page } = session;
      await page.locator('#sidebar [data-view="editais"]').click();
      await page.locator('[data-action="archive-edital"][data-edital-id="ed_active"]:visible').click();
      await expect(page.locator('#prompt-successor-select')).toBeVisible();
      await page.locator('#prompt-successor-select').selectOption('ed_archived');
      await page.locator('#modal-prompt-save').click();

      await expect.poll(() => page.evaluate(async ({ uid, generation }) => {
        const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
        const db = window.EstudoApp.simpleRuntime.session.db;
        const read = async id => {
          const snap = await sdk.getDocFromServer(sdk.doc(db, 'users', uid,
            'v1SimpleNamespaces', generation, 'editais', id));
          return snap.exists() ? snap.data() : null;
        };
        const [active, archived] = await Promise.all([read('ed_active'), read('ed_archived')]);
        return { activeArchived: active?.arquivado === true && Boolean(active?.arquivadoEm),
          successorActive: archived?.arquivado === false && archived?.arquivadoEm === null };
      }, { uid: account.localId, generation: GENERATION }), { timeout: 20_000 }).toEqual({
        activeArchived: true, successorActive: true,
      });
      await page.reload();
      await expect.poll(() => page.evaluate(() => {
        if (window.EstudoApp?.simpleRuntime?.completeness?.complete !== true) return null;
        const active = window.state.editais.find(e => e.id === 'ed_active');
        const successor = window.state.editais.find(e => e.id === 'ed_archived');
        return { activeArchived: active?.arquivado === true, successorActive: successor?.arquivado === false };
      }), { timeout: 30_000 }).toEqual({ activeArchived: true, successorActive: true });
    } finally {
      await session.context.close();
    }
  });

  test('sends a verified backup through the immutable local Worker button', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Backup simple', 'ev_simple_backup');
    state.config = { ...state.config, cfUrl: 'http://127.0.0.1:8787',
      cfToken: 'synthetic-backup-token' };
    await hub.seedUser({ uid: account.localId, generationId: GENERATION, state });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: 'ev_simple_backup',
    });
    await session.page.locator('#sidebar [data-view="config"]').click();
    const button = session.page.locator('[data-action="simple-cloudflare-backup"]');
    await expect(button).toBeVisible();
    await button.click();
    await expect(session.page.locator('.toast')).toContainText(/Backup independente|verificado/i, {
      timeout: 20_000,
    });
    await session.context.close();
  });

  test('manual Firestore button confirms the SDK barrier and reports offline pending', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Manual Firestore', 'ev_simple_firestore');
    await hub.seedUser({ uid: account.localId, generationId: GENERATION, state });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: 'ev_simple_firestore',
    });
    await session.page.evaluate(() => window.EstudoApp.navigate('config'));
    const button = session.page.getByTestId('simple-firestore-sync-now');
    await expect(button).toBeVisible();
    await button.click();
    await expect.poll(() => session.page.evaluate(() =>
      [...document.querySelectorAll('.toast')].map(item => item.textContent))).toContainEqual(
      expect.stringMatching(/Dados atualizados na nuvem|Tudo sincronizado/i));

    await session.context.setOffline(true);
    await button.click();
    await expect.poll(() => session.page.evaluate(() =>
      [...document.querySelectorAll('.toast')].map(item => item.textContent))).toContainEqual(
      expect.stringMatching(/Ainda há alterações|pendente|offline|disponibilidade/i));
    await session.context.setOffline(false);
    await button.click();
    await expect.poll(() => session.page.evaluate(() =>
      [...document.querySelectorAll('.toast')].map(item => item.textContent))).toContainEqual(
      expect.stringMatching(/Dados atualizados na nuvem|Tudo sincronizado/i));
    await session.context.close();
  });

  test('reopens a verified simple projection offline without starting the legacy writer', async ({ browser }) => {
    const email = nextEmail();
    const password = 'simple-app-password';
    const account = await signUp(email, password);
    const state = createSingleEventState('Offline simple', 'ev_simple_offline');
    await hub.seedUser({ uid: account.localId, generationId: GENERATION, state });
    await seedSimple(account.localId, state);
    const session = await openSimpleApp(browser, {
      email, password, uid: account.localId, expectedEventId: 'ev_simple_offline',
      allowServiceWorker: true,
    });
    await expect.poll(() => session.page.evaluate(() => Boolean(localStorage.getItem(
      'estudo_simple_authority_v1')))).toBe(true);
    await session.page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise(resolve => {
          navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
        });
      }
    });
    await session.context.setOffline(true);
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    await session.page.waitForFunction(() => Boolean(window.EstudoApp?.simpleRuntime), null,
      { timeout: 25_000 });
    await expect.poll(() => session.page.evaluate(() =>
      window.EstudoApp.simpleRuntime.session.mode)).toBe('simple');
    await expect.poll(() => session.page.evaluate(() =>
      window.state?.eventos?.some(event => event.id === 'ev_simple_offline'))).toBe(true);
    await session.context.setOffline(false);
    await session.context.close();
  });
});
