import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PW_PORT || 18345);
const MOCK_PORT = Number(process.env.PW_MOCK_PORT || 18765);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const VIDEO = process.env.PW_VIDEO === 'off' ? 'off' : 'retain-on-failure';
const TRACE = process.env.PW_TRACE === 'off' ? 'off' : 'on-first-retry';
const WEB_SERVERS = process.env.PW_EXTERNAL_SERVERS === '1' ? undefined : [
  {
    command: `npx http-server src -p ${PORT} -c-1`,
    url: BASE_URL,
    reuseExistingServer: true,
  },
  {
    command: 'node scripts/local-mock-server.mjs',
    url: `http://127.0.0.1:${MOCK_PORT}`,
    reuseExistingServer: true,
    timeout: 10000,
  },
];

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: ['manual/**'],
  timeout: 30_000,
  expect: {
    timeout: 10_000
  },
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html']] : 'line',
  use: {
    // Ambientes com Chromium pré-instalado (ex.: Claude Code remoto) podem
    // apontar PW_EXECUTABLE_PATH para o binário em vez de baixar browsers.
    launchOptions: process.env.PW_EXECUTABLE_PATH
      ? { executablePath: process.env.PW_EXECUTABLE_PATH }
      : {},
    baseURL: BASE_URL,
    serviceWorkers: 'block',
    trace: TRACE,
    screenshot: 'only-on-failure',
    video: VIDEO
  },
  webServer: WEB_SERVERS,
  projects: [
    {
      name: 'chromium',
      testIgnore: ['manual/**', 'mock-environment.spec.js'],
      use: { browserName: 'chromium' }
    },
    {
      name: 'mock',
      testIgnore: ['manual/**', 'mock-environment.spec.js', 'reta-final-visual.spec.js'],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://127.0.0.1:${MOCK_PORT}`,
        serviceWorkers: 'block',
      },
    },
  ]
});
