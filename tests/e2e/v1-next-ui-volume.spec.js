import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

test('keeps home and navigation bounded with 100 to 5,000 synthetic events', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.locator('#topbar-title')).toHaveText('Página Inicial');

  const results = await page.evaluate(async () => {
    const logic = await import('/js/logic.js?v=8.37');
    const homeView = await import('/js/views/home-view.js?v=8.37');
    const main = document.getElementById('main-content');
    const discId = window.state.editais?.[0]?.disciplinas?.[0]?.id || null;
    const measurements = [];

    for (const count of [100, 500, 1_000, 5_000]) {
      window.state.eventos = Array.from({ length: count }, (_, index) => ({
        id: `ev_volume_${index}`,
        titulo: `Evento sintético ${index}`,
        data: '2026-12-01',
        status: 'agendado',
        tempoAcumulado: 0,
        discId,
        assId: null,
      }));
      logic.invalidateDiscCache();
      logic.invalidateDashCaches();

      const renderStart = performance.now();
      homeView.renderHome(main);
      const renderMs = performance.now() - renderStart;
      const contentChars = main.innerHTML.length;
      const memoryAfterRender = performance.memory?.usedJSHeapSize ?? null;

      const navigationStart = performance.now();
      window.EstudoApp.navigate('med');
      const navigationMs = performance.now() - navigationStart;

      measurements.push({ count, renderMs, navigationMs, memoryAfterRender, contentChars });
      window.EstudoApp.navigate('home');
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    return measurements;
  });

  mkdirSync('output/v1-sync-ui-evidence', { recursive: true });
  writeFileSync('output/v1-sync-ui-evidence/browser-volume-metrics.json',
    `${JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)}\n`,
    'utf8');

  expect(results.map(result => result.count)).toEqual([100, 500, 1_000, 5_000]);
  for (const result of results) {
    expect(Number.isFinite(result.renderMs)).toBe(true);
    expect(Number.isFinite(result.navigationMs)).toBe(true);
    expect(result.renderMs).toBeLessThan(10_000);
    expect(result.navigationMs).toBeLessThan(10_000);
  }
});
