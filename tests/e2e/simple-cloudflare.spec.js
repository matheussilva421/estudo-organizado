import { expect, test } from '@playwright/test';

test('simple Cloudflare adapter keeps fake immutable snapshots separate across devices', async ({ page }) => {
  await page.route('https://**/*', route => route.abort());
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const [{ syncCloudflareNow }, projectionApi, domain] = await Promise.all([
      import('/js/sync/simple/cloudflare.js'),
      import('/js/sync/simple/projection.js'),
      import('/js/sync/simple/domain-commands.js'),
    ]);
    const kinds = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];
    const snapshots = new Map();
    const buildInput = scope => {
      const recovery = {
        schemaVersion: 12,
        editais: [], eventos: [], arquivo: [], revisoes: [], habitos: {}, config: {},
      };
      const records = domain.normalizeStateRecords(recovery);
      let projection = projectionApi.createProjection({ scope, expectedKinds: kinds });
      for (const kind of kinds) {
        projection = projectionApi.applyDelta(projection, {
          uid: scope.uid,
          generation: scope.generation,
          kind,
          changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
          metadata: { fromCache: false, hasPendingWrites: false },
        }).projection;
      }
      return { scope, projection, recovery };
    };
    const transport = {
      capabilities: { immutableSnapshots: true },
      async getSnapshot(id) { return structuredClone(snapshots.get(id) || null); },
      async putSnapshot(envelope) {
        const old = snapshots.get(envelope.backupId);
        if (old && old.contentHash !== envelope.contentHash) return { accepted: false, status: 409 };
        if (!old) snapshots.set(envelope.backupId, structuredClone(envelope));
        return { accepted: true, backupId: envelope.backupId, contentHash: envelope.contentHash };
      },
    };
    const first = await syncCloudflareNow({ ...buildInput({ uid: 'browser-a', generation: 'gen-a', epoch: 1 }), transport });
    const second = await syncCloudflareNow({ ...buildInput({ uid: 'browser-b', generation: 'gen-b', epoch: 2 }), transport });
    return {
      states: [first.state, second.state],
      distinctIds: first.backupId !== second.backupId,
      owners: [...snapshots.values()].map(envelope => envelope.scope.uid).sort(),
    };
  });

  expect(result).toEqual({
    states: ['verified', 'verified'],
    distinctIds: true,
    owners: ['browser-a', 'browser-b'],
  });
});
