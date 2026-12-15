import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createE2EState } from '../helpers/e2e-state.js';
import {
  createV1T11Harness,
  pendingCount,
  waitForAppReady,
} from './v1-next-t11-harness.js';

const PROJECT_ID = 'demo-estudo-v1-replacement';
const GENERATION = 'gen_replacement';
const AUTH_HOST = process.env.AUTH_EMULATOR_HOST ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9097';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const REPLACEMENT_BLOCKS = Number(process.env.RF_BLOCKS || 128);
let harness;
let environment;
let sequence = 0;

test.skip(!process.env.AUTH_EMULATOR_HOST && !process.env.FIREBASE_AUTH_EMULATOR_HOST,
  'exige Auth Emulator real');
test.describe.configure({ timeout: 45 * 60_000 });

function nextEmail() {
  sequence += 1;
  return `replacement-${Date.now()}-${sequence}@example.test`;
}

async function signUp(email, password) {
  const response = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!response.ok) throw new Error(`Auth Emulator signUp: ${response.status}`);
  return response.json();
}

async function openNativePage(browser, {
  email, password, uid, readyTimeout = 120_000, expectedBlocks = null,
}) {
  const context = await browser.newContext({ bypassCSP: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') pageErrors.push(message.text().slice(0, 200));
  });
  page.on('pageerror', error => pageErrors.push(error.message.slice(0, 200)));
  await page.addInitScript(({ authHost, firestoreHost }) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('estudo_v1_sync_enabled', 'true');
    window.__ESTUDO_FIREBASE_EMULATOR__ = { authHost, firestoreHost };
    window.__V1_STATUS_EVENTS__ = [];
    document.addEventListener('app:primarySyncStatus', event => {
      window.__V1_STATUS_EVENTS__.push(event.detail);
      if (window.__V1_STATUS_EVENTS__.length > 20) window.__V1_STATUS_EVENTS__.shift();
    });
  }, { authHost: AUTH_HOST, firestoreHost: FIRESTORE_HOST });
  await page.route('**/*', async route => {
    if (route.request().url().includes('/js/firebase/firebase-runtime-config.js')) {
      await route.fulfill({
        contentType: 'application/javascript',
        body: `window.ESTUDO_FIREBASE_CONFIG = ${JSON.stringify({
          apiKey: 'demo-key',
          authDomain: 'localhost',
          projectId: PROJECT_ID,
          appId: 'demo-app',
        })}; window.ESTUDO_APP_CHECK_SITE_KEY = '';`,
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await page.evaluate(async ({ email: value, password: secret }) => {
    const client = await import('/js/firebase/firebase-client.js?v=8.37');
    await client.signInWithTestEmail(value, secret);
  }, { email, password });
  if (expectedBlocks === null) {
    await waitForAppReady(page, readyTimeout);
  } else {
    await page.reload({ waitUntil: 'domcontentloaded' });
    try {
      await page.waitForFunction(blocks =>
        window.state?.planejamento?.retaFinal?.blocos?.length === blocks,
      expectedBlocks, { timeout: readyTimeout, polling: 250 });
    } catch (error) {
      const diagnostic = await page.evaluate(async ({ accountUid, generationId }) => {
        const local = await import('/js/sync/v1-next/local.js');
        return {
          blocks: window.state?.planejamento?.retaFinal?.blocos?.length ?? null,
          planId: window.state?.planejamento?.planId ?? null,
          revision: window.state?.planejamento?.revision ?? null,
          events: window.state?.eventos?.length ?? null,
          gated: document.body.classList.contains('v1-sync-gated'),
          gate: document.querySelector('[data-v1-sync-gate]')?.dataset.v1SyncGate ?? null,
          gateText: (document.querySelector('[data-v1-sync-gate]')?.innerText || '').slice(0, 500),
          syncPill: (document.querySelector('#sync-pill')?.innerText || '').slice(0, 80),
          pending: (await local.getPendingOperations(accountUid, generationId)).length,
          conflicts: (await local.listLocalConflicts(accountUid, generationId)).length,
          pointer: await local.readV1GenerationPointer(accountUid),
          online: navigator.onLine,
          statusEvents: window.__V1_STATUS_EVENTS__?.slice(-10) || [],
          remoteCheck: await (await import('/js/sync/v1-next/remote.js'))
            .getCurrentGeneration(accountUid)
            .then(generation => ({ ok: true, generationId: generation.generationId }))
            .catch(error => ({
              code: error?.code || null,
              cause: error?.cause?.code || error?.cause?.name || null,
              message: error?.message || null,
            })),
          bootstrapCheck: await (await import('/js/sync/v1-next/bootstrap.js'))
            .bootstrapV1Generation({ uid: accountUid })
            .then(result => ({
              status: result.status,
              reason: result.reason || null,
              source: result.source || null,
              generationId: result.generationId || null,
              blocks: result.state?.planejamento?.retaFinal?.blocos?.length ?? null,
            }))
            .catch(error => ({ error: error?.code || error?.message || 'unknown' })),
          revalidation: await (await import('/js/sync/v1-next/bootstrap.js'))
            .revalidateV1Generation({ uid: accountUid })
            .catch(error => ({ error: error?.code || error?.message || 'unknown' })),
        };
      }, { accountUid: uid, generationId: GENERATION });
      diagnostic.pageErrors = pageErrors;
      console.log('SECOND_DIAG', diagnostic);
      try {
        const fetched = await harness.fetchGeneration(uid, GENERATION);
        console.log('FETCHED_BASELINE', {
          evolved: fetched.evolved,
          records: fetched.records?.length ?? null,
          manifestTotal: fetched.manifest?.counts?.total ?? null,
        });
        const { validateV1Baseline } = await import('../../src/js/sync/v1-next/bootstrap.js');
        validateV1Baseline(fetched, { verifyManifestBaseline: fetched.evolved !== true });
        console.log('BASELINE_VALIDATION_OK');
      } catch (baselineError) {
        console.log('BASELINE_VALIDATION_ERROR', baselineError?.message || baselineError);
        try {
          const fetched = await harness.fetchGeneration(uid, GENERATION);
          const { convertBackupV12 } = await import('../../src/js/sync/v1-next/backup-codec.js');
          const root = fetched.records.find(record => record.key === 'meta:$root');
          const tree = structuredClone(root.data);
          const ordered = fetched.records
            .filter(record => record.key !== 'meta:$root')
            .sort((a, b) => a.path.length - b.path.length ||
              JSON.stringify(a.path).localeCompare(JSON.stringify(b.path)));
          let applyError = null;
          for (const record of ordered) {
            let parent = tree;
            for (const segment of record.path.slice(0, -1)) parent = parent?.[segment];
            const slot = record.path.at(-1);
            if (!parent || parent[slot] !== null) {
              applyError = { key: record.key, path: record.path, current: parent?.[slot] ?? null };
              break;
            }
            parent[slot] = record.data;
          }
          console.log('APPLY_ERROR', applyError);
          const rebuilt = convertBackupV12(tree);
          const fetchedMap = new Map(fetched.records.map(record => [record.key, record]));
          const rebuiltMap = new Map(Object.values(rebuilt.records).flat()
            .map(record => [record.key, record]));
          const missing = [...fetchedMap.keys()].filter(key => !rebuiltMap.has(key));
          const extra = [...rebuiltMap.keys()].filter(key => !fetchedMap.has(key));
          const changed = [...fetchedMap.keys()].filter(key => rebuiltMap.has(key) &&
            JSON.stringify(fetchedMap.get(key)) !== JSON.stringify(rebuiltMap.get(key)));
          console.log('TOPOLOGY_MISMATCH', {
            fetched: fetchedMap.size,
            rebuilt: rebuiltMap.size,
            missing: missing.slice(0, 5),
            extra: extra.slice(0, 5),
            changed: changed.slice(0, 5),
          });
          const firstDiff = (left, right, path = []) => {
            if (Object.is(left, right)) return null;
            if (Array.isArray(left) && Array.isArray(right)) {
              for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
                if (left[index] === undefined || right[index] === undefined) {
                  return { path: [...path, index], left: left[index] ?? null, right: right[index] ?? null };
                }
                const nested = firstDiff(left[index], right[index], [...path, index]);
                if (nested) return nested;
              }
              return { path, left: `array:${left.length}`, right: `array:${right.length}` };
            }
            if (left && right && typeof left === 'object' && typeof right === 'object') {
              const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
              for (const key of keys) {
                if (!Object.hasOwn(left, key) || !Object.hasOwn(right, key)) {
                  return { path: [...path, key], left: left[key] ?? null, right: right[key] ?? null };
                }
                const nested = firstDiff(left[key], right[key], [...path, key]);
                if (nested) return nested;
              }
            }
            return { path, left, right };
          };
          const summarize = diff => diff && ({
            path: diff.path,
            left: JSON.stringify(diff.left).slice(0, 80),
            right: JSON.stringify(diff.right).slice(0, 80),
          });
          console.log('DIFF_EDITAL', summarize(firstDiff(
            fetchedMap.get('edital:ed_1')?.data,
            rebuiltMap.get('edital:ed_1')?.data,
          )));
          console.log('DIFF_META', summarize(firstDiff(
            fetchedMap.get('meta:planejamento')?.data,
            rebuiltMap.get('meta:planejamento')?.data,
          )));
        } catch (topologyError) {
          console.log('TOPOLOGY_DIAG_ERROR', topologyError?.message || topologyError);
        }
      }
      throw error;
    }
  }
  return { context, page, pageErrors };
}

function buildPlanPayload(label, count) {
  const start = new Date('2026-12-02T12:00:00.000Z');
  const perDay = 8;
  const days = [];
  for (let offset = 0; offset < count; offset += perDay) {
    const dayIndex = Math.floor(offset / perDay);
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + dayIndex);
    const dateText = date.toISOString().slice(0, 10);
    const blocks = [];
    for (let index = offset; index < Math.min(offset + perDay, count); index += 1) {
      blocks.push({
        disciplina: 'Direito Constitucional',
        topicos: [`${label} Tópico ${index}`],
        minutos: 60,
      });
    }
    days.push({ data: dateText, blocos: blocks });
  }
  const last = new Date(start);
  last.setUTCDate(start.getUTCDate() + Math.ceil(count / perDay) + 2);
  return {
    versao: 1,
    nome: `Reta Final ${label}`,
    dataFinal: last.toISOString().slice(0, 10),
    minutosPadrao: 60,
    dias: days,
  };
}

async function importPlan(page, payload) {
  await page.evaluate(() => document.querySelector('[data-view="ciclo"]')?.click());
  await page.waitForTimeout(500);
  await page.evaluate(() =>
    document.querySelector('[data-action="open-reta-final-import"]')?.click());
  const input = page.locator('input[type="file"][accept=".json"]').last();
  await input.setInputFiles({
    name: `${payload.nome}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
  });
  await expect(page.locator('#modal-prompt')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#modal-prompt')).toContainText(payload.nome, {
    timeout: 20_000,
  });
  await page.click('#modal-prompt-save');
  await expect(page.locator('#toast-container')).toContainText('Reta Final ativada', {
    timeout: 30_000,
  });
}

async function localPlan(page) {
  return page.evaluate(() => ({
    blocks: window.state?.planejamento?.retaFinal?.blocos?.map(block => block.id) || [],
    active: window.state?.planejamento?.ativo === true,
    tipo: window.state?.planejamento?.tipo || null,
    planId: window.state?.planejamento?.planId || null,
    revision: window.state?.planejamento?.revision ?? null,
  }));
}

async function remoteBlockIds(uid) {
  const rows = await harness.readCollection(uid, GENERATION, 'retaFinalBlocos');
  return rows
    .filter(row => row.record.deleted !== true)
    .map(row => row.record.entityId);
}

async function waitForRemoteBlocks(uid, predicate, timeoutMs = 15 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ids = await remoteBlockIds(uid);
    if (predicate(ids)) return ids;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Blocos remotos da Reta Final não convergiram.');
}

async function waitPendingZero(page, uid, timeoutMs = 30 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastLog = 0;
  while (Date.now() < deadline) {
    const pending = await pendingCount(page, uid, GENERATION);
    if (pending === 0) return;
    const elapsed = Date.now() - (deadline - timeoutMs);
    if (elapsed - lastLog >= 30_000) {
      console.log('PENDING', pending, 'elapsedMs', elapsed);
      lastLog = elapsed;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Outbox não convergiu para zero.');
}

function hashIds(ids) {
  return createHash('sha256').update([...ids].sort().join('\n')).digest('hex');
}

test.beforeEach(async () => {
  const created = await createV1T11Harness({ projectId: PROJECT_ID });
  harness = created.hub;
  environment = created.environment;
  await harness.reset();
});

test.afterEach(async () => {
  await environment?.cleanup();
});

test('substitui A por B pela interface real e converge sem ressurreição', async ({ browser }) => {
  const email = nextEmail();
  const password = 'replacement-test-password';
  const signup = await signUp(email, password);
  const uid = signup.localId;
  const initialState = createE2EState();
  initialState.schemaVersion = 12;
  initialState.eventos = [];
  await harness.seedUser({ uid, generationId: GENERATION, state: initialState });

  const first = await openNativePage(browser, { email, password, uid });
  const errors = [];
  first.page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 200));
  });
  first.page.on('pageerror', error => errors.push(error.message.slice(0, 200)));
  await waitPendingZero(first.page, uid);

  const planA = buildPlanPayload('A', REPLACEMENT_BLOCKS);
  await importPlan(first.page, planA);
  const localA = await localPlan(first.page);
  expect(localA.blocks).toHaveLength(REPLACEMENT_BLOCKS);
  await first.page.waitForTimeout(2000);
  await waitPendingZero(first.page, uid);
  const rawPointer = await harness.readEntity(
    uid, GENERATION, 'meta', 'meta', 'retaFinalRevision',
  );
  console.log('REMOTE_POINTER_PRESENT', Boolean(rawPointer));
  const remoteAIds = await waitForRemoteBlocks(
    uid, ids => ids.length === REPLACEMENT_BLOCKS, 60_000,
  );
  const aIds = new Set(localA.blocks);
  expect([...new Set(remoteAIds)].sort()).toEqual([...aIds].sort());
  mkdirSync('output/v1-final-closeout', { recursive: true });
  await first.page.screenshot({
    path: `output/v1-final-closeout/reta-replacement-A-${REPLACEMENT_BLOCKS}.png`,
  });

  await first.page.evaluate(() => document.querySelector('[data-view="ciclo"]')?.click());
  const planActions = first.page.locator('.ciclo-header-buttons');
  await planActions.locator('[data-action="ciclo-toggle-kebab"]').click();
  const removePlan = planActions.locator('[data-action="rf-plan-delete"]');
  await expect(removePlan).toBeVisible();
  await removePlan.click();
  await expect(first.page.locator('#modal-confirm')).toBeVisible();
  await first.page.click('#confirm-ok-btn');
  await expect.poll(async () => (await localPlan(first.page)).blocks.length).toBe(0);

  const planB = buildPlanPayload('B', REPLACEMENT_BLOCKS);
  await importPlan(first.page, planB);
  const localB = await localPlan(first.page);
  expect(localB.blocks).toHaveLength(REPLACEMENT_BLOCKS);
  await first.page.waitForTimeout(2000);
  await waitPendingZero(first.page, uid);
  const bIds = new Set(localB.blocks);
  const remoteBIds = await waitForRemoteBlocks(
    uid, ids => ids.length === REPLACEMENT_BLOCKS &&
      ids.every(id => bIds.has(id)),
    5 * 60_000,
  );
  expect([...aIds].filter(id => bIds.has(id))).toEqual([]);
  expect([...new Set(remoteBIds)].sort()).toEqual([...bIds].sort());
  await first.page.screenshot({
    path: `output/v1-final-closeout/reta-replacement-B-${REPLACEMENT_BLOCKS}.png`,
  });

  const localStatus = await first.page.evaluate(async ({ accountUid, generationId }) => {
    const local = await import('/js/sync/v1-next/local.js');
    return {
      conflicts: (await local.listLocalConflicts(accountUid, generationId)).length,
      status: await local.getLocalSyncStatus(accountUid, generationId),
    };
  }, { accountUid: uid, generationId: GENERATION });
  expect(localStatus.conflicts).toBe(0);

  await first.page.reload({ waitUntil: 'domcontentloaded' });
  await first.page.waitForFunction(blocks =>
    window.state?.planejamento?.retaFinal?.blocos?.length === blocks,
  REPLACEMENT_BLOCKS, { timeout: 120_000, polling: 250 });
  await waitPendingZero(first.page, uid);
  const reloaded = await localPlan(first.page);
  expect([...new Set(reloaded.blocks)].sort()).toEqual([...bIds].sort());

  const second = await openNativePage(browser, {
    email, password, uid, expectedBlocks: REPLACEMENT_BLOCKS, readyTimeout: 180_000,
  });
  await waitPendingZero(second.page, uid);
  await expect.poll(async () => (await localPlan(second.page)).blocks.length)
    .toBe(REPLACEMENT_BLOCKS);
  const secondPlan = await localPlan(second.page);
  expect([...new Set(secondPlan.blocks)].sort()).toEqual([...bIds].sort());

  await first.page.waitForTimeout(5_000);
  await waitPendingZero(first.page, uid);
  const requests = [];
  first.page.on('request', request => requests.push(request.url()));
  const observationStart = requests.length;
  const idle = await first.page.evaluate(async () => {
    const main = document.getElementById('main-content');
    const pill = document.getElementById('sync-pill');
    let mutations = 0;
    let pillMutations = 0;
    let skeletonSeen = false;
    const longTasks = [];
    const hasSkeleton = node => node?.nodeType === 1 && (
      node.classList?.contains('loading-skeleton') ||
      Boolean(node.querySelector?.('.loading-skeleton'))
    );
    const observer = new MutationObserver(records => {
      mutations += records.length;
      for (const record of records) {
        for (const node of record.addedNodes) if (hasSkeleton(node)) skeletonSeen = true;
      }
    });
    const pillObserver = new MutationObserver(records => { pillMutations += records.length; });
    if (main) observer.observe(main, { childList: true, subtree: true, characterData: true });
    if (pill) pillObserver.observe(pill, { childList: true, subtree: true, characterData: true, attributes: true });
    const performanceObserver = new PerformanceObserver(list => {
      longTasks.push(...list.getEntries().map(entry => entry.duration));
    });
    performanceObserver.observe({ entryTypes: ['longtask'] });
    const started = Date.now();
    while (Date.now() - started < 60_000) {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    observer.disconnect();
    pillObserver.disconnect();
    performanceObserver.disconnect();
    return {
      idleMs: Date.now() - started,
      mutations,
      pillMutations,
      skeletonSeen,
      longTasks,
      syncPill: (document.querySelector('#sync-pill')?.innerText || '').slice(0, 100),
    };
  });
  const idleRequests = requests.slice(observationStart);
  const evidence = {
    checkedAt: new Date().toISOString(),
    blocks: REPLACEMENT_BLOCKS,
    planA: {
      planId: localA.planId,
      revision: localA.revision,
      count: remoteAIds.length,
      idHash: hashIds(aIds),
    },
    planB: {
      planId: localB.planId,
      revision: localB.revision,
      count: remoteBIds.length,
      idHash: hashIds(bIds),
    },
    replacement: {
      intersection: [...aIds].filter(id => bIds.has(id)).length,
      aResidualRemote: remoteBIds.filter(id => aIds.has(id)).length,
      pointerPresent: Boolean(rawPointer),
      localStatus,
      reloadedCount: reloaded.blocks.length,
      secondClientCount: secondPlan.blocks.length,
    },
    idle: {
      ...idle,
      requests: idleRequests.length,
      firestoreRequests: idleRequests.filter(url => /firestore|googleapis/i.test(url)).length,
    },
    errors,
  };
  writeFileSync(
    `output/v1-final-closeout/reta-replacement-${REPLACEMENT_BLOCKS}.json`,
    `${JSON.stringify(evidence, null, 2)}\n`,
    'utf8',
  );
  expect(idle.mutations).toBe(0);
  expect(idle.skeletonSeen).toBe(false);
  expect(errors).toEqual([]);
  await Promise.all([first.context.close(), second.context.close()]);
});
