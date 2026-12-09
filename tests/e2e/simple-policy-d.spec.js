import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createSimpleAppHarness,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-policy-d';
const GENERATION = 'gen_simple_policy_d_20261209';
const EVENT_ID = 'ev_policy_d';
const PASSWORD = 'simple-policy-d-password';

test('Policy D preserves an offline academic edit as a draft and reapplies it on manual Firestore sync', async ({ browser }) => {
  test.setTimeout(90_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  const email = nextSimpleEmail('simple-policy-d');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  const state = createE2EState();
  state.schemaVersion = 12;
  state.eventos = [{
    id: EVENT_ID, titulo: 'Título original', data: new Date().toISOString().slice(0, 10),
    status: 'agendado', tempoAcumulado: 0, duracao: 60, tipo: 'conteudo', discId: 'disc_1',
  }];
  await harness.seed({ uid: account.localId, generationId: GENERATION, state });
  const session = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
    allowServiceWorker: true,
  });
  const page = session.page;

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
  await session.context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.EstudoApp?.simpleRuntime), null, { timeout: 25_000 });
  await expect.poll(() => page.evaluate(() =>
    window.EstudoApp.simpleRuntime.completeness?.source), { timeout: 20_000 }).toBe('offline-baseline');

  await page.evaluate(() => window.EstudoApp.navigate('calendar'));
  const chip = page.locator(`.cal-event-chip[data-action="open-event-detail"][data-event-id="${EVENT_ID}"]`);
  await chip.click();
  await page.locator('#modal-event-detail-edit').click();
  await page.locator('#event-titulo').fill('Título editado offline');
  await page.locator('[data-action="save-event"]').click();

  await expect.poll(() => page.evaluate(id =>
    window.state.eventos.find(event => event.id === id)?.titulo, EVENT_ID))
    .toBe('Título editado offline');
  await expect.poll(() => page.evaluate(async () =>
    (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length))
    .toBeGreaterThan(0);

  await session.context.setOffline(false);
  await page.evaluate(() => window.EstudoApp.navigate('config'));
  await page.locator('[data-testid="simple-firestore-sync-now"]').click();

  await expect.poll(async () => harness.readSimpleDoc(page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: EVENT_ID,
  }), { timeout: 20_000 }).toMatchObject({ titulo: 'Título editado offline' });
  await expect.poll(() => page.evaluate(async () =>
    (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length), {
    timeout: 10_000,
  }).toBe(0);

  await harness.cleanup();
  await session.context.close();
});
