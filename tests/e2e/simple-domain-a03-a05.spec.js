import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createSimpleAppHarness,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-a03a05';
const GENERATION = 'gen_simple_domain_a03_a05';
const PASSWORD = 'simple-a03-a05-password';

let harness;
const openSessions = [];
let projectSequence = 0;

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function createSeedState({ cycle = false, event = false } = {}) {
  const state = createE2EState();
  state.schemaVersion = 12;
  if (event) state.eventos = [{
    id: 'ev_simple_a03_delete',
    titulo: 'Evento sintético para excluir',
    data: localDateString(),
    status: 'agendado',
    tempoAcumulado: 0,
    duracao: 60,
    tipo: 'conteudo',
    discId: 'disc_1',
    assId: null,
  }];
  if (cycle) state.planejamento = {
    ativo: true,
    tipo: 'ciclo',
    disciplinas: ['disc_1'],
    sequencia: [{
      id: 'seq_simple_a03_a05',
      discId: 'disc_1',
      minutosAlvo: 45,
      concluido: false,
      status: 'pendente',
    }],
    ciclosCompletos: 0,
    dataInicioCicloAtual: new Date().toISOString(),
    horarios: {
      diasAtivos: [0, 1, 2, 3, 4, 5, 6],
      dataInicial: localDateString(),
      dataFinal: localDateString(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    },
    skippedSlots: [],
    slotOverrides: [],
  };
  return state;
}

async function waitForCompleteServerProjection(page, generationId = GENERATION) {
  try {
    await page.waitForFunction(generation => {
      const runtime = window.EstudoApp?.simpleRuntime;
      return runtime?.session?.mode === 'simple' &&
        runtime?.session?.scope?.generation === generation &&
        runtime?.completeness?.complete === true &&
        runtime.completeness.source === 'server';
    }, generationId, { timeout: 20_000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => {
      const runtime = window.EstudoApp?.simpleRuntime;
      return {
        runtimePresent: Boolean(runtime),
        mode: runtime?.session?.mode || null,
        uid: runtime?.session?.scope?.uid || null,
        generation: runtime?.session?.scope?.generation || null,
        completeness: runtime?.completeness || null,
        firebaseUser: window.firebase?.auth?.().currentUser?.uid || null,
        gated: document.body.classList.contains('v1-sync-gated'),
        title: document.querySelector('#topbar-title')?.textContent || null,
        gate: document.querySelector('[data-v1-sync-gate]')?.getAttribute('data-v1-sync-gate') || null,
      };
    });
    throw new Error(`${error.message}; runtime observation=${JSON.stringify(diagnostic)}`);
  }
}

async function remoteEventDocs(page, { uid, generationId = GENERATION }) {
  return page.evaluate(async ({ accountUid, generation }) => {
    const sdk = await import('/vendor/firebase-client.bundle.js?v=8.37');
    const db = window.EstudoApp.simpleRuntime.session.db;
    const snapshot = await sdk.getDocsFromServer(sdk.collection(db, 'users', accountUid,
      'v1SimpleNamespaces', generation, 'eventos'));
    return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  }, { accountUid: uid, generation: generationId });
}

async function watchCommandStatuses(page) {
  await page.evaluate(() => {
    window.__simpleA03A05CommandStatuses = [];
    window.addEventListener('app:simple-command-status', event => {
      window.__simpleA03A05CommandStatuses.push(event.detail);
    });
  });
}

async function commandWriteRevision(page) {
  return page.evaluate(() => window.EstudoApp.simpleRuntime.repository.getWriteRevision());
}

async function assertNoCommandFailures(page) {
  expect(await page.evaluate(() => window.__simpleA03A05CommandStatuses)).toEqual([]);
}

test.beforeEach(async () => {
  projectSequence += 1;
  harness = await createSimpleAppHarness({ projectId: `${PROJECT_ID}-${projectSequence}` });
  openSessions.length = 0;
});

test.afterEach(async () => {
  await Promise.all(openSessions.map(({ context }) => context.close()));
  openSessions.length = 0;
  await harness?.cleanup();
  harness = null;
});

test('A03: creates, edits, deletes, reopens from server and converges without echo', async ({ browser }) => {
  test.setTimeout(90_000);
  const email = nextSimpleEmail('simple-a03');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  await harness.seed({
    uid: account.localId,
    generationId: GENERATION,
    state: createSeedState(),
  });

  let primary = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(primary);
  await waitForCompleteServerProjection(primary.page);
  await watchCommandStatuses(primary.page);
  expect(await commandWriteRevision(primary.page)).toBe(0);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toEqual([]);

  const peer = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(peer);
  await waitForCompleteServerProjection(peer.page);
  await watchCommandStatuses(peer.page);
  expect(await commandWriteRevision(peer.page)).toBe(0);

  const title = 'Evento A03 criado pela interface';
  const updatedTitle = 'Evento A03 editado pela interface';
  const today = localDateString();
  await primary.page.evaluate(() => window.EstudoApp.navigate('calendar'));
  await primary.page.locator('[data-action="open-add-event"]').first().click();
  await primary.page.locator('#event-disc').selectOption('disc_1');
  await primary.page.locator('#event-titulo').fill(title);
  await primary.page.locator('#event-data').fill(today);
  await primary.page.locator('#event-duracao').selectOption('60');
  await primary.page.locator('[data-action="save-event"]').click();

  await expect.poll(() => primary.page.evaluate(eventTitle =>
    window.state.eventos.filter(event => event.titulo === eventTitle).length, title)).toBe(1);
  const eventId = await primary.page.evaluate(eventTitle =>
    window.state.eventos.find(event => event.titulo === eventTitle)?.id, title);
  expect(eventId).toBeTruthy();
  await expect.poll(async () => harness.readSimpleDoc(primary.page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: eventId,
  })).toMatchObject({
    titulo: title,
    data: today,
    duracao: 60,
    discId: 'disc_1',
  });
  await expect.poll(() => peer.page.evaluate(expectedTitle =>
    window.state.eventos.filter(event => event.titulo === expectedTitle).length, title)).toBe(1);
  expect(await remoteEventDocs(peer.page, { uid: account.localId })).toHaveLength(1);
  expect(await commandWriteRevision(primary.page)).toBe(1);
  expect(await commandWriteRevision(peer.page)).toBe(0);

  const eventChip = () => primary.page.locator(
    `.cal-event-chip[data-action="open-event-detail"][data-event-id="${eventId}"]`
  );
  await eventChip().click();
  await primary.page.locator('#modal-event-detail-edit').click();
  await primary.page.locator('#event-titulo').fill(updatedTitle);
  await primary.page.locator('[data-action="save-event"]').click();

  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.find(event => event.id === id)?.titulo, eventId)).toBe(updatedTitle);
  await expect.poll(() => commandWriteRevision(primary.page)).toBe(2);
  await expect.poll(async () => harness.readSimpleDoc(primary.page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: eventId,
  })).toMatchObject({ titulo: updatedTitle, data: today, discId: 'disc_1' });
  await expect.poll(() => peer.page.evaluate(id =>
    window.state.eventos.find(event => event.id === id)?.titulo, eventId)).toBe(updatedTitle);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toHaveLength(1);
  expect(await commandWriteRevision(primary.page)).toBe(2);
  expect(await commandWriteRevision(peer.page)).toBe(0);

  await primary.context.close();
  primary = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(primary);
  await waitForCompleteServerProjection(primary.page);
  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.find(event => event.id === id)?.titulo, eventId)).toBe(updatedTitle);
  expect(await commandWriteRevision(primary.page)).toBe(0);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toMatchObject([
    { id: eventId, titulo: updatedTitle, data: today, discId: 'disc_1' },
  ]);
  await watchCommandStatuses(primary.page);

  await primary.page.evaluate(() => window.EstudoApp.navigate('calendar'));
  await eventChip().click();
  await primary.page.locator('#modal-event-detail-delete').click();
  await primary.page.locator('#confirm-ok-btn').click();

  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  await expect.poll(async () => harness.readSimpleDoc(primary.page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: eventId,
  })).toBeNull();
  await expect.poll(() => peer.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toEqual([]);
  // The page was reopened before this deletion, so its repository starts a
  // fresh per-instance write revision; the delete is its first command.
  expect(await commandWriteRevision(primary.page)).toBe(1);
  expect(await commandWriteRevision(peer.page)).toBe(0);
  await assertNoCommandFailures(primary.page);
  await assertNoCommandFailures(peer.page);

  await primary.context.close();
  primary = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(primary);
  await waitForCompleteServerProjection(primary.page);
  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toEqual([]);
  expect(await commandWriteRevision(primary.page)).toBe(0);
});

