import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('immutable local Worker discovers and previews a scoped restore without a local backup ID', async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ bypassCSP: true });
  const page = await context.newPage();
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ createCloudflareHttpTransport, syncCloudflareNow }, projectionApi, domain] =
      await Promise.all([
        import('/js/sync/simple/cloudflare.js'),
        import('/js/sync/simple/projection.js'),
        import('/js/sync/simple/domain-commands.js'),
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
      firstId: first.backupId,
      secondId: second.backupId,
      concurrentStates: concurrent.map(item => item.state),
      putCalls,
      secondDevice: secondDevice.state,
      distinctDevices: first.backupId !== secondDevice.backupId,
      ownerB: remoteB.scope.uid,
      unauthorized: unauthorized.state,
      limited: limited.state,
      conflictStatus: conflictResponse.status,
      preservedHash: preserved.contentHash === remote.contentHash,
      firstId: first.backupId,
      firstScope: firstInput.scope,
      timeout: timeout.state,
    };
  });

  const freshContext = await browser.newContext({ bypassCSP: true });
  const freshPage = await freshContext.newPage();
  await freshPage.goto('/');
  const discovery = await freshPage.evaluate(async scope => {
    const { createCloudflareHttpTransport } = await import('/js/sync/simple/cloudflare.js');
    const { validateBackupEnvelope, previewRestore } = await import('/js/sync/simple/backup.js');
    const transport = createCloudflareHttpTransport({
      baseUrl: 'http://127.0.0.1:8787', token: 'synthetic-backup-token',
    });
    const backups = await transport.listSnapshots(scope);
    const [metadata] = backups;
    const snapshot = metadata ? await transport.getSnapshot(metadata.backupId) : null;
    const validation = snapshot
      ? validateBackupEnvelope(snapshot, { expectedScope: scope })
      : { ok: false };
    const preview = snapshot ? previewRestore(snapshot, { eventos: [], editais: [] }) : null;
    return {
      count: backups.length,
      backupId: metadata?.backupId,
      backupIds: backups.map(item => item.backupId),
      metadataOnly: metadata ? Object.keys(metadata).sort() : [],
      scopeMatches: metadata?.scope?.uid === scope.uid && metadata?.scope?.generation === scope.generation,
      integrity: validation.ok,
      restoredId: snapshot?.backupId,
      previewChanges: preview?.changes?.collections?.eventos?.added,
    };
  }, result.firstScope);
  await freshPage.evaluate(async scope => {
    const { installSimpleManualCloudflare } = await import('/js/sync/manual-sync.js?v=8.37');
    const { createCloudflareHttpTransport } = await import('/js/sync/simple/cloudflare.js?v=8.37');
    installSimpleManualCloudflare({
      session: { mode: 'simple', scope: { ...scope, epoch: 2 } },
      projection: { scope },
      transport: createCloudflareHttpTransport({
        baseUrl: 'http://127.0.0.1:8787', token: 'synthetic-backup-token',
      }),
    });
  }, result.firstScope);
  await freshPage.locator('[data-view="config"]').click();
  await freshPage.locator('#backup-restore-source').selectOption('cloudflare');
  await freshPage.getByRole('button', { name: 'Restaurar com prévia' }).click();
  await expect(freshPage.locator('#modal-prompt-title')).toHaveText('Prévia do backup Cloudflare');
  const downloadButton = freshPage.locator('#modal-prompt-save');
  await expect(downloadButton).toHaveText('Baixar JSON verificado', { timeout: 3000 });
  await expect(downloadButton).toBeVisible({ timeout: 3000 });
  const pendingDownload = freshPage.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await downloadButton.click({ timeout: 5000 });
  await expect(freshPage.getByText('Download do JSON solicitado.', { exact: true })).toBeVisible();
  const download = await pendingDownload;
  expect(download).not.toBeNull();
  expect(await download.failure()).toBeNull();
  const downloaded = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(downloaded.backupId).toBe(discovery.backupId);
  expect(downloaded.data.eventos).toHaveLength(1);
  await freshContext.close();
  delete result.firstScope;
  result.discovery = discovery;

  expect(result.discovery.restoredId).toBe(result.discovery.backupId);
  expect(result.discovery.backupId, JSON.stringify({
    firstId: result.firstId,
    secondId: result.secondId,
    firstScope: result.firstScope,
    discovery,
  })).toEqual(expect.any(String));
  expect(result.discovery.backupIds).toEqual(expect.arrayContaining([result.firstId, result.secondId]));

  expect(result).toEqual({
    first: 'verified',
    second: 'verified',
    firstId: expect.any(String),
    secondId: expect.any(String),
    concurrentStates: ['verified', 'verified'],
    putCalls: 1,
    secondDevice: 'verified',
    distinctDevices: true,
    ownerB: 'device-b',
    unauthorized: 'error',
    limited: 'blocked',
    conflictStatus: 400,
    preservedHash: true,
    firstId: expect.any(String),
    discovery: {
      count: 2,
      backupId: expect.any(String),
      backupIds: expect.arrayContaining([result.firstId, result.secondId]),
      metadataOnly: ['backupId', 'contentHash', 'createdAt', 'scope'],
      scopeMatches: true,
      integrity: true,
      restoredId: expect.any(String),
      previewChanges: 1,
    },
    timeout: 'error',
  });
  await context.close();
});
