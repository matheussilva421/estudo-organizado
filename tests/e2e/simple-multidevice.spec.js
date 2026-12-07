import { chromium, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';

const configuredChromiumPath = process.env.PW_EXECUTABLE_PATH || chromium.executablePath();

async function installClient(page, { uid, clientId, baseURL }) {
  await page.goto(new URL('/index.html', baseURL).href);
  await page.evaluate(async ({ uid, clientId }) => {
    const { applyDelta, createProjection, getCompleteness } =
      await import('/js/sync/simple/projection.js?v=10.24');
    const projection = createProjection({
      scope: { uid, generation: 'synthetic-generation' },
      expectedKinds: ['eventos', 'editais'],
    });
    window.syntheticSyncClient = {
      uid,
      clientId,
      projection,
      resetWithBaseline(data) {
        this.projection = createProjection({
          scope: { uid: this.uid, generation: 'synthetic-generation' },
          expectedKinds: ['eventos', 'editais'],
          baseline: { complete: true, data },
        });
      },
      applyDelta(delta) {
        const result = applyDelta(this.projection, delta);
        this.projection = result.projection;
        return { changedKinds: result.changedKinds, completeness: result.completeness };
      },
      getState() {
        return {
          uid: this.uid,
          data: structuredClone(this.projection.data),
          completeness: getCompleteness(this.projection),
        };
      },
    };
  }, { uid, clientId });
}

function syntheticDatabase() {
  const subscribers = new Map();
  const log = [];
  return {
    log,
    subscribe(clientId, uid, callback) { subscribers.set(clientId, { uid, callback }); },
    async deliver(clientId, delta) {
      log.push({ clientId, uid: delta.uid, kind: delta.kind, changes: delta.changes });
      const subscriber = subscribers.get(clientId);
      if (subscriber?.uid === delta.uid) return subscriber.callback(delta);
      return null;
    },
    async publish(delta) {
      log.push({ clientId: 'publisher', uid: delta.uid, kind: delta.kind, changes: delta.changes });
      for (const subscriber of subscribers.values()) {
        if (subscriber.uid === delta.uid) await subscriber.callback(delta);
      }
    },
  };
}

test('simple sync converges across isolated synthetic browser contexts', async ({}, testInfo) => {
  test.skip(!existsSync(configuredChromiumPath),
    `Chromium indisponível: executável não encontrado em ${configuredChromiumPath}.`);
  let browser;
  try {
    browser = await chromium.launch(testInfo.project.use.launchOptions || {});
  } catch (error) {
    test.skip(true, `Chromium indisponível para launch: ${error.message}`);
  }
  const baseURL = testInfo.project.use.baseURL || 'http://127.0.0.1:18345';
  let firstContext;
  let secondContext;
  let thirdContext;
  let firstPage;
  let secondPage;
  const database = syntheticDatabase();
  const uidA = 'synthetic-user-a';
  const uidB = 'synthetic-user-b';
  const clientA = 'device-a';
  const clientB = 'device-b';
  try {
    firstContext = await browser.newContext();
    secondContext = await browser.newContext();
    thirdContext = await browser.newContext();
    firstPage = await firstContext.newPage();
    secondPage = await secondContext.newPage();
    await installClient(firstPage, { uid: uidA, clientId: clientA, baseURL });
    await installClient(secondPage, { uid: uidA, clientId: clientB, baseURL });
    database.subscribe(clientA, uidA, delta => firstPage.evaluate(value =>
      window.syntheticSyncClient.applyDelta(value), delta));
    database.subscribe(clientB, uidA, delta => secondPage.evaluate(value =>
      window.syntheticSyncClient.applyDelta(value), delta));

    // First access without a cache proves no data until both server kinds arrive.
    const firstAccess = await firstPage.evaluate(() => window.syntheticSyncClient.getState());
    expect(firstAccess.completeness.complete).toBe(false);
    await database.publish({
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'shared-event', data: { id: 'shared-event', title: 'Servidor' } }],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    await database.publish({
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'editais',
      changes: [],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    const [firstComplete, secondComplete] = await Promise.all([
      firstPage.evaluate(() => window.syntheticSyncClient.getState()),
      secondPage.evaluate(() => window.syntheticSyncClient.getState()),
    ]);
    expect(firstComplete.completeness.complete).toBe(true);
    expect(secondComplete.completeness.complete).toBe(true);

    // The originating client observes its own pending write and then the ACK.
    const ownDelta = {
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'own-write', data: { id: 'own-write', title: 'Escrita própria' } }],
      metadata: { fromCache: false, hasPendingWrites: true },
    };
    await database.deliver(clientA, ownDelta);
    const ownAck = { ...ownDelta, metadata: { fromCache: false, hasPendingWrites: false } };
    await database.deliver(clientA, ownAck);
    await database.publish(ownAck);
    // An external client then publishes a separate update to both contexts.
    await database.publish({
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'external-write', data: { id: 'external-write', title: 'Escrita externa' } }],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    const [stateA, stateB] = await Promise.all([
      firstPage.evaluate(() => window.syntheticSyncClient.getState()),
      secondPage.evaluate(() => window.syntheticSyncClient.getState()),
    ]);
    expect(stateA.data.eventos).toEqual(stateB.data.eventos);
    expect(stateB.data.eventos).toMatchObject({
      'own-write': { title: 'Escrita própria' },
      'external-write': { title: 'Escrita externa' },
    });

    // Cold cache with a partial local baseline keeps known data but cannot prove completeness.
    await secondPage.evaluate(() => window.syntheticSyncClient.resetWithBaseline({
      eventos: {
        'shared-event': { id: 'shared-event', title: 'Servidor' },
        'own-write': { id: 'own-write', title: 'Escrita própria' },
        'external-write': { id: 'external-write', title: 'Escrita externa' },
      },
      editais: {},
    }));
    await database.deliver(clientB, {
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'own-write', data: { id: 'own-write', title: 'Escrita própria' } }],
      metadata: { fromCache: true, hasPendingWrites: false },
    });
    const partialCache = await secondPage.evaluate(() => window.syntheticSyncClient.getState());
    expect(partialCache.completeness.complete).toBe(false);
    expect(partialCache.data.eventos).toHaveProperty('external-write');

    // A client on another UID cannot receive or apply UID A data.
    const isolatedPage = await thirdContext.newPage();
    await installClient(isolatedPage, { uid: uidB, clientId: 'device-b-user-b', baseURL });
    database.subscribe('device-b-user-b', uidB, delta => isolatedPage.evaluate(value =>
      window.syntheticSyncClient.applyDelta(value), delta));
    await database.publish({
      uid: uidA,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'private-a', data: { id: 'private-a' } }],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    await database.publish({
      uid: uidB,
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'private-b', data: { id: 'private-b' } }],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    const isolated = await isolatedPage.evaluate(() => window.syntheticSyncClient.getState());
    const firstUser = await firstPage.evaluate(() => window.syntheticSyncClient.getState());
    expect(isolated.data.eventos).toEqual({ 'private-b': { id: 'private-b' } });
    expect(firstUser.data.eventos).not.toHaveProperty('private-b');
    expect(isolated.data.eventos).not.toHaveProperty('private-a');
    expect(database.log.some(item => item.clientId === clientA && item.uid === uidB)).toBe(false);
  } finally {
    await Promise.all([firstContext?.close(), secondContext?.close(), thirdContext?.close()]);
    await browser.close();
  }
});
