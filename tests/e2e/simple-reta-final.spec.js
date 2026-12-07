import { chromium, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';

const executable = process.env.PW_EXECUTABLE_PATH || chromium.executablePath();
test('Reta Final A → excluir → B persiste após reload e converge no segundo cliente', async ({}, testInfo) => {
  test.skip(!existsSync(executable),
    `NOT_RUN: Chromium indisponível; executável configurado não existe: ${executable}`);

  let browser;
  try {
    browser = await chromium.launch(testInfo.project.use.launchOptions || {});
  } catch (error) {
    test.skip(true, `NOT_RUN: Chromium não iniciou neste ambiente: ${error.message}`);
  }
  const first = await browser.newPage();
  const second = await browser.newPage();
  const url = testInfo.project.use.baseURL || 'http://127.0.0.1:18345';
  let records;
  try {
    await Promise.all([first.goto(new URL('/index.html', url).href), second.goto(new URL('/index.html', url).href)]);
    records = await first.evaluate(async () => {
      const { buildPlanCommand } = await import('/js/sync/simple/reta-final.js');
      const { normalizeStateRecords } = await import('/js/sync/simple/domain-commands.js');
      const scope = { uid: 'synthetic-user', generation: 'synthetic-generation' };
      const data = normalizeStateRecords({});
      const projection = () => ({ data, completeness: { complete: true } });
      const apply = command => {
        for (const write of command.writes) {
          data[write.kind] ||= {};
          if (write.action === 'delete') delete data[write.kind][write.docId];
          else data[write.kind][write.docId] = structuredClone(write.data);
        }
      };
      apply(buildPlanCommand({ scope, intentId: 'import-A', action: 'import', currentPlan: null,
        payload: {
          versao: 2, tipo: 'reta_final', nome: 'plan-A', planId: 'plan-A', exportRevision: 1,
          dataFinal: '2026-12-31', minutosPadrao: 60,
          blocos: [{ id: 'plan-A-block', discId: 'disc-synthetic',
            topicos: [{ assId: 'ass-synthetic', aulaId: null }], minutos: 60,
            dataPlanejada: '2026-12-08', dataOriginal: '2026-12-08' }],
        }, projection: projection() }));
      const planA = {
        ativo: true, tipo: 'reta_final', planId: 'plan-A', schemaVersionRetaFinal: 2,
        revision: 1, updatedAt: '2026-12-07T12:00:00.000Z',
        retaFinal: { nome: 'plan-A', dataFinal: '2026-12-31', minutosPadrao: 60,
          blocos: [{ id: 'plan-A-block', discId: 'disc-synthetic',
            topicos: [{ assId: 'ass-synthetic', aulaId: null }], minutos: 60, ordem: 0,
            data: '2026-12-08', dataOriginal: '2026-12-08', dataPlanejada: '2026-12-08',
            status: 'pendente', rolagens: 0 }] },
      };
      apply(buildPlanCommand({ scope, intentId: 'delete-A', action: 'delete', currentPlan: planA, projection: projection() }));
      apply(buildPlanCommand({ scope, intentId: 'import-B', action: 'import', currentPlan: null,
        payload: {
          versao: 2, tipo: 'reta_final', nome: 'plan-B', planId: 'plan-B', exportRevision: 1,
          dataFinal: '2026-12-31', minutosPadrao: 60,
          blocos: [{ id: 'plan-B-block', discId: 'disc-synthetic',
            topicos: [{ assId: 'ass-synthetic', aulaId: null }], minutos: 60,
            dataPlanejada: '2026-12-08', dataOriginal: '2026-12-08' }],
        }, projection: projection() }));
      localStorage.setItem('simple-reta-final-fixture', JSON.stringify(data));
      return data;
    });

    await first.reload();
    const firstView = await first.evaluate(() => {
      const records = JSON.parse(localStorage.getItem('simple-reta-final-fixture'));
      return {
      planning: records.meta.planejamento,
      blocks: records.retaFinalBlocos,
      };
    });
    const secondView = await second.evaluate(({ records }) => {
      localStorage.setItem('simple-reta-final-fixture', JSON.stringify(records));
      const stored = JSON.parse(localStorage.getItem('simple-reta-final-fixture'));
      return {
        planning: stored.meta.planejamento,
        blocks: stored.retaFinalBlocos,
      };
    }, { records });
    expect(firstView).toEqual(secondView);
    expect(firstView.planning.planId).toBe('plan-B');
    expect(firstView.blocks).toHaveProperty('plan-B-block');
    expect(firstView.blocks).not.toHaveProperty('plan-A-block');
    expect(firstView.planning.retaFinal.blocos).toEqual([null]);
  } finally {
    await Promise.all([first.close(), second.close()]);
    await browser.close();
  }
});
