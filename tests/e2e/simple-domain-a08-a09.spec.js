import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  AUTH_HOST,
  createSimpleAppHarness,
  FIRESTORE_HOST,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-a08a09';
const GENERATION_ID = 'gen_simple_a08_a09_20261209';
const SESSION_ID = 'ev_simple_a08_a09_timer';
const SESSION_TITLE = 'Sessão A08 A09 — consistência domínio';
const PASSWORD = 'simple-a08-a09-password';

let harness;
let contexts = [];

test.beforeEach(async () => {
  harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
});

test.afterEach(async () => {
  await Promise.allSettled(contexts.map(context => context.close()));
  contexts = [];
  await harness?.cleanup();
  harness = null;
});

test('saves automatic Reta Final sessions to Firestore before reload', async ({ browser }) => {
  const email = nextSimpleEmail('simple-reta-final-complete');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  const state = createE2EState();
  state.schemaVersion = 12;
  const today = new Date().toISOString().slice(0, 10);
  const blocks = ['civil', 'portugues'].map((id, ordem) => ({
    id, ordem, discId: 'disc_1', topicos: [], minutos: 30, data: today, status: 'pendente',
  }));
  state.planejamento = { ativo: true, tipo: 'reta_final', planId: 'simple-completion-test',
    retaFinal: { dataFinal: '2099-12-31', blocos: blocks } };
  await harness.seed({ uid: account.localId, generationId: GENERATION_ID, state });
  const { page, context } = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION_ID,
  });
  contexts.push(context);
  await page.locator('#sidebar [data-view="med"]').click();
  const savedIds = [];
  for (const block of blocks) {
    const id = await page.evaluate(blockId => window.state.eventos.find(e =>
      e.rfBlocoId === blockId && e.status === 'agendado')?.id, block.id);
    expect(id).toBeTruthy();
    await page.locator(`#main-content [data-action="mark-studied"][data-event-id="${id}"]`).click();
    const registration = page.locator('#modal-registro-sessao');
    await registration.locator('[data-action="toggle-study-type"][data-tipo="leitura"]').click();
    await registration.locator('[data-action="save-registro-sessao"]').click();
    await expect.poll(() => harness.readSimpleDoc(page, {
      uid: account.localId, generationId: GENERATION_ID, kind: 'eventos', id,
    })).toMatchObject({ status: 'estudei', rfBlocoId: block.id });
    savedIds.push(id);
  }
  await page.reload();
  await expect.poll(() => page.evaluate(ids => ({
    source: window.EstudoApp?.simpleRuntime?.completeness?.source,
    projected: ids.map(id => window.EstudoApp?.simpleRuntime?.projection?.data?.eventos?.[id]?.status),
    rendered: ids.map(id => window.state?.eventos?.find(e => e.id === id)?.status),
  }), savedIds)).toEqual({ source: 'server', projected: ['estudei', 'estudei'], rendered: ['estudei', 'estudei'] });
});

