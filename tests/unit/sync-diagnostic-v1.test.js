import { expect, it, vi } from 'vitest';

const { legacyProbe } = vi.hoisted(() => ({ legacyProbe: vi.fn(() => ({ uid: 'private-uid' })) }));
vi.mock('../../src/js/store.js?v=8.37', () => ({
  state: {
    config: { cfUrl: 'https://private.invalid' },
    driveFileId: 'private-drive',
    planejamento: { tipo: 'reta_final', retaFinal: { blocos: [{ id: 'private-block' }] } },
    eventos: [{ id: 'private-event', rfBlocoId: 'private-block' }],
  },
  getActiveV1Context: () => ({ uid: 'private-uid', generationId: 'private-generation' }),
  getLocalSyncStatus: async () => ({ pending: 2, retry: 1, conflicts: 0, acked: 8 }),
  getPendingOperations: async () => [{
    createdAt: '2026-12-01T00:00:00Z', nextAttemptAt: '2026-12-04T00:00:00Z', data: 'private-payload',
  }],
  listLocalConflicts: async () => [
    { collection: 'eventos', reason: 'tombstone', entityId: 'private-event', status: 'open',
      base: 1, localVersion: { deleted: true } },
    { collection: 'eventos', reason: 'tombstone', status: 'open', entityId: 'private-other-event',
      base: 1, localVersion: { deleted: false } },
    { collection: 'eventos', reason: 'tombstone', status: 'resolved' },
    { collection: 'private-collection', reason: 'private-reason', status: 'open' },
  ],
}));
vi.mock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => ({
  getFirestoreSyncStatus: legacyProbe,
}));
vi.mock('../../src/js/sync/firestore-outbox.js?v=8.37', () => ({
  getPendingFirestoreSnapshot: vi.fn(),
}));
vi.mock('../../src/js/cloud-sync.js?v=8.37', () => ({ getSyncCreds: vi.fn(), getSyncConfig: vi.fn() }));

it('exports V1 queue counters without identifiers or payloads', async () => {
  const { buildSyncDiagnostic } = await import('../../src/js/sync/sync-diagnostic.js');
  const until = Date.now() + 60000;
  const key = 'v1-sync-rate-limit:["private-uid","private-generation"]';
  localStorage.setItem(key, JSON.stringify({ attempts: 2, until, private: 'private-payload' }));
  let log;
  try {
    log = await buildSyncDiagnostic();
  } finally {
    localStorage.removeItem(key);
  }
  expect(log).toMatchObject({ firestore: {
    mode: 'v1',
    localQueue: { pending: 2, retry: 1, conflicts: 0, acked: 8 },
    conflictGroups: [
      { collection: 'eventos', reason: 'tombstone', action: 'delete', activePlan: 'present', count: 1 },
      { collection: 'eventos', reason: 'tombstone', action: 'update', activePlan: 'absent', count: 1 },
      { collection: 'other', reason: 'other', action: 'unknown', activePlan: 'unknown', count: 1 },
    ],
    persistedRateLimit: { reason: 'V1_REMOTE_RATE_LIMITED', attempts: 2, retryAt: new Date(until).toISOString() },
  } });
  expect(JSON.stringify(log)).not.toContain('private-');
  expect(legacyProbe).not.toHaveBeenCalled();
});
