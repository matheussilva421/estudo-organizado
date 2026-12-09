import { expect, test } from '@playwright/test';

test.describe('simple sync status UI', () => {
  test('in-progress, offline and rejected writes preserve active edits and navigation', async ({ page }) => {
    await page.goto('/index.html');
    const result = await page.evaluate(async () => {
      const { deriveSimpleStatus } = await import('/js/sync/simple/status.js');
      const { renderSyncIndicator } = await import('/js/sync/sync-status-ui.js');
      const main = document.getElementById('main-content');
      const edit = document.createElement('input');
      edit.value = 'rascunho ativo';
      edit.setAttribute('aria-label', 'Edição ativa');
      main.append(edit);
      edit.focus();
      const originalMain = main.innerHTML;
      const snapshots = [];
      const models = [
        deriveSimpleStatus({ activeWork: true }),
        deriveSimpleStatus({ localDurable: true, pendingWrites: true }),
        deriveSimpleStatus({ blockingError: { type: 'rejected-write' } }),
      ];

      for (const model of models) {
        renderSyncIndicator(model);
        snapshots.push({
          label: document.getElementById('sync-pill-label')?.textContent,
          contentPreserved: main.innerHTML === originalMain,
          focusPreserved: document.activeElement === edit,
          valuePreserved: edit.value === 'rascunho ativo',
        });
      }
      return snapshots;
    });

    expect(result.map(item => item.label)).toEqual([
      'Sincronizando',
      'Salvo neste dispositivo',
      'Atenção necessária',
    ]);
    expect(result.every(item => item.contentPreserved && item.focusPreserved && item.valuePreserved)).toBe(true);

    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
        detail: { status: 'error', reason: 'synthetic-ui-event' },
      }));
    });
    await expect(page.locator('#sync-pill-label')).toContainText('Erro no sync');
    await page.locator('[data-view="config"]').click();
    await expect(page.locator('#topbar-title')).not.toHaveText('Página Inicial');
    await expect(page.locator('#sync-pill-label')).toContainText('Erro no sync');
  });
});