test('A03: deletes an event through the calendar and converges without resurrecting it', async ({ browser }) => {
  const email = nextSimpleEmail('simple-a03-delete');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  await harness.seed({
    uid: account.localId,
    generationId: GENERATION,
    state: createSeedState({ event: true }),
  });

  let primary = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(primary);
  await waitForCompleteServerProjection(primary.page);
  await watchCommandStatuses(primary.page);
  const peer = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(peer);
  await waitForCompleteServerProjection(peer.page);
  await watchCommandStatuses(peer.page);
  expect(await commandWriteRevision(primary.page)).toBe(0);
  expect(await commandWriteRevision(peer.page)).toBe(0);

  const eventId = 'ev_simple_a03_delete';
  await primary.page.evaluate(() => window.EstudoApp.navigate('calendar'));
  const chip = primary.page.locator(
    `.cal-event-chip[data-action="open-event-detail"][data-event-id="${eventId}"]`
  );
  await expect(chip).toBeVisible();
  await chip.click();
  await primary.page.locator('#modal-event-detail-delete').click();
  await primary.page.locator('#confirm-ok-btn').click();

  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  await expect.poll(async () => harness.readSimpleDoc(primary.page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: eventId,
  })).toBeNull();
  await expect.poll(() => peer.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toEqual([]);
  expect(await commandWriteRevision(primary.page)).toBe(1);
  expect(await commandWriteRevision(peer.page)).toBe(0);
  await assertNoCommandFailures(primary.page);
  await assertNoCommandFailures(peer.page);

  await primary.context.close();
  primary = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(primary);
  await waitForCompleteServerProjection(primary.page);
  await watchCommandStatuses(primary.page);
  await expect.poll(() => primary.page.evaluate(id =>
    window.state.eventos.some(event => event.id === id), eventId)).toBe(false);
  expect(await remoteEventDocs(primary.page, { uid: account.localId })).toEqual([]);
  expect(await commandWriteRevision(primary.page)).toBe(0);
});

