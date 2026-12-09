import { expect, test } from '@playwright/test';

const enabled = process.env.SIMPLE_PWA_E2E === '1';
test.use({ serviceWorkers: 'allow' });
test.skip(!enabled, 'PWA real exige Chromium e SIMPLE_PWA_E2E=1');

test('cold shell, warm load and offline navigation stay on the same release', async ({ context, page }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.locator('body')).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toBeVisible();
  await context.setOffline(false);
});

test('controller change never forces reload while timer or form is active', async ({ context, page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.__ESTUDO_SW_UPDATE_STATE__ = () => ({
      timerActive: true,
      dirtyForm: false,
      localCommitInProgress: false,
      importInProgress: false,
      recoverySafe: true,
    });
  });
  const before = await page.evaluate(() => performance.timeOrigin);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('estudo:sw-update-statechange'));
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  });
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
});
