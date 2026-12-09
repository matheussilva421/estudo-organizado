import { expect, test } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createSimpleAppHarness,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-a06a07';
const GENERATION_ID = 'gen_simple_a06_a07_20261209';
const PASSWORD = 'simple-a06-a07-emulator-password';
const EDITAL_ID = 'edital_a06_a07_base';
const DISCIPLINA_ID = 'disciplina_a06_a07_base';
const ASSUNTO_ID = 'assunto_a06_a07_base';
const AULA_ID = 'aula_a06_a07_base';

let harness;
const contexts = [];
let projectSequence = 0;

function localDateOffset(days = 0) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString().slice(0, 10);
}

function seededState({ completedReview = false, weakPointEvent = false } = {}) {
  const state = createE2EState();
  state.schemaVersion = 12;
  state.editais = [{
    id: EDITAL_ID,
    nome: 'Edital sintético A06 A07',
    cor: '#0f766e',
    arquivado: false,
    arquivadoEm: null,
    disciplinas: [{
      id: DISCIPLINA_ID,
      nome: 'Direito Constitucional A06 A07',
      icone: '📚',
      cor: '#0f766e',
      arquivada: false,
      assuntos: [{
        id: ASSUNTO_ID,
        nome: 'Controle de Constitucionalidade A06 A07',
        concluido: completedReview,
        dataConclusao: completedReview ? localDateOffset(-1) : null,
        revisoesFetas: [],
        adiamentos: 0,
        linkedAulaIds: [AULA_ID],
      }],
      aulas: [{
        id: AULA_ID,
        nome: 'Aula A07 — Controle de Constitucionalidade',
        descricao: '',
        estudada: false,
        dataEstudo: null,
        progress: 0,
        linkedAssuntoIds: [ASSUNTO_ID],
      }],
    }],
  }];
  state.eventos = weakPointEvent ? [{
    id: 'evento_a07_pontos_fracos',
    titulo: 'Sessão sintética para pontos fracos A07',
    data: localDateOffset(0),
    dataEstudo: localDateOffset(0),
    status: 'estudei',
    tipo: 'conteudo',
    discId: DISCIPLINA_ID,
    assId: ASSUNTO_ID,
    aulaId: AULA_ID,
    sessao: { questoes: { acertos: 2, erros: 8 } },
  }] : [];
  state.config.frequenciaRevisao = [1, 7, 30, 90];
  state.bancaRelevance = { hotTopics: [], userMappings: {}, lessonMappings: {} };
  return state;
}

async function openSeededApp(browser, state) {
  const email = nextSimpleEmail('simple-domain-a06-a07');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  await harness.seed({ uid: account.localId, generationId: GENERATION_ID, state });
  const session = await harness.open(browser, {
    email,
    password: PASSWORD,
    uid: account.localId,
    generationId: GENERATION_ID,
  });
  contexts.push(session.context);
  session.email = email;
  session.password = PASSWORD;
  return session;
}

async function navigate(page, view) {
  await page.locator(`#sidebar .nav-item[data-action="navigate"][data-view="${view}"]`).click();
  await expect(page.locator('#main-content')).toBeVisible();
}

async function readDocEventually(session, args, predicate) {
  let latest = null;
  await expect.poll(async () => {
    latest = await harness.readSimpleDoc(session.page, {
      uid: session.uid,
      generationId: GENERATION_ID,
      ...args,
    });
    return predicate(latest);
  }, { timeout: 8_000, intervals: [250, 500, 1_000] }).toBe(true);
  return latest;
}

