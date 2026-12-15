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

  await page.locator('#sidebar [data-view="calendar"]').click();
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

test('Policy D keeps add-minutes local until the session is explicitly saved', async ({ browser }) => {
  test.setTimeout(120_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  let session;
  try {
    const email = nextSimpleEmail('simple-policy-d-add-minutes');
    const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
    const state = createE2EState();
    state.schemaVersion = 12;
    const today = new Date().toISOString().slice(0, 10);
    state.eventos = [{
      id: EVENT_ID, titulo: 'Sessão com meta ajustada', data: today,
      status: 'agendado', tempoAcumulado: 0, duracao: 60, tipo: 'conteudo',
      discId: 'disc_1', assId: 'ass_1',
    }];
    await harness.seed({ uid: account.localId, generationId: GENERATION, state });
    session = await harness.open(browser, {
      email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
    });
    const { page } = session;
    await page.evaluate(() => {
      window.__policyDSubmits = [];
      const repository = window.EstudoApp.simpleRuntime.repository;
      const submit = repository.submit.bind(repository);
      repository.submit = async command => {
        window.__policyDSubmits.push(structuredClone(command));
        return submit(command);
      };
    });
    await page.locator('#sidebar .nav-item[data-view="med"]').click();
    const eventCard = page.locator(`#main-content .event-card[data-event-id="${EVENT_ID}"]`);
    await expect(eventCard).toBeVisible();
    await eventCard.locator('[data-action="toggle-timer"]').click();
    await expect.poll(() => page.evaluate(id =>
      Boolean(window.state.eventos.find(event => event.id === id)?._timerStart), EVENT_ID)).toBe(true);
    await page.locator('#sidebar .nav-item[data-view="cronometro"]').click();
    const timerToggle = page.locator(
      `#main-content [data-action="toggle-timer"][data-event-id="${EVENT_ID}"]:visible`,
    ).first();
    await page.waitForTimeout(1200);
    await timerToggle.click();
    await expect.poll(() => page.evaluate(id => {
      const event = window.state.eventos.find(item => item.id === id);
      return event?._timerStart === null && event.tempoAcumulado >= 1;
    }, EVENT_ID)).toBe(true);
    await timerToggle.click();
    await expect.poll(() => page.evaluate(id =>
      Boolean(window.state.eventos.find(item => item.id === id)?._timerStart), EVENT_ID)).toBe(true);
    const addMinutes = page.locator(
      `[data-action="add-minutes"][data-event-id="${EVENT_ID}"][data-minutes="5"]`,
    );
    await expect(addMinutes).toBeVisible();
    await addMinutes.click();
    await expect.poll(() => page.evaluate(id =>
      window.state.eventos.find(event => event.id === id)?.duracao, EVENT_ID)).toBe(65);

    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__policyDSubmits)).toEqual([]);
    expect(await harness.readSimpleDoc(page, {
      uid: account.localId, generationId: GENERATION, kind: 'eventos', id: EVENT_ID,
    })).toMatchObject({ duracao: 60, status: 'agendado' });
    expect(await page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);

    await page.locator(
      `#main-content [data-action="mark-studied"][data-event-id="${EVENT_ID}"]`,
    ).click();
    const registration = page.locator('#modal-registro-sessao');
    await expect(registration).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__policyDSubmits)).toEqual([]);
    expect(await page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);
    await registration.locator('[data-action="toggle-study-type"][data-tipo="leitura"]').click();
    await registration.locator('[data-action="save-registro-sessao"]').click();
    await expect(registration).not.toBeVisible();
    await expect.poll(async () => harness.readSimpleDoc(page, {
      uid: account.localId, generationId: GENERATION, kind: 'eventos', id: EVENT_ID,
    }), { timeout: 20_000 }).toMatchObject({ status: 'estudei', duracao: 65 });
    await expect.poll(() => page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);
    const submitted = await page.evaluate(() => window.__policyDSubmits);
    expect(submitted.some(command => (command.changes?.duracao === 65) ||
      command.writes?.some(write => write.changes?.duracao === 65))).toBe(true);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(id =>
      window.EstudoApp?.simpleRuntime?.completeness?.source === 'server' &&
      window.state?.eventos?.some(event => event.id === id && event.status === 'estudei' &&
        event.duracao === 65), EVENT_ID, { timeout: 30_000 });
  } finally {
    await session?.context.close();
    await harness.cleanup();
  }
});

