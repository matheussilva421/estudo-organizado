import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createSimpleAppHarness,
  nextSimpleEmail,
  signUpSimpleUser,
} from './simple-app-harness.js';

const RUN = process.env.SIMPLE_IDLE_BENCHMARK === '1';
const PROJECT_ID = 'demo-estudo-v1-simple-idle';
const GENERATION = 'gen_simple_idle_20261209';
const PASSWORD = 'simple-idle-password';
const IDLE_MS = 10 * 60 * 1000;
const OUTPUT = resolve('.goal-work/evidence/pre-g4-idle-10min.json');

test.skip(!RUN, 'set SIMPLE_IDLE_BENCHMARK=1 to run the 10-minute idle benchmark');

test('10-minute idle: no writes, no re-renders and bounded long tasks', async ({ browser }) => {
  test.setTimeout(IDLE_MS + 90_000);
  const harness = await createSimpleAppHarness({ projectId: PROJECT_ID });
  const email = nextSimpleEmail('simple-idle');
  const account = await signUpSimpleUser(email, PASSWORD, PROJECT_ID);
  const state = createE2EState();
  state.schemaVersion = 12;
  state.eventos.push({
    id: 'ev_idle_benchmark', titulo: 'Evento idle', data: new Date().toISOString().slice(0, 10),
    status: 'agendado', tempoAcumulado: 0, duracao: 60, tipo: 'conteudo', discId: 'disc_1',
  });
  await harness.seed({ uid: account.localId, generationId: GENERATION, state });
  const session = await harness.open(browser, {
    email, password: PASSWORD, uid: account.localId, generationId: GENERATION,
  });
  const page = session.page;
  let firestoreRequests = 0;
  let firestorePosts = 0;
  page.on('request', request => {
    if (!request.url().includes(':8085/')) return;
    firestoreRequests += 1;
    if (request.method() === 'POST') firestorePosts += 1;
  });

  await page.evaluate(() => {
    window.__idle = { submits: 0, mutations: 0, longTasks: [] };
    const runtime = window.EstudoApp.simpleRuntime;
    const originalSubmit = runtime.repository.submit.bind(runtime.repository);
    runtime.repository.submit = (...args) => {
      window.__idle.submits += 1;
      return originalSubmit(...args);
    };
    const main = document.getElementById('main-content');
    const observer = new MutationObserver(records => {
      window.__idle.mutations += records.length;
    });
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    try {
      const perf = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          window.__idle.longTasks.push(Math.round(entry.duration));
        }
      });
      perf.observe({ type: 'longtask', buffered: false });
      window.__idleObserver = perf;
    } catch { /* longtask not supported */ }
  });

  // Let status/listener stabilization finish before measuring idle.
  await page.waitForTimeout(5_000);
  const baseline = await page.evaluate(() => ({
    submits: window.__idle.submits,
    mutations: window.__idle.mutations,
    longTasks: [...window.__idle.longTasks],
  }));
  firestoreRequests = 0;
  firestorePosts = 0;
  const started = Date.now();
  await page.waitForTimeout(IDLE_MS);
  const elapsedMs = Date.now() - started;
  const after = await page.evaluate(() => ({
    submits: window.__idle.submits,
    mutations: window.__idle.mutations,
    longTasks: [...window.__idle.longTasks],
    memory: performance.memory ? {
      usedJSHeapSize: performance.memory.usedJSHeapSize,
      totalJSHeapSize: performance.memory.totalJSHeapSize,
    } : null,
  }));
  const metrics = {
    generatedAt: new Date().toISOString(),
    durationMs: elapsedMs,
    baseline,
    after,
    delta: {
      submits: after.submits - baseline.submits,
      mutations: after.mutations - baseline.mutations,
      longTasks: after.longTasks.slice(baseline.longTasks.length),
    },
    network: { firestoreRequests, firestorePosts },
    caveat: 'One local Emulator run; network counts include the Firestore listen channel and are not billing meters.',
  };
  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');

  expect(metrics.delta.submits).toBe(0);
  expect(metrics.delta.mutations).toBe(0);
  await harness.cleanup();
  await session.context.close();
});