test('A05: starts a Ciclo session through the UI and preserves references on fresh server hydration', async ({ browser }) => {
  const email = nextSimpleEmail('simple-a05');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  await harness.seed({
    uid: account.localId,
    generationId: GENERATION,
    state: createSeedState({ cycle: true }),
  });

  let session = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(session);
  await waitForCompleteServerProjection(session.page);
  await watchCommandStatuses(session.page);
  expect(await commandWriteRevision(session.page)).toBe(0);

  await session.page.evaluate(() => window.EstudoApp.navigate('ciclo'));
  await expect(session.page.locator('#topbar-title')).toHaveText('Ciclo de Estudos');
  const sequenceCard = session.page.locator('.seq-item-card--static').first();
  await expect(sequenceCard).toBeVisible();
  await sequenceCard.hover();
  await session.page.locator(
    '[data-action="iniciar-etapa-planejamento"][data-seq-id="seq_simple_a03_a05"]'
  ).click();

  await expect.poll(() => session.page.evaluate(() =>
    window.state.eventos.filter(event => event.seqId === 'seq_simple_a03_a05' &&
      event.status === 'agendado').length)).toBe(1);
  const eventId = await session.page.evaluate(() =>
    window.state.eventos.find(event => event.seqId === 'seq_simple_a03_a05' &&
      event.status === 'agendado')?.id);
  expect(eventId).toBeTruthy();

  await expect.poll(async () => harness.readSimpleDoc(session.page, {
    uid: account.localId, generationId: GENERATION, kind: 'eventos', id: eventId,
  })).toMatchObject({
    seqId: 'seq_simple_a03_a05',
    discId: 'disc_1',
    status: 'agendado',
    duracao: 45,
  });
  expect(await remoteEventDocs(session.page, { uid: account.localId })).toHaveLength(1);
  expect(await commandWriteRevision(session.page)).toBe(1);

  const remotePlan = await harness.readSimpleDoc(session.page, {
    uid: account.localId, generationId: GENERATION, kind: 'meta', id: 'planejamento',
  });
  expect(remotePlan.sequencia).toContainEqual(expect.objectContaining({
    id: 'seq_simple_a03_a05', discId: 'disc_1', minutosAlvo: 45,
  }));
  const remoteDiscipline = await harness.readSimpleDoc(session.page, {
    uid: account.localId, generationId: GENERATION, kind: 'disciplinas', id: 'disc_1',
  });
  expect(remoteDiscipline).toMatchObject({ id: 'disc_1', editalId: 'ed_1' });
  await assertNoCommandFailures(session.page);

  await session.context.close();
  session = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  openSessions.push(session);
  await waitForCompleteServerProjection(session.page);
  await watchCommandStatuses(session.page);
  await expect.poll(() => session.page.evaluate(id => {
    const event = window.state.eventos.find(item => item.id === id);
    const sequence = window.state.planejamento?.sequencia?.find(item => item.id === event?.seqId);
    return event && sequence && event.discId === sequence.discId
      ? { id: event.id, seqId: event.seqId, discId: event.discId, duracao: event.duracao }
      : null;
  }, eventId)).toEqual({
    id: eventId,
    seqId: 'seq_simple_a03_a05',
    discId: 'disc_1',
    duracao: 45,
  });
  expect(await remoteEventDocs(session.page, { uid: account.localId })).toMatchObject([
    { id: eventId, seqId: 'seq_simple_a03_a05', discId: 'disc_1', duracao: 45 },
  ]);
  expect(await commandWriteRevision(session.page)).toBe(0);
  await assertNoCommandFailures(session.page);
});