test('A08/A09: records a timed session through the simple UI and reconciles offline, stats, history and clients', async ({ browser }) => {
  test.setTimeout(90_000);
  const email = nextSimpleEmail('simple-a08-a09');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  const state = createE2EState();
  const today = new Date().toISOString().slice(0, 10);
  state.schemaVersion = 12;
  state.eventos.push({
    id: SESSION_ID,
    titulo: SESSION_TITLE,
    data: today,
    dataEstudo: null,
    status: 'agendado',
    tempoAcumulado: 0,
    discId: 'disc_1',
    assId: 'ass_1',
  });

  await harness.seed({ uid: account.localId, generationId: GENERATION_ID, state });
  const primary = await harness.open(browser, {
    email,
    password: PASSWORD,
    uid: account.localId,
    generationId: GENERATION_ID,
  });
  contexts.push(primary.context);
  const second = await harness.open(browser, {
    email,
    password: PASSWORD,
    uid: account.localId,
    generationId: GENERATION_ID,
  });
  contexts.push(second.context);

  expect(await primary.page.evaluate(() => ({
    mode: window.EstudoApp.simpleRuntime.session.mode,
    uid: window.EstudoApp.simpleRuntime.session.scope.uid,
    generation: window.EstudoApp.simpleRuntime.session.scope.generation,
  }))).toEqual({
    mode: 'simple',
    uid: account.localId,
    generation: GENERATION_ID,
  });

  const eventCard = primary.page.locator(`#main-content .event-card[data-event-id="${SESSION_ID}"]`);
  await primary.page.locator('#sidebar .nav-item[data-view="med"]').click();
  await expect(primary.page.locator('#topbar-title')).toHaveText('Study Organizer');
  await expect(eventCard).toContainText(SESSION_TITLE);
  await eventCard.locator('[data-action="toggle-timer"]').click();
  await expect.poll(() => primary.page.evaluate(id =>
    Boolean(window.state.eventos.find(event => event.id === id)?._timerStart), SESSION_ID,
  )).toBe(true);

  const timerButton = primary.page.locator(
    `#main-content [data-action="toggle-timer"][data-event-id="${SESSION_ID}"]`,
  );
  await primary.page.locator('#sidebar .nav-item[data-view="cronometro"]').click();
  await expect(timerButton).toBeVisible();
  await primary.page.waitForTimeout(1_200);
  await timerButton.click();
  await expect.poll(() => primary.page.evaluate(id => {
    const event = window.state.eventos.find(item => item.id === id);
    return event?._timerStart === null && event.tempoAcumulado >= 1;
  }, SESSION_ID), { timeout: 20_000 }).toBe(true);

  await primary.context.setOffline(true);
  await expect.poll(() => primary.page.evaluate(() => navigator.onLine)).toBe(false);
  await timerButton.click();
  await expect.poll(() => primary.page.evaluate(id =>
    Boolean(window.state.eventos.find(event => event.id === id)?._timerStart), SESSION_ID,
  )).toBe(true);
  await primary.page.waitForTimeout(1_200);
  await timerButton.click();
  await expect.poll(() => primary.page.evaluate(id => {
    const event = window.state.eventos.find(item => item.id === id);
    return event?._timerStart === null && event.tempoAcumulado >= 2;
  }, SESSION_ID), { timeout: 20_000 }).toBe(true);

  const localPausedOffline = await primary.page.evaluate(id => {
    const matches = window.state.eventos.filter(event => event.id === id);
    return {
      count: matches.length,
      status: matches[0]?.status,
      tempoAcumulado: matches[0]?.tempoAcumulado,
      discId: matches[0]?.discId,
      assId: matches[0]?.assId,
      tiposEstudo: matches[0]?.sessao?.tiposEstudo,
    };
  }, SESSION_ID);
  expect(localPausedOffline).toMatchObject({
    count: 1,
    status: 'agendado',
    discId: 'disc_1',
    assId: 'ass_1',
  });
  expect(localPausedOffline.tempoAcumulado).toBeGreaterThanOrEqual(2);

  const beforeReconnect = await harness.readSimpleDoc(second.page, {
    uid: account.localId,
    generationId: GENERATION_ID,
    kind: 'eventos',
    id: SESSION_ID,
  });
  expect(beforeReconnect).toMatchObject({ status: 'agendado' });
  expect(beforeReconnect.tempoAcumulado).toBe(0);

  await primary.context.setOffline(false);
  await expect.poll(() => primary.page.evaluate(() => navigator.onLine)).toBe(true);
  await expect.poll(() => primary.page.evaluate(() =>
    window.EstudoApp.simpleRuntime.completeness?.source), { timeout: 20_000 }).toBe('server');
  await primary.page.evaluate(() => window.EstudoApp.navigate('med'));

  await primary.page.locator(
    `#main-content [data-action="mark-studied"][data-event-id="${SESSION_ID}"]`,
  ).click();
  const registration = primary.page.locator('#modal-registro-sessao');
  await expect(registration).toBeVisible();
  await registration.locator('[data-action="toggle-study-type"][data-tipo="leitura"]').click();
  await registration.locator('[data-action="save-registro-sessao"]').click();
  await expect(registration).not.toBeVisible();
  await expect.poll(() => primary.page.evaluate(id => {
    const event = window.state.eventos.find(item => item.id === id);
    return event?.status === 'estudei' && event.sessao?.tiposEstudo?.includes('leitura') &&
      event.tempoAcumulado >= 2;
  }, SESSION_ID)).toBe(true);

  const localCompleted = await primary.page.evaluate(id => {
    const matches = window.state.eventos.filter(event => event.id === id);
    return {
      count: matches.length,
      status: matches[0]?.status,
      tempoAcumulado: matches[0]?.tempoAcumulado,
      discId: matches[0]?.discId,
      assId: matches[0]?.assId,
      tiposEstudo: matches[0]?.sessao?.tiposEstudo,
    };
  }, SESSION_ID);
  expect(localCompleted).toMatchObject({
    count: 1,
    status: 'estudei',
    discId: 'disc_1',
    assId: 'ass_1',
    tiposEstudo: ['leitura'],
  });

  // Policy D: timer edits are local-only until this explicit session save.
  // The manual button is the user-approved point to reapply any draft.
  await primary.page.evaluate(() => window.EstudoApp.navigate('config'));
  await primary.page.locator('[data-testid="simple-firestore-sync-now"]').click();
  await expect.poll(async () => (await harness.readSimpleDoc(primary.page, {
    uid: account.localId, generationId: GENERATION_ID, kind: 'eventos', id: SESSION_ID,
  }))?.tempoAcumulado, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => primary.page.evaluate(async () =>
    (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length), {
    timeout: 15_000,
  }).toBe(0);

  await expect.poll(() => harness.readSimpleDoc(second.page, {
    uid: account.localId,
    generationId: GENERATION_ID,
    kind: 'eventos',
    id: SESSION_ID,
  }), { timeout: 30_000 }).toMatchObject({
    status: 'estudei',
    discId: 'disc_1',
    assId: 'ass_1',
    sessao: { tiposEstudo: ['leitura'] },
  });

  await expect.poll(() => second.page.evaluate(id => {
    const matches = window.state.eventos.filter(event => event.id === id);
    return matches.length === 1 && matches[0].status === 'estudei' &&
      matches[0].sessao?.tiposEstudo?.includes('leitura');
  }, SESSION_ID), { timeout: 30_000 }).toBe(true);

  await second.page.locator('#sidebar .nav-item[data-view="historico-sessoes"]').click();
  const history = second.page.locator('#main-content .session-history-summary');
  await expect(history).toContainText('HISTÓRICO DE SESSÕES');
  await expect(history).toContainText('1 sessões');
  await expect(second.page.locator('#main-content .session-detail-card')).toContainText(
    'Direito Constitucional',
  );

  await primary.page.locator('#sidebar .nav-item[data-view="dashboard"]').click();
  const sessionStat = primary.page.locator('#main-content .stat-card--sessoes .stat-value');
  await expect(sessionStat).toHaveText('1');
  await expect(primary.page.locator('#main-content .stat-card--tempo .stat-value'))
    .not.toHaveText('0:00');

  await primary.page.locator('#sidebar .nav-item[data-view="historico-sessoes"]').click();
  await expect(primary.page.locator('#main-content .session-history-summary'))
    .toContainText('1 sessões');
  await expect(primary.page.locator('#main-content .session-detail-card'))
    .toContainText('Direito Constitucional');

  await primary.page.close();
  const reloadedPage = await primary.context.newPage();
  await reloadedPage.addInitScript(({ authHost, firestoreHost }) => {
    localStorage.setItem('estudo_v1_sync_enabled', 'true');
    window.ESTUDO_FIREBASE_CONFIG = {
      apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-estudo-v1-simple-a08a09',
      appId: 'demo-app',
    };
    window.__ESTUDO_FIREBASE_EMULATOR__ = { authHost, firestoreHost };
  }, { authHost: AUTH_HOST, firestoreHost: FIRESTORE_HOST });
  await reloadedPage.route('**/js/firebase/firebase-runtime-config.js*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.ESTUDO_FIREBASE_CONFIG = ${JSON.stringify({
      apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT_ID, appId: 'demo-app',
    })}; window.ESTUDO_APP_CHECK_SITE_KEY = '';`,
  }));
  await reloadedPage.goto('/');
  const reauthenticatedUid = await reloadedPage.evaluate(async ({ email: value, password }) => {
    const firebaseClient = await import('/js/firebase/firebase-client.js?v=8.37');
    const credential = await firebaseClient.signInWithTestEmail(value, password);
    return credential.user.uid;
  }, { email, password: PASSWORD });
  expect(reauthenticatedUid).toBe(account.localId);
  primary.page = reloadedPage;
  await expect.poll(async () => reloadedPage.evaluate(async () => {
    const firebaseClient = await import('/js/firebase/firebase-client.js?v=8.37');
    const runtime = window.EstudoApp?.simpleRuntime;
    const event = window.state?.eventos?.find(item => item.id === 'ev_simple_a08_a09_timer');
    return {
      url: window.location.href,
      authUid: firebaseClient.initFirebaseServices().auth?.currentUser?.uid || null,
      v1Enabled: localStorage.getItem('estudo_v1_sync_enabled'),
      gated: document.body.classList.contains('v1-sync-gated'),
      runtimeMode: runtime?.session?.mode || null,
      generation: runtime?.session?.scope?.generation || null,
      serverSeenEvents: runtime?.projection?.serverSeen?.eventos === true,
      projectionErrors: runtime?.projection?.errorsByKind || null,
      eventStatus: event?.status || null,
      mainText: document.getElementById('main-content')?.innerText.slice(0, 240) || '',
    };
  }), { timeout: 15_000 }).toMatchObject({
    authUid: account.localId,
    v1Enabled: 'true',
    runtimeMode: 'simple',
    generation: GENERATION_ID,
    eventStatus: 'estudei',
  });
  await expect.poll(() => harness.readSimpleDoc(reloadedPage, {
    uid: account.localId,
    generationId: GENERATION_ID,
    kind: 'eventos',
    id: SESSION_ID,
  }), { timeout: 20_000 }).toMatchObject({
    status: 'estudei',
    tempoAcumulado: localCompleted.tempoAcumulado,
    discId: 'disc_1',
    sessao: { tiposEstudo: ['leitura'] },
  });
  await expect.poll(() => reloadedPage.evaluate(() => ({
    serverSeen: window.EstudoApp?.simpleRuntime?.projection?.serverSeen?.eventos === true,
    errors: window.EstudoApp?.simpleRuntime?.projection?.errorsByKind?.eventos === true,
  })), { timeout: 10_000 }).toMatchObject({ serverSeen: true, errors: false });
});
