import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.SIMPLE_PWA_PORT || 18445);
const BASE_URL = `http://127.0.0.1:${PORT}`;

// Dedicated origin/profile for tests that genuinely need a service worker.
// The default Playwright config keeps serviceWorkers blocked.
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['simple-pwa.spec.js'],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'line',
  use: {
    baseURL: BASE_URL,
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
    launchOptions: process.env.PW_EXECUTABLE_PATH
      ? { executablePath: process.env.PW_EXECUTABLE_PATH }
      : {},
  },
  webServer: {
    command: `npx http-server src -p ${PORT} -c-1`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 20_000,
  },
  projects: [{ name: 'simple-pwa', use: { browserName: 'chromium' } }],
});
