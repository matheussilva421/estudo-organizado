import { expect, test } from '@playwright/test';

test.skip('NOT_RUN: A03 and A05–A09 need an isolated UI/repository harness', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('#main-content')).toBeVisible();
  await page.getByRole('button', { name: /calendário/i }).click();
  await expect(page.locator('#main-content')).toContainText(/calendário|agenda/i);
  await page.getByRole('button', { name: /editais/i }).click();
  await expect(page.locator('#main-content')).toContainText(/edital/i);
  await page.getByRole('button', { name: /hábitos/i }).click();
  await expect(page.locator('#main-content')).toContainText(/hábito|questões|revisão/i);
});
