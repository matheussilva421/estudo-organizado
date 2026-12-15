import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import { createSimpleAppHarness, nextSimpleEmail, signUpSimpleUser } from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-v1-simple-rf-editor';
const GENERATION = 'gen_simple_rf_editor_20261215';
const PASSWORD = 'simple-rf-editor-password';

function simpleEditorState() {
  const state = createE2EState();
  const today = new Date().toISOString().slice(0, 10);
  state.schemaVersion = 12;
  state.planejamento = {
    ativo: true, tipo: 'reta_final', planId: 'plan-simple-e2e',
    schemaVersionRetaFinal: 2, revision: 2, updatedAt: '2026-10-20T10:00:00.000Z',
    disciplinas: ['disc_1'], relevancia: {}, horarios: { dataFinal: '2099-12-31' },
    materiasPorDia: 3, sequencia: [], slotOverrides: [], ciclosCompletos: 0,
    dataInicioCicloAtual: '2026-01-01T00:00:00.000Z',
    retaFinal: {
      nome: 'Reta Final Simple E2E', dataFinal: '2099-12-31', minutosPadrao: 60,
      blocos: [
        { id: 'rf-simple-1', discId: 'disc_1', topicos: [{ assId: 'ass_1', aulaId: null }],
          minutos: 60, status: 'pendente', ordem: 0, dataOriginal: today,
          dataPlanejada: today, data: today, rolagens: 0 },
        { id: 'rf-simple-2', discId: 'disc_1', topicos: [{ assId: 'ass_1', aulaId: null }],
          minutos: 60, status: 'pendente', ordem: 1, dataOriginal: today,
          dataPlanejada: today, data: today, rolagens: 0 },
      ],
    },
  };
  return state;
}

test('Simple runtime persists Reta Final editor apply to Firestore and reloads converged', async ({ browser }) => {
  test.setTimeout(120_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  let session;
  try {
    const email = nextSimpleEmail('simple-rf-editor');
    const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
    await harness.seed({ uid: account.localId, generationId: GENERATION, state: simpleEditorState() });
    session = await harness.open(browser, {
      email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
    });
    const { page } = session;
    await page.locator('#sidebar [data-view="ciclo"]').click();
    await expect(page.locator('[data-action="rf-open-planner"]:visible')).toBeVisible();
    await page.locator('[data-action="rf-open-planner"]:visible').click();
    await page.locator('[data-rf-plan-duration]').fill('30');
    await page.locator('[data-action="rf-plan-duration"]').click();
    await page.locator('[data-action="rf-plan-preview"]').click();
    await expect(page.locator('[data-rf-detail-panel]')).toContainText('Oficial × simulado');
    await page.locator('[data-action="rf-apply-draft"]').click();
    await expect(page.locator('#toast-container')).toContainText('Aplicado localmente');

    await expect.poll(async () => {
      const docs = await Promise.all(['rf-simple-1', 'rf-simple-2'].map(id =>
        harness.readSimpleDoc(page, {
          uid: account.localId, generationId: GENERATION, kind: 'retaFinalBlocos', id,
        })));
      return docs.every(Boolean) ? docs.map(block => block.minutos) : null;
    }, { timeout: 20_000 }).toEqual([30, 30]);
    await expect.poll(() => page.evaluate(async () =>
      (await window.EstudoApp.simpleRuntime.repository.listRecoveryDrafts()).length)).toBe(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() =>
      window.EstudoApp?.simpleRuntime?.completeness?.complete === true &&
      window.EstudoApp.simpleRuntime.completeness.source === 'server', null, { timeout: 30_000 });
    await page.locator('#sidebar [data-view="ciclo"]').click();
    await expect.poll(() => page.evaluate(() =>
      window.state?.planejamento?.retaFinal?.blocos?.map(block => block.minutos) || null),
      { timeout: 20_000 }).toEqual([30, 30]);
    expect(await page.evaluate(() => document.querySelector('#sync-pill')?.innerText || null))
      .toBe('Tudo sincronizado');

    // Desfazer pelo Histórico também passa pela prévia e pela ponte Simple.
    await page.locator('[data-action="rf-open-history"]:visible').click();
    await expect(page.locator('[data-rf-detail-panel]')).toContainText('Desfazer e refazer');
    await page.locator('[data-action="rf-undo-operation"]:visible').first().click();
    await expect(page.locator('[data-rf-detail-panel]')).toContainText('Oficial × simulado');
    await page.locator('[data-action="rf-apply-draft"]:visible').click();
    await expect(page.locator('#toast-container')).toContainText('Aplicado localmente');
    await expect.poll(async () => {
      const docs = await Promise.all(['rf-simple-1', 'rf-simple-2'].map(id =>
        harness.readSimpleDoc(page, {
          uid: account.localId, generationId: GENERATION, kind: 'retaFinalBlocos', id,
        })));
      return docs.every(Boolean) ? docs.map(block => block.minutos) : null;
    }, { timeout: 20_000 }).toEqual([60, 60]);

    // Refazer reaplica o lote e volta a convergir no Firestore e após reload.
    await page.locator('[data-action="rf-open-history"]:visible').click();
    await page.locator('[data-action="rf-redo-operation"]:visible').first().click();
    await page.locator('[data-action="rf-apply-draft"]:visible').click();
    await expect.poll(async () => {
      const docs = await Promise.all(['rf-simple-1', 'rf-simple-2'].map(id =>
        harness.readSimpleDoc(page, {
          uid: account.localId, generationId: GENERATION, kind: 'retaFinalBlocos', id,
        })));
      return docs.every(Boolean) ? docs.map(block => block.minutos) : null;
    }, { timeout: 20_000 }).toEqual([30, 30]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() =>
      window.EstudoApp?.simpleRuntime?.completeness?.complete === true &&
      window.EstudoApp.simpleRuntime.completeness.source === 'server', null, { timeout: 30_000 });
    await page.locator('#sidebar [data-view="ciclo"]').click();
    await expect.poll(() => page.evaluate(() =>
      window.state?.planejamento?.retaFinal?.blocos?.map(block => block.minutos) || null),
      { timeout: 20_000 }).toEqual([30, 30]);
  } finally {
    await session?.context.close();
    await harness.cleanup();
  }
});
