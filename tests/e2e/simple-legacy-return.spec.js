import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createSimpleAppHarness,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-legacy-return';
const GENERATION = 'gen_simple_legacy_return_20261209';
const LEGACY_GENERATION = 'gen_legacy_return_20261209';
const PASSWORD = 'simple-legacy-return-password';

function event(id, overrides = {}) {
  return {
    id,
    titulo: 'Original',
    data: '2026-12-09',
    status: 'agendado',
    tempoAcumulado: 0,
    notas: 'base',
    ...overrides,
  };
}

async function seedLegacyLocal(page, { uid, state, operations }) {
  await page.evaluate(async ({ accountUid, generationId, localState, localOperations }) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('EstudoOrganizadoDB');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(
      ['v1_local_state', 'v1_sync_outbox'], 'readwrite');
    transaction.objectStore('v1_local_state').put({
      key: JSON.stringify([accountUid, generationId]),
      uid: accountUid,
      generationId,
      state: localState,
      verified: true,
      updatedAt: new Date().toISOString(),
    });
    for (const operation of localOperations) {
      transaction.objectStore('v1_sync_outbox').put(operation);
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('legacy seed aborted'));
    });
    database.close();
  }, { accountUid: uid, generationId: LEGACY_GENERATION, localState: state,
    localOperations: operations });
}

test('late 10.21 client keeps recoverable intents, fences conflicts and preserves newer data', async ({ browser }) => {
  test.setTimeout(120_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  const email = nextSimpleEmail('simple-legacy-return');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);

  const base = createE2EState();
  base.schemaVersion = 12;
  const localState = structuredClone(base);
  localState.eventos = [
    event('ev-safe', { titulo: 'Editado A' }),
    event('ev-conflict', { titulo: 'Editado A' }),
    event('ev-deleted', { titulo: 'Editado A' }),
    event('ev-new', { titulo: 'Criado A', notas: 'novo' }),
  ];
  const remoteState = structuredClone(base);
  remoteState.eventos = [
    event('ev-safe', { notas: 'Editado B' }),
    event('ev-conflict', { titulo: 'Editado B' }),
  ];
  await harness.seed({ uid: account.localId, generationId: GENERATION, state: remoteState });

  const session = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  const page = session.page;
  await page.waitForFunction(() => window.EstudoApp?.simpleRuntime?.completeness?.source === 'server',
    null, { timeout: 25_000 });

  const operations = [
    ['legacy-safe', 'ev-safe', 1, event('ev-safe'), event('ev-safe', { titulo: 'Editado A' })],
    ['legacy-conflict', 'ev-conflict', 1, event('ev-conflict'),
      event('ev-conflict', { titulo: 'Editado A' })],
    ['legacy-deleted', 'ev-deleted', 1, event('ev-deleted'),
      event('ev-deleted', { titulo: 'Editado A' })],
    ['legacy-new', 'ev-new', 0, null, event('ev-new', { titulo: 'Criado A', notas: 'novo' })],
  ].map(([opId, entityId, baseRevision, baseEvent, localEvent], index) => ({
    opId,
    uid: account.localId,
    generationId: LEGACY_GENERATION,
    entityKey: `evento:${entityId}`,
    entityType: 'evento',
    entityId,
    collection: 'eventos',
    path: ['eventos', index],
    baseRevision,
    revision: baseRevision + 1,
    action: 'upsert',
    baseRecord: baseEvent ? { key: `evento:${entityId}`, entityType: 'evento',
      entityId, path: ['eventos', index], data: baseEvent } : null,
    data: localEvent,
    status: 'pending',
    sequence: index + 1,
    createdAt: '2026-12-09T12:00:00.000Z',
    updatedAt: '2026-12-09T12:00:00.000Z',
  }));

  await seedLegacyLocal(page, { uid: account.localId, state: localState, operations });
  const recovered = await page.evaluate(async () => {
    const plan = await window.EstudoApp.simpleRuntime.scanLegacyReturn();
    return {
      summary: plan?.summary,
      drafts: (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts())
        .map(draft => ({ intentId: draft.intentId, reason: draft.command?.recoveryDraft?.reason,
          docId: draft.command?.recoveryDraft?.docId })),
    };
  });
  expect(recovered.summary).toMatchObject({ recoverable: 2, conflicts: 2 });
  expect(recovered.drafts).toHaveLength(4);

  await page.evaluate(() => window.EstudoApp.navigate('config'));
  await page.locator('[data-testid="simple-firestore-sync-now"]').click();
  await expect.poll(async () => harness.readSimpleDoc(page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: 'ev-safe',
  }), { timeout: 20_000 }).toMatchObject({ titulo: 'Editado A', notas: 'Editado B' });
  await expect.poll(async () => harness.readSimpleDoc(page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: 'ev-new',
  }), { timeout: 20_000 }).toMatchObject({ titulo: 'Criado A' });

  expect(await harness.readSimpleDoc(page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: 'ev-conflict',
  })).toMatchObject({ titulo: 'Editado B' });
  expect(await harness.readSimpleDoc(page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: 'ev-deleted',
  })).toBeNull();
  await expect.poll(() => page.evaluate(async () =>
    (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length))
    .toBe(2);

  await session.context.close();
  await harness.cleanup();
});
