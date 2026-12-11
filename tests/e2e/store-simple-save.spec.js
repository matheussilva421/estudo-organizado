import { expect, test } from '@playwright/test';

test('simple authority persists local state with consumed null tombstones', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('estudo_v1_sync_enabled', 'false');
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.EstudoApp?.db) &&
    typeof window.EstudoApp?.setState === 'function');

  const outcome = await page.evaluate(async () => {
    const store = await import('/js/store.js?v=8.37');
    store.setActiveV1Context('synthetic-user', 'synthetic-generation');

    const next = structuredClone(window.EstudoApp.state);
    next.eventos = [{
      id: 'ev_null_tombstone', titulo: 'Teste local', data: '2026-12-11',
      status: 'agendado', tempoAcumulado: 0,
    }];
    next.config = { ...(next.config || {}), entityTombstones: [null, null] };
    store.setState(next);

    store.setSimpleAuthorityActive(false);
    let legacyError = null;
    try {
      await store.saveStateToDB({
        skipCloudSync: true, skipFirestoreSync: true, skipDriveSync: true,
        touchLocalBackup: false, emitSaveStatus: false,
      });
    } catch (error) {
      legacyError = error?.message || String(error);
    }

    store.setSimpleAuthorityActive(true);
    await store.saveStateToDB({
      skipCloudSync: true, skipFirestoreSync: true, skipDriveSync: true,
      touchLocalBackup: false, emitSaveStatus: false,
    });
    return { legacyError, simpleSaved: true };
  });

  expect(outcome.legacyError).toMatch(/tombstone identity/i);
  expect(outcome.simpleSaved).toBe(true);
});