test('Policy D preserves a free-timer session and resumes its clock after cancel', async ({ browser }) => {
  test.setTimeout(120_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  let session;
  try {
    const email = nextSimpleEmail('simple-policy-d-free-timer');
    const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
    const state = createE2EState();
    state.schemaVersion = 12;
    await harness.seed({ uid: account.localId, generationId: GENERATION, state });
    session = await harness.open(browser, {
      email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
    });
    const { page } = session;
    await page.locator('#sidebar .nav-item[data-view="cronometro"]').click();
    await page.locator('[data-action="set-crono-livre-disc"]:visible').selectOption('disc_1');
    await page.locator('[data-action="set-crono-livre-ass"]:visible').selectOption('ass_1');
    const freeTimer = page.locator(
      '#main-content [data-action="toggle-timer"][data-event-id="crono_livre"]:visible',
    );
    await freeTimer.click();
    await expect.poll(() => page.evaluate(() =>
      Boolean(window.state.cronoLivre?._timerStart))).toBe(true);

    // Abrir e cancelar restaura o relógio em execução, sem gravar no Firestore.
    await page.waitForTimeout(1300);
    await page.locator('#main-content [data-action="mark-studied"][data-event-id="crono_livre"]:visible').click();
    const registration = page.locator('#modal-registro-sessao');
    await expect(registration).toBeVisible();
    await registration.locator('[data-action="close-modal"]').click();
    await expect(registration).not.toBeVisible();
    await expect.poll(() => page.evaluate(() =>
      Boolean(window.state.cronoLivre?._timerStart))).toBe(true);
    const timerTextBefore = await page.locator('#crono-main-timer').innerText();
    await page.waitForTimeout(1500);
    await expect.poll(() => page.locator('#crono-main-timer').innerText()).not.toBe(timerTextBefore);
    expect(await page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);

    await page.locator('#main-content [data-action="mark-studied"][data-event-id="crono_livre"]:visible').click();
    await expect(registration).toBeVisible();
    await registration.locator('[data-action="toggle-study-type"][data-tipo="leitura"]').click();
    await registration.locator('[data-action="save-registro-sessao"]').click();
    await expect(registration).not.toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const event = window.state.eventos.find(item => item.tipoInfo === 'Sessão Livre');
      return event ? { id: event.id, tempoAcumulado: event.tempoAcumulado, discId: event.discId, assId: event.assId } : null;
    }), { timeout: 10_000 }).toMatchObject({ discId: 'disc_1', assId: 'ass_1' });
    const saved = await page.evaluate(() =>
      window.state.eventos.find(item => item.tipoInfo === 'Sessão Livre'));
    expect(saved.tempoAcumulado).toBeGreaterThanOrEqual(2);
    const readRemote = () => harness.readSimpleDoc(page, {
      uid: account.localId, generationId: GENERATION, kind: 'eventos', id: saved.id,
    });
    let remoteSnapshot = null;
    await expect.poll(async () => {
      const remote = await readRemote();
      if (remote) remoteSnapshot = remote;
      return remote ? {
        status: remote.status, discId: remote.discId, assId: remote.assId,
        tempoAcumulado: remote.tempoAcumulado,
      } : null;
    }, { timeout: 20_000 }).toMatchObject({
      status: 'estudei', discId: 'disc_1', assId: 'ass_1', tempoAcumulado: expect.any(Number),
    });
    expect(remoteSnapshot?.tempoAcumulado).toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(id =>
      window.EstudoApp?.simpleRuntime?.completeness?.source === 'server' &&
      window.state?.eventos?.some(event => event.id === id && event.status === 'estudei' &&
        event.tempoAcumulado >= 2), saved.id, { timeout: 30_000 });
  } finally {
    await session?.context.close();
    await harness.cleanup();
  }
});
