import { expect, test } from '@playwright/test';

test('immutable local Worker verifies, deduplicates, isolates devices and preserves conflicts', async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ bypassCSP: true });
  const page = await context.newPage();
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ createCloudflareHttpTransport, syncCloudflareNow }, projectionApi, domain, backup] =
      await Promise.all([
        import('/js/sync/simple/cloudflare.js'),
        import('/js/sync/simple/projection.js'),
        import('/js/sync/simple/domain-commands.js'),
        import('/js/sync/simple/backup.js'),
      ]);
    const { sha256Utf8 } = await import('/js/sync/v1-next/sha256.js');
    const kinds = ['editais', 'disciplinas', 'eventos', 'habitos',
      'retaFinalBlocos', 'meta', 'tombstones'];
    const canonical = value => {
      if (value === null || typeof value !== 'object') return JSON.stringify(value);
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
      return `{${Object.keys(value).sort().map(key =>
        `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
    };
    const buildInput = (uid, generation, marker) => {
      const recovery = {
        schemaVersion: 12,
        editais: [{ id: `ed_${marker}`, nome: `Edital ${marker}`, cor: '#0f766e', disciplinas: [] }],
        eventos: [{ id: `ev_${marker}`, titulo: `Evento ${marker}`, data: '2026-12-09',
          status: 'estudado', tempoAcumulado: 120 }],
        habitos: {}, config: {}, arquivo: [], revisoes: [],
      };
      const records = domain.normalizeStateRecords(recovery);
      let projection = projectionApi.createProjection({
        scope: { uid, generation }, expectedKinds: kinds,
      });
      for (const kind of kinds) {
        projection = projectionApi.applyDelta(projection, {
          uid, generation, kind,
          changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
          metadata: { fromCache: false, hasPendingWrites: false },
        }).projection;
      }
      return { scope: { uid, generation, epoch: 1 }, projection, recovery };
    };
    const baseUrl = 'http://127.0.0.1:8787';
    const token = 'synthetic-backup-token';
    const transport = createCloudflareHttpTransport({ baseUrl, token });
    const marker = Date.now();
    const firstInput = buildInput('device-a', `gen-a-${marker}`, `a${marker}`);
    const first = await syncCloudflareNow({ ...firstInput, transport, timeoutMs: 5_000 });
    const second = await syncCloudflareNow({ ...firstInput, transport, timeoutMs: 5_000 });
    const remote = await transport.getSnapshot(first.backupId);

    let putCalls = 0;
    const countingTransport = {
      capabilities: transport.capabilities,
      getSnapshot: (...args) => transport.getSnapshot(...args),
      putSnapshot: (...args) => { putCalls += 1; return transport.putSnapshot(...args); },
    };
    const concurrentInput = buildInput('device-concurrent', `gen-c-${marker}`, `c${marker}`);
    const concurrent = await Promise.all([
      syncCloudflareNow({ ...concurrentInput, transport: countingTransport, timeoutMs: 5_000 }),
      syncCloudflareNow({ ...concurrentInput, transport: countingTransport, timeoutMs: 5_000 }),
    ]);

    const deviceB = buildInput('device-b', `gen-b-${marker}`, `b${marker}`);
    const secondDevice = await syncCloudflareNow({ ...deviceB, transport, timeoutMs: 5_000 });
    const remoteB = await transport.getSnapshot(secondDevice.backupId);

    const badToken = createCloudflareHttpTransport({ baseUrl, token: 'wrong-token' });
    const unauthorized = await syncCloudflareNow({ ...firstInput, transport: badToken, timeoutMs: 5_000 });

    const limited = await syncCloudflareNow({
      ...firstInput,
      transport: {
        capabilities: { immutableSnapshots: true },
        getSnapshot: async () => ({ status: 429 }),
        putSnapshot: async () => ({ accepted: false, status: 429 }),
      },
      timeoutMs: 5_000,
    });

    const conflictEnvelope = structuredClone(remote);
    conflictEnvelope.backupId = first.backupId;
    conflictEnvelope.eventosBefore = 'other';
    const { contentHash: _oldHash, ...unsigned } = conflictEnvelope;
    conflictEnvelope.contentHash = sha256Utf8(canonical(unsigned));
    const conflictResponse = await transport.putSnapshot(conflictEnvelope);
    const preserved = await transport.getSnapshot(first.backupId);

    const current = { eventos: [], editais: [] };
    const preview = backup.previewRestore(first.backupId ? remote : remote, current);

    const timeout = await syncCloudflareNow({
      ...firstInput,
      transport: createCloudflareHttpTransport({
        baseUrl, token,
        fetchRef: (_url, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        }),
      }),
      timeoutMs: 50,
    });

    return {
      first: first.state,
      second: second.state,
      concurrentStates: concurrent.map(item => item.state),
      putCalls,
      secondDevice: secondDevice.state,
      distinctDevices: first.backupId !== secondDevice.backupId,
      ownerB: remoteB.scope.uid,
      unauthorized: unauthorized.state,
      limited: limited.state,
      conflictStatus: conflictResponse.status,
      preservedHash: preserved.contentHash === remote.contentHash,
      previewChanges: preview.changes?.collections?.eventos?.added,
      currentUntouched: current.eventos.length === 0 && current.editais.length === 0,
      timeout: timeout.state,
    };
  });

  expect(result).toEqual({
    first: 'verified',
    second: 'verified',
    concurrentStates: ['verified', 'verified'],
    putCalls: 1,
    secondDevice: 'verified',
    distinctDevices: true,
    ownerB: 'device-b',
    unauthorized: 'error',
    limited: 'blocked',
    conflictStatus: 400,
    preservedHash: true,
    previewChanges: 1,
    currentUntouched: true,
    timeout: 'error',
  });
  await context.close();
});
