import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';

const UID = 'uid_authority_boot';
const GENERATION = 'gen_authority_boot';
const TITLE = 'AUTORIDADE SERVER CONTROLADA';

async function installAuthorityHarness(page, control) {
  const state = createE2EState();
  state.schemaVersion = 12;
  state.eventos.push({
    id: 'ev_authority', titulo: TITLE, data: '2026-04-22', status: 'agendado',
    tempoAcumulado: 0, discId: 'disc_1', assId: 'ass_1',
  });
  await page.addInitScript(({ uid, generationId, state, authority }) => {
    window.Chart = class { destroy() {} };
    localStorage.clear();
    sessionStorage.clear();
    const generation = (async () => {
      const codec = await import('/js/sync/v1-next/backup-codec.js');
      const converted = codec.convertBackupV12(state);
      return {
        records: Object.values(converted.records).flat(),
        manifest: {
          schemaVersion: 1,
          generationId,
          migrationId: 'migration_authority_boot',
          state: 'active',
          revision: 0,
          sourceSha256: 'c'.repeat(64),
          businessDigest: converted.manifestDraft.businessDigest,
          counts: converted.manifestDraft.counts,
          updatedAt: { seconds: 1800000000, nanoseconds: 0 },
        },
      };
    })();
    window.__AUTHORITY_SUBSCRIBES__ = 0;
    window.__ESTUDO_V1_SYNC_TEST__ = {
      enabled: true,
      uid,
      readCutoverControl: async () => authority,
      remoteApi: {
        async getCurrentGeneration() {
          return {
            uid,
            generationId,
            control: { schemaVersion: 1, generationId },
            manifest: (await generation).manifest,
          };
        },
        async fetchGenerationRecords() {
          const value = await generation;
          return { generationId, manifest: value.manifest, records: value.records };
        },
        subscribeGeneration() {
          window.__AUTHORITY_SUBSCRIBES__ += 1;
          return () => {};
        },
        async applyRemoteOperation() { return { acknowledged: true }; },
      },
    };
  }, {
    uid: UID,
    generationId: GENERATION,
    state,
    authority: control,
  });
}

async function waitForApp(page) {
  await page.waitForFunction(() => {
    const title = document.querySelector('#topbar-title')?.textContent;
    return Boolean(title && title !== 'Preparando dados' &&
      !document.body.classList.contains('v1-sync-gated') && window.state);
  }, null, { timeout: 20_000, polling: 250 });
}

test.describe('server authority controls the real app boot', () => {
  test('starts the legacy worker only after a confirmed absent control', async ({ page }) => {
    await installAuthorityHarness(page, null);
    await page.goto('/');
    await waitForApp(page);
    await expect.poll(() => page.evaluate(() => window.__AUTHORITY_SUBSCRIBES__)).toBe(1);
  });

  test('does not start the legacy worker in maintenance', async ({ page }) => {
    await installAuthorityHarness(page, {
      schemaVersion: 1, generationId: GENERATION, state: 'maintenance',
    });
    await page.goto('/');
    await waitForApp(page);
    await expect.poll(() => page.evaluate(() => window.__AUTHORITY_SUBSCRIBES__)).toBe(0);
    await expect(page.locator('[data-v1-sync-gate]')).toHaveCount(0);
  });

  test('does not start the legacy worker when the server selects simple', async ({ page }) => {
    await installAuthorityHarness(page, {
      schemaVersion: 1, generationId: GENERATION, state: 'simple',
    });
    await page.goto('/');
    await waitForApp(page);
    await expect.poll(() => page.evaluate(() => window.__AUTHORITY_SUBSCRIBES__)).toBe(0);
    await expect(page.locator('[data-v1-sync-gate]')).toHaveCount(0);
  });
});