async function reloadSimpleApp(session) {
  await session.page.reload();
  const reauthenticatedUid = await session.page.evaluate(async ({ email, password }) => {
    const client = await import('/js/firebase/firebase-client.js?v=8.37');
    const credential = await client.signInWithTestEmail(email, password);
    return credential.user.uid;
  }, { email: session.email, password: session.password });
  expect(reauthenticatedUid).toBe(session.uid);
  await expect.poll(() => session.page.evaluate(() => {
    const runtime = window.EstudoApp?.simpleRuntime;
    return {
      mode: runtime?.session?.mode || null,
      uid: runtime?.session?.scope?.uid || null,
      generation: runtime?.session?.scope?.generation || null,
      complete: runtime?.completeness?.complete === true,
      source: runtime?.completeness?.source || null,
    };
  }), { timeout: 20_000 }).toMatchObject({
    mode: 'simple',
    uid: session.uid,
    generation: GENERATION_ID,
    complete: true,
    source: 'server',
  });
}

test.describe('A06 + A07 no runtime simple pela interface real', () => {
  test.beforeEach(async () => {
    projectSequence += 1;
    harness = await createSimpleAppHarness({ projectId: `${PROJECT_ID}-${projectSequence}` });
  });

  test.afterEach(async () => {
    await Promise.all(contexts.splice(0).map(context => context.close()));
    await harness?.cleanup();
    harness = null;
  });

  test('A06 edita edital, cria disciplina e assunto, altera progresso e recarrega', async ({ browser }) => {
    test.setTimeout(120_000);
    const session = await openSeededApp(browser, seededState());
    const { page } = session;

    await navigate(page, 'editais');
    await page.locator(`[data-action="open-edital-modal"][data-edital-id="${EDITAL_ID}"]`).click();
    await page.locator('#edital-nome').fill('Edital A06 com nome atualizado');
    await page.locator('[data-action="save-edital"]').click();
    await expect.poll(() => page.evaluate(() =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')?.nome))
      .toBe('Edital A06 com nome atualizado');
    await readDocEventually(session, {
      kind: 'editais', id: EDITAL_ID,
    }, doc => doc?.nome === 'Edital A06 com nome atualizado');

    await page.locator(`[data-action="open-disc-modal"][data-edital-id="${EDITAL_ID}"]`).click();
    await page.locator('#disc-nome').fill('Direito Administrativo A06');
    await page.locator('[data-action="save-disc"]').click();
    await expect.poll(() => page.evaluate(() =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.nome === 'Direito Administrativo A06')?.id))
      .not.toBeFalsy();
    const disciplineId = await page.evaluate(() =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.nome === 'Direito Administrativo A06')?.id);

    const disciplineCard = page.locator(`.disc-card[data-disc-id="${disciplineId}"]`);
    await disciplineCard.hover();
    await page.locator(`[data-action="open-disc-manager"][data-disc-id="${disciplineId}"]`).click();
    await page.locator('#dm-nome').fill('Direito Administrativo A06 editada');
    await page.locator('[data-action="save-disc-manager"]').click();
    await readDocEventually(session, {
      kind: 'disciplinas', id: disciplineId,
    }, doc => doc?.nome === 'Direito Administrativo A06 editada');

    await page.locator(`.disc-card[data-disc-id="${disciplineId}"]`).hover();
    await page.locator(`[data-action="open-disc-manager"][data-disc-id="${disciplineId}"]`).click();
    await page.locator('#new-assunto-nome').fill('Controle de constitucionalidade A06');
    await page.locator(`[data-action="add-assunto"][data-disc-id="${disciplineId}"]`).click();
    await expect.poll(() => page.evaluate(id =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === id)?.assuntos
        .some(subject => subject.nome === 'Controle de constitucionalidade A06'), disciplineId))
      .toBe(true);
    const subjectId = await page.evaluate(id =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === id)?.assuntos
        .find(subject => subject.nome === 'Controle de constitucionalidade A06')?.id, disciplineId);
    const subjectPersisted = await readDocEventually(session, {
      kind: 'disciplinas', id: disciplineId,
    }, doc => doc?.assuntos?.some(subject => subject.id === subjectId))
      .then(() => true, () => false);
    expect.soft(subjectPersisted,
      'adicionar assunto pela interface deve persistir a disciplina no namespace simple')
      .toBe(true);

    await reloadSimpleApp(session);
    await expect.soft.poll(() => page.evaluate(({ discipline, subject }) =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === discipline)?.assuntos
        .some(item => item.id === subject), { discipline: disciplineId, subject: subjectId }))
      .toBe(true);
    await navigate(page, 'editais');
    await page.locator(`[data-action="navigate-with-ctx"][data-view="vertical"]`).first().click();
    await page.locator(`[data-action="toggle-vert-disc"][data-disc-id="${disciplineId}"]`).click();
    await page.locator(`[data-action="toggle-assunto"][data-assunto-id="${subjectId}"]`).check();
    await expect.soft.poll(() => page.evaluate(({ discipline, subject }) =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === discipline)?.assuntos
        .find(item => item.id === subject)?.concluido, { discipline: disciplineId, subject: subjectId }))
      .toBe(true);

    const progressPersisted = await readDocEventually(session, {
      kind: 'disciplinas', id: disciplineId,
    }, doc => doc?.assuntos?.some(subject => subject.id === subjectId && subject.concluido === true))
      .then(() => true, () => false);
    expect.soft(progressPersisted,
      'marcar progresso pela ação toggle-assunto deve atualizar o documento simple da disciplina')
      .toBe(true);
    await reloadSimpleApp(session);
    await expect.poll(() => page.evaluate(({ discipline, subject }) =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === discipline)?.assuntos
        .find(item => item.id === subject)?.concluido, { discipline: disciplineId, subject: subjectId }))
      .toBe(true);
  });

  test('A06 importa edital sintético pela interface e valida os registros simple', async ({ browser }) => {
    test.setTimeout(120_000);
    const session = await openSeededApp(browser, seededState());
    const { page } = session;
    const importedName = 'Edital importado A06 sintético';
    const payload = {
      tipo: 'edital',
      versao: 1,
      nome: importedName,
      sourceRef: 'synthetic:a06-a07',
      sourceRevision: 'A06-A07-1',
      disciplinas: [{
        nome: 'Direito Administrativo Importado A06',
        topicos: [{ nome: 'Atos administrativos importados A06' }],
        aulas: [],
      }],
    };

    await navigate(page, 'editais');
    await page.locator('[data-action="open-edital-import"]').first().click();
    const fileInput = page.locator('input[type="file"][accept=".json"]').last();
    await fileInput.setInputFiles({
      name: 'edital-a06-sintetico.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
    await expect(page.locator('#modal-prompt')).toBeVisible();
    await page.locator('[data-import-mode="create"]').check();
    await expect(page.locator('#modal-prompt-save')).toBeEnabled();
    await page.locator('#modal-prompt-save').click();
    await expect(page.locator('#modal-prompt')).toBeHidden();
    await expect.poll(() => page.evaluate(name =>
      window.state.editais.find(item => item.nome === name)?.id, importedName)).not.toBeFalsy();
    const importedId = await page.evaluate(name =>
      window.state.editais.find(item => item.nome === name)?.id, importedName);
    const importedDisciplineId = await page.evaluate(name =>
      window.state.editais.find(item => item.nome === name)?.disciplinas[0]?.id, importedName);
    const importedSubjectId = await page.evaluate(name =>
      window.state.editais.find(item => item.nome === name)?.disciplinas[0]?.assuntos[0]?.id, importedName);

    const importPersisted = await readDocEventually(session, {
      kind: 'editais', id: importedId,
    }, doc => doc?.nome === importedName).then(() => true, () => false);
    expect.soft(importPersisted,
      'confirmar importação pela interface deve criar o edital na geração v1SimpleNamespaces')
      .toBe(true);
    const disciplinePersisted = await readDocEventually(session, {
      kind: 'disciplinas', id: importedDisciplineId,
    }, doc => doc?.assuntos?.some(subject => subject.id === importedSubjectId))
      .then(() => true, () => false);
    expect.soft(disciplinePersisted,
      'a importação deve gravar disciplina e assunto vinculados no namespace simple')
      .toBe(true);

    await reloadSimpleApp(session);
    await expect.soft.poll(() => page.evaluate(name => ({
      restored: window.state.editais.some(item => item.nome === name &&
        item.disciplinas?.some(discipline => discipline.assuntos?.some(subject =>
          subject.nome === 'Atos administrativos importados A06'))),
      stateNames: window.state.editais.map(item => item.nome),
      projectionEditais: Object.keys(window.EstudoApp.simpleRuntime.projection.data.editais),
    }), importedName), { timeout: 20_000 })
      .toMatchObject({ restored: true });
  });

  test('A06 arquiva o edital atual ao criar o sucessor pela interface', async ({ browser }) => {
    test.setTimeout(120_000);
    const session = await openSeededApp(browser, seededState());
    const { page } = session;

    await navigate(page, 'editais');
    await page.locator(`[data-action="archive-edital"][data-edital-id="${EDITAL_ID}"]`).click();
    await expect(page.locator('#modal-prompt')).toBeVisible();
    await expect(page.locator('#modal-prompt-save')).toHaveText('Criar novo edital');
    await page.locator('#modal-prompt-save').click();
    await page.locator('#edital-nome').fill('Edital sucessor A06');
    await page.locator('[data-action="save-edital"]').click();

    await expect.poll(() => page.evaluate(id =>
      window.state.editais.find(item => item.id === id)?.arquivado, EDITAL_ID)).toBe(true);
    const successorId = await page.evaluate(() =>
      window.state.editais.find(item => item.nome === 'Edital sucessor A06')?.id);
    expect(successorId).toBeTruthy();
    await readDocEventually(session, {
      kind: 'editais', id: EDITAL_ID,
    }, doc => doc?.arquivado === true);
    await readDocEventually(session, {
      kind: 'editais', id: successorId,
    }, doc => doc?.nome === 'Edital sucessor A06' && doc?.arquivado === false);

    await reloadSimpleApp(session);
    await expect.poll(() => page.evaluate(id =>
      window.state.editais.find(item => item.id === id)?.arquivado, EDITAL_ID)).toBe(true);
  });

  test('A07 registra e altera revisões, grava o estado e preserva a revisão após reload', async ({ browser }) => {
    test.setTimeout(120_000);
    const session = await openSeededApp(browser, seededState({ completedReview: true }));
    const { page } = session;

    await navigate(page, 'revisoes');
    await expect(page.locator('#rev-tab-pendentes')).toContainText('Controle de Constitucionalidade A06 A07');
    await page.locator('#rev-frequency-input').fill('1, 3, 14');
    await page.locator('[data-action="update-revision-frequency"]').click();
    await expect.poll(() => page.evaluate(() => window.state.config.frequenciaRevisao))
      .toEqual([1, 3, 14]);
    await page.locator(`[data-action="mark-revision"][data-assunto-id="${ASSUNTO_ID}"]`).click();
    await expect.soft.poll(() => page.evaluate(id =>
      window.state.editais[0].disciplinas[0].assuntos.find(item => item.id === id)
        ?.revisoesFetas.includes(new Date().toISOString().slice(0, 10)), ASSUNTO_ID))
      .toBe(true);

    const reviewPersisted = await readDocEventually(session, {
      kind: 'disciplinas', id: DISCIPLINA_ID,
    }, doc => doc?.assuntos?.some(subject => subject.id === ASSUNTO_ID &&
      subject.revisoesFetas?.length > 0)).then(() => true, () => false);
    expect.soft(reviewPersisted,
      'registrar revisão pela interface deve persistir revisoesFetas no documento simple')
      .toBe(true);
    const frequencyPersisted = await readDocEventually(session, {
      kind: 'meta', id: 'config',
    }, doc => doc?.frequenciaRevisao?.join(',') === '1,3,14').then(() => true, () => false);
    expect.soft(frequencyPersisted,
      'alterar a frequência de revisão deve persistir a configuração no namespace simple')
      .toBe(true);

    await reloadSimpleApp(session);
    await expect.poll(() => page.evaluate(id =>
      window.state.editais[0].disciplinas[0].assuntos.find(item => item.id === id)
        ?.revisoesFetas.length, ASSUNTO_ID)).toBeGreaterThan(0);
  });

  test('A07 registra hábito, mostra pontos fracos e aplica análise de banca persistida', async ({ browser }) => {
    test.setTimeout(120_000);
    const session = await openSeededApp(browser,
      seededState({ completedReview: true, weakPointEvent: true }));
    const { page } = session;

    await navigate(page, 'habitos');
    await page.locator('[data-action="open-habit-modal"][data-habit-key="questoes"]').click();
    await page.locator('#habit-qtd').fill('12');
    await page.locator('#habit-acertos').fill('9');
    await page.locator('#habit-disc').selectOption(DISCIPLINA_ID);
    await page.locator('#modal-habit [data-action="save-habit"]').click();
    await expect.poll(() => page.evaluate(() =>
      window.state.habitos.questoes.some(item => item.quantidade === 12 && item.acertos === 9)))
      .toBe(true);
    const habitId = await page.evaluate(() =>
      window.state.habitos.questoes.find(item => item.quantidade === 12 && item.acertos === 9)?.id);
    await readDocEventually(session, {
      kind: 'habitos', id: `questoes:${habitId}`,
    }, doc => doc?.quantidade === 12 && doc?.acertos === 9 &&
      doc?.gabaritoPorDisc?.[0]?.discId === DISCIPLINA_ID);

    await navigate(page, 'pontos-fracos');
    await expect(page.locator('#main-content')).toContainText('Aula A07 — Controle de Constitucionalidade');
    await page.locator('[data-action="pf-toggle-card"]').first().click();
    await expect(page.locator('#main-content')).toContainText('2 acertos · 8 erros · 10 questões');

    await navigate(page, 'banca-analyzer');
    await page.locator('#banca-disc-select').selectOption(DISCIPLINA_ID);
    await page.locator('#banca-input-text').fill('1. Controle de Constitucionalidade A06 A07 (90%)');
    await page.locator('[data-action="parse-banca-text"]').click();
    await expect(page.locator('#banca-apply-btn')).toBeVisible();
    await page.locator('#banca-apply-btn').click();
    await expect.poll(() => page.evaluate(({ editalId, disciplinaId, assuntoId }) =>
      window.state.editais.find(item => item.id === editalId)?.disciplinas
        .find(item => item.id === disciplinaId)?.assuntos.find(item => item.id === assuntoId)
        ?.relevance?.priority, {
        editalId: EDITAL_ID,
        disciplinaId: DISCIPLINA_ID,
        assuntoId: ASSUNTO_ID,
      })).toBe('P1');

    const bancaRecordPersisted = await readDocEventually(session, {
      kind: 'meta', id: 'bancaRelevance',
    }, doc => doc?.hotTopics?.some(topic => topic.disciplinaId === DISCIPLINA_ID &&
      topic.nome === 'Controle de Constitucionalidade A06 A07')).then(() => true, () => false);
    expect.soft(bancaRecordPersisted,
      'a análise aplicada pela interface deve persistir os tópicos associados à disciplina')
      .toBe(true);
    const rankedDisciplinePersisted = await readDocEventually(session, {
      kind: 'disciplinas', id: DISCIPLINA_ID,
    }, doc => doc?.assuntos?.some(subject => subject.id === ASSUNTO_ID &&
      subject.relevance?.priority === 'P1')).then(() => true, () => false);
    expect.soft(rankedDisciplinePersisted,
      'a prioridade da banca aplicada deve ser persistida junto ao assunto correspondente')
      .toBe(true);

    await reloadSimpleApp(session);
    await expect.soft.poll(() => page.evaluate(({ disciplinaId, assuntoId }) =>
      window.state.editais.find(item => item.id === 'edital_a06_a07_base')
        ?.disciplinas.find(item => item.id === disciplinaId)?.assuntos
        .find(item => item.id === assuntoId)?.relevance?.priority, {
        disciplinaId: DISCIPLINA_ID,
        assuntoId: ASSUNTO_ID,
      })).toBe('P1');
  });
});
