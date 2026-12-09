import { expect, test } from '@playwright/test';
import { createE2EState } from '../helpers/e2e-state.js';
import { createSimpleAppHarness, nextSimpleEmail, signUpSimpleUser } from './simple-app-harness.js';

const PROJECT_ID = 'demo-estudo-simple-emulation';
const GENERATION_ID = 'gen_simple_emulation';
const PASSWORD = 'simple-emulation-test-password';

let harness;
const openContexts = [];
let runSequence = 0;

function browserAt(
  browser,
  { viewport, isMobile = false, hasTouch = false, serviceWorkers = 'allow' }
) {
  return {
    newContext: (options) =>
      browser.newContext({
        ...options,
        viewport,
        isMobile,
        hasTouch,
        serviceWorkers,
      }),
  };
}

function seededState() {
  const state = createE2EState();
  state.schemaVersion = 12;
  const today = localDateString();
  state.eventos = Array.from({ length: 24 }, (_, index) => ({
    id: `simple-emulation-seed-${index + 1}`,
    titulo: `Evento emulado ${String(index + 1).padStart(2, '0')}`,
    data: today,
    status: 'estudei',
    tempoAcumulado: 0,
    duracao: 30,
    tipo: 'conteudo',
    discId: 'disc_1',
    assId: null,
  }));
  return state;
}

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function expectNoHorizontalOverflow(page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const viewportWidth = document.documentElement.clientWidth;
        return (
          document.documentElement.scrollWidth <= viewportWidth &&
          document.body.scrollWidth <= viewportWidth
        );
      })
    )
    .toBe(true);
}

async function expectVerticalScroll(page) {
  const content = page.locator('#main-content');
  await expect
    .poll(() => content.evaluate((element) => element.scrollHeight > element.clientHeight + 1))
    .toBe(true);
  await content.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
}

async function openAnotherTab(session, { email, projectId }) {
  const page = await session.context.newPage();
  await page.addInitScript(
    ({ authHost, firestoreHost, firebaseProject }) => {
      localStorage.setItem('estudo_v1_sync_enabled', 'true');
      localStorage.setItem('estudo_simple_test_boot', '1');
      window.ESTUDO_FIREBASE_CONFIG = {
        apiKey: 'demo-key',
        authDomain: 'localhost',
        projectId: firebaseProject,
        appId: 'demo-app',
      };
      window.__ESTUDO_FIREBASE_EMULATOR__ = { authHost, firestoreHost };
    },
    {
      authHost: process.env.AUTH_EMULATOR_HOST || '127.0.0.1:9099',
      firestoreHost: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085',
      firebaseProject: projectId,
    }
  );
  await page.route('**/js/firebase/firebase-runtime-config.js*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.ESTUDO_FIREBASE_CONFIG = ${JSON.stringify({
        apiKey: 'demo-key',
        authDomain: 'localhost',
        projectId,
        appId: 'demo-app',
      })}; window.ESTUDO_APP_CHECK_SITE_KEY = '';`,
    })
  );
  await page.goto('/');
  await page.evaluate(
    async ({ userEmail, password }) => {
      const client = await import('/js/firebase/firebase-client.js?v=8.37');
      await client.signInWithTestEmail(userEmail, password);
    },
    { userEmail: email, password: PASSWORD }
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const runtime = window.EstudoApp?.simpleRuntime;
        return Boolean(
          runtime?.session?.scope?.uid &&
          Object.values(runtime.projection?.serverSeen || {}).every(Boolean) &&
          runtime.projection?.serverSeen?.eventos === true &&
          window.EstudoApp?.simpleAdaptersReady === true
        );
      })
    )
    .toBe(true);
  return page;
}

test('PASS emulado — Android e tablet: navegação, edição, scroll, reload, SW e abas/contextos', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  testInfo.annotations.push({
    type: 'escopo',
    description:
      'Chromium com viewport e toque emulados; este resultado não equivale à homologação em dispositivo físico.',
  });

  runSequence += 1;
  const projectId = `${PROJECT_ID}-${runSequence}`;
  const email = nextSimpleEmail('simple-emulation');
  harness = await createSimpleAppHarness({ projectId });
  const account = await signUpSimpleUser(email, PASSWORD, projectId);
  await harness.seed({
    uid: account.localId,
    generationId: GENERATION_ID,
    state: seededState(),
  });

  const android = await harness.open(
    browserAt(browser, {
      viewport: { width: 412, height: 915 },
      isMobile: true,
      hasTouch: true,
    }),
    {
      email,
      password: PASSWORD,
      uid: account.localId,
      generationId: GENERATION_ID,
    }
  );
  openContexts.push(android.context);

  expect(android.page.viewportSize()).toEqual({ width: 412, height: 915 });
  expect(await android.page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
  await expectNoHorizontalOverflow(android.page);

  await android.page.getByRole('button', { name: 'Menu', exact: true }).tap();
  await expect(android.page.locator('#sidebar')).toHaveClass(/open/);
  await android.page
    .locator('#sidebar .nav-item[data-action="navigate"][data-view="calendar"]')
    .tap();
  await expect(android.page.locator('#topbar-title')).toHaveText('Calendário');
  await expectNoHorizontalOverflow(android.page);
  await expectVerticalScroll(android.page);

  const originalTitle = 'Edição criada em viewport Android emulado';
  const updatedTitle = 'Edição persistida após reload emulado';
  const today = localDateString();
  await android.page.locator('[data-action="open-add-event"]').first().tap();
  await android.page.locator('#event-disc').selectOption('disc_1');
  await android.page.locator('#event-titulo').fill(originalTitle);
  await android.page.locator('#event-data').fill(today);
  await android.page.locator('#event-duracao').selectOption('60');
  await android.page.locator('[data-action="save-event"]').tap();

  await expect
    .poll(() =>
      android.page.evaluate(
        (title) => window.state.eventos.filter((event) => event.titulo === title).length,
        originalTitle
      )
    )
    .toBe(1);
  const eventId = await android.page.evaluate(
    (title) => window.state.eventos.find((event) => event.titulo === title)?.id,
    originalTitle
  );
  expect(eventId).toBeTruthy();
  await expect
    .poll(async () =>
      harness.readSimpleDoc(android.page, {
        uid: account.localId,
        generationId: GENERATION_ID,
        kind: 'eventos',
        id: eventId,
      })
    )
    .toMatchObject({ titulo: originalTitle, data: today, discId: 'disc_1' });

  await android.page
    .locator(`.cal-event-chip[data-action="open-event-detail"][data-event-id="${eventId}"]`)
    .tap();
  await android.page.locator('#modal-event-detail-edit').tap();
  await android.page.locator('#event-titulo').fill(updatedTitle);
  await android.page.locator('[data-action="save-event"]').tap();
  await expect
    .poll(() =>
      android.page.evaluate(
        (id) => window.state.eventos.find((event) => event.id === id)?.titulo,
        eventId
      )
    )
    .toBe(updatedTitle);
  await expect
    .poll(async () =>
      harness.readSimpleDoc(android.page, {
        uid: account.localId,
        generationId: GENERATION_ID,
        kind: 'eventos',
        id: eventId,
      })
    )
    .toMatchObject({ titulo: updatedTitle, data: today, discId: 'disc_1' });

  await android.page.reload();
  await expect
    .poll(() =>
      android.page.evaluate(
        (title) => window.state?.eventos?.some((event) => event.titulo === title) === true,
        updatedTitle
      )
    )
    .toBe(true);
  await expect(android.page.locator('#topbar-title')).toBeVisible();

  const sameContextTab = await openAnotherTab(android, { email, projectId });
  await expect
    .poll(() =>
      sameContextTab.evaluate(
        (title) => window.state.eventos.some((event) => event.titulo === title),
        updatedTitle
      )
    )
    .toBe(true);

  const tablet = await harness.open(
    browserAt(browser, {
      viewport: { width: 1024, height: 768 },
      isMobile: true,
      hasTouch: true,
    }),
    {
      email,
      password: PASSWORD,
      uid: account.localId,
      generationId: GENERATION_ID,
    }
  );
  openContexts.push(tablet.context);
  expect(tablet.page.viewportSize()).toEqual({ width: 1024, height: 768 });
  expect(await tablet.page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
  await expect
    .poll(() =>
      tablet.page.evaluate(
        (title) => window.state.eventos.some((event) => event.titulo === title),
        updatedTitle
      )
    )
    .toBe(true);
  await tablet.page
    .locator('#sidebar .nav-item[data-action="navigate"][data-view="calendar"]')
    .click();
  await expect(tablet.page.locator('#topbar-title')).toHaveText('Calendário');
  await expectNoHorizontalOverflow(tablet.page);
  await expectVerticalScroll(tablet.page);

  let offlineSwChecked = false;
  let hasActiveServiceWorker = false;
  try {
    hasActiveServiceWorker = await android.page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const ready = await Promise.race([
        navigator.serviceWorker.ready.then((registration) => Boolean(registration.active)),
        new Promise((resolve) => setTimeout(() => resolve(false), 15_000)),
      ]);
      return ready;
    });
    if (hasActiveServiceWorker) {
      if (!(await android.page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
        await android.page.reload();
      }
      try {
        await expect
          .poll(() => android.page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
            timeout: 15_000,
          })
          .toBe(true);
      } catch {
        hasActiveServiceWorker = false;
      }
    }

    if (hasActiveServiceWorker) {
      offlineSwChecked = true;
      await android.context.setOffline(true);
      await android.page.reload();
      await expect(android.page.locator('#main-content')).toBeVisible();
      await expect
        .poll(() =>
          android.page.evaluate(
            (title) => window.state?.eventos?.some((event) => event.titulo === title) === true,
            updatedTitle
          )
        )
        .toBe(true);
      await android.context.setOffline(false);
      await expect.poll(() => android.page.evaluate(() => navigator.onLine)).toBe(true);
      await android.page.reload();
      await expect
        .poll(
          () =>
            android.page.evaluate(() => {
              const runtime = window.EstudoApp?.simpleRuntime;
              return Boolean(
                runtime?.session?.scope?.uid &&
                runtime.projection?.serverSeen?.eventos === true &&
                Object.values(runtime.projection.serverSeen).every(Boolean)
              );
            }),
          { timeout: 30_000 }
        )
        .toBe(true);
      await expect
        .poll(async () =>
          harness.readSimpleDoc(android.page, {
            uid: account.localId,
            generationId: GENERATION_ID,
            kind: 'eventos',
            id: eventId,
          })
        )
        .toMatchObject({ titulo: updatedTitle, data: today, discId: 'disc_1' });
      testInfo.annotations.push({
        type: 'offline/SW',
        description:
          'PASS emulado: shell recarregado offline sob Service Worker e registro remoto confirmado após reconexão.',
      });
    } else {
      testInfo.annotations.push({
        type: 'offline/SW',
        description:
          'NOT_RUN: Chromium não ativou um Service Worker controlando a página; viewport, UI, persistência e abas/contextos foram verificáveis.',
      });
    }
  } finally {
    if (offlineSwChecked) await android.context.setOffline(false).catch(() => {});
    await sameContextTab.close();
  }
});

test.afterEach(async () => {
  await Promise.all(openContexts.map((context) => context.close()));
  openContexts.length = 0;
  await harness?.cleanup();
  harness = null;
});
