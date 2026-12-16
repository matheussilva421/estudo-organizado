import { beforeEach, expect, it, vi } from 'vitest';

const { legacyProbe, storeState } = vi.hoisted(() => ({
  legacyProbe: vi.fn(),
  storeState: {
    schemaVersion: 12,
    editais: [], eventos: [], habitos: {}, planejamento: null,
    config: {}, arquivo: [], revisoes: [], driveFileId: null,
  },
}));

vi.mock('../../src/js/store.js?v=8.37', () => ({
  state: storeState,
  getActiveV1Context: () => null,
  getLocalSyncStatus: vi.fn(),
  getPendingOperations: vi.fn(),
  listLocalConflicts: vi.fn(),
}));
vi.mock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => ({
  getFirestoreSyncStatus: legacyProbe,
}));
vi.mock('../../src/js/sync/firestore-outbox.js?v=8.37', () => ({
  getPendingFirestoreSnapshot: vi.fn(),
}));
vi.mock('../../src/js/cloud-sync.js?v=8.37', () => ({
  getSyncCreds: vi.fn(), getSyncConfig: vi.fn(),
}));

import { setSimpleStatusSnapshot } from '../../src/js/sync/simple/status-snapshot.js?v=8.37';
import { buildSyncDiagnostic } from '../../src/js/sync/sync-diagnostic.js?v=8.37';

const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];

function installSimpleRuntime() {
  const projection = {
    scope: { uid: 'private-uid', generation: 'private-generation' },
    baselineAvailable: true,
    baselineProof: true,
    pendingByKind: Object.fromEntries(KINDS.map(kind => [kind, false])),
    errorsByKind: Object.fromEntries(KINDS.map(kind => [kind, false])),
    cacheBaselineChecked: { editais: true },
    cacheBaselineMatches: { editais: true },
  };
  window.EstudoApp = {
    simpleAuthorityActive: true,
    simpleAdaptersReady: true,
    simpleRuntime: {
      session: {
        mode: 'simple',
        scope: { uid: 'private-uid', generation: 'private-generation', online: true },
      },
      repository: { getWriteRevision: () => 4 },
      projection,
      completeness: {
        complete: true, source: 'server', completeKinds: KINDS,
        missingKinds: [], pendingKinds: [], errorKinds: [],
      },
    },
  };
}

beforeEach(() => {
  legacyProbe.mockReset();
  legacyProbe.mockReturnValue({
    configured: true, projectId: 'app-de-estudos-14564',
    authDomain: 'estudo-organizado.example', signedIn: false, uid: null,
    enabled: false, mode: 'shadow', hasPendingWrites: false,
    conflict: null, lastError: null, lastPullAt: null, lastPushAt: null, remoteUpdatedAt: null,
  });
  Object.assign(storeState, {
    schemaVersion: 12,
    editais: [{ disciplinas: [{}, {}] }, { disciplinas: [{}] }],
    eventos: [{ id: 'ev-1' }, { id: 'ev-2' }, { id: 'ev-3' }],
    habitos: { leitura: [{}, {}], revisao: [{}] },
    planejamento: {
      tipo: 'reta_final', planId: 'rfplan_private_old',
      retaFinal: {
        nome: 'PRIVATE PLAN NAME',
        blocos: [
          { id: 'rf-1', status: 'concluido' },
          { id: 'rf-2', status: 'concluido' },
          { id: 'rf-3', status: 'pendente' },
        ],
      },
    },
    config: {
      globalSyncPaused: true,
      firestoreSync: { enabled: false, mode: 'shadow' },
      cfUrl: 'https://estudo-sync-api.matheussilva421.workers.dev/',
      cfToken: 'secret-token-value',
      cfSyncEnabled: false,
      lastManualSyncAt: '2026-12-14T10:00:00.000Z',
      lastManualSyncResults: { firestore: 'ok', summary: { overall: 'partial' } },
      localBackupAt: null,
      driveFileId: 'private-drive-file',
    },
    arquivo: [], revisoes: [], driveFileId: 'private-drive-file',
  });
  installSimpleRuntime();
  setSimpleStatusSnapshot({
    state: 'attention',
    label: 'Atenção necessária',
    detail: 'Há alterações em conflito. Revise os itens pendentes.',
    completeness: {
      complete: true, source: 'server', completeKinds: KINDS,
      missingKinds: [], pendingKinds: [], errorKinds: [],
    },
    lastServerConfirmedAt: '2026-12-16T10:20:00.000Z',
    recoveryDrafts: [
      {
        intentId: 'simple_old_1', action: 'remover-planejamento',
        createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        conflicts: [{ kind: 'retaFinalBlocos', docId: 'rf-old-1', path: '$record', reason: 'delete-vs-edit' }],
        conflictCount: 8,
        conflictReasons: [{ reason: 'delete-vs-edit', count: 8 }],
        conflictKinds: [{ kind: 'retaFinalBlocos', count: 8 }],
        changesCount: 121,
        changeSummary: [
          { kind: 'retaFinalBlocos', action: 'delete', count: 120 },
          { kind: 'meta', action: 'modify', count: 1 },
        ],
        affectedPlan: {
          planId: 'rfplan_private_old', name: 'Reta Antiga PRIVADA', tipo: 'reta_final',
          revision: 0, blockCount: 120, removedBlocks: 120, affectsCurrentPlan: false,
        },
        command: { private: 'PRIVATE' },
      },
      {
        intentId: 'simple_old_2', action: 'remover-planejamento',
        createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        conflicts: [{ kind: 'retaFinalBlocos', docId: 'rf-old-2', path: '$record', reason: 'delete-vs-edit' }],
        conflictCount: 8,
        conflictReasons: [{ reason: 'delete-vs-edit', count: 8 }],
        conflictKinds: [{ kind: 'retaFinalBlocos', count: 8 }],
        changesCount: 121,
        affectedPlan: {
          planId: 'rfplan_private_old', name: 'Reta Antiga PRIVADA', tipo: 'reta_final',
          revision: 0, blockCount: 120, removedBlocks: 120, affectsCurrentPlan: false,
        },
      },
    ],
    manualResult: {
      state: 'confirmed', detail: 'Dados atualizados na nuvem.',
      observedAt: '2026-12-16T10:21:00.000Z',
    },
    result: null,
  });
});

it('reports the active Simple runtime with sanitized drafts and historical legacy fields', async () => {
  const log = await buildSyncDiagnostic();

  expect(log.authority).toEqual({
    active: 'simple', legacyWriterActive: false, adaptersReady: true,
  });
  expect(log.simple).toMatchObject({
    engine: 'simple', version: log.appVersion, ready: true,
    state: 'atencao-necessaria', online: true, authenticated: true,
    completeness: {
      complete: true, source: 'server', missingKinds: [], pendingKinds: [], errorKinds: [],
    },
    cache: {
      source: 'server', baselineAvailable: true, baselineProof: true,
      baselineCheckedKinds: ['editais'], baselineMatchedKinds: ['editais'],
    },
    pendingWrites: { pending: false, pendingKinds: [], writeRevision: 4 },
    recoveryDrafts: {
      count: 2,
      types: [{ action: 'remover-planejamento', count: 2 }],
    },
    conflicts: {
      count: 2, draftCount: 2,
      kinds: [{ kind: 'retaFinalBlocos', count: 16 }],
      reasons: [{ reason: 'delete-vs-edit', count: 16 }],
    },
    lastConfirmation: {
      confirmed: false, serverSource: 'server', at: '2026-12-16T10:20:00.000Z',
    },
    manualResult: { status: 'confirmed', detail: 'Dados atualizados na nuvem.' },
    errors: { projectionKinds: [], observed: [] },
  });
  expect(log.simple.generationHash).toMatch(/^(?:[a-f0-9]{64}|fnv1a-[a-f0-9]{8})$/);
  expect(log.simple.generationHash).not.toBe('private-generation');
  expect(log.simple.recoveryDrafts.items[0]).toMatchObject({
    action: 'remover-planejamento',
    confirmationState: 'unconfirmed',
    conflictCount: 8,
    changesCount: 121,
    changeSummary: [
      { kind: 'retaFinalBlocos', action: 'delete', count: 120 },
      { kind: 'meta', action: 'modify', count: 1 },
    ],
    affectedPlan: {
      tipo: 'reta_final', revision: 0, blockCount: 120,
      removedBlocks: 120, affectsCurrentPlan: false,
    },
  });
  expect(typeof log.simple.recoveryDrafts.items[0].ageMs).toBe('number');
  expect(log.simple.recoveryDrafts.items[0].ageMs).toBeGreaterThanOrEqual(60 * 60 * 1000 - 1000);
  expect(log.localState).toMatchObject({
    eventCount: 3, editalCount: 2, disciplineCount: 3, habitCount: 3,
    retaFinalBlockCount: 3, completedRetaFinalBlockCount: 2, pendingRetaFinalBlockCount: 1,
  });
  expect(log.legacy).toMatchObject({
    active: false,
    config: {
      globalSyncPaused: true, firestoreSyncEnabled: false, firestoreSyncMode: 'shadow',
    },
    firestore: { configured: true, signedIn: false, enabled: false, mode: 'shadow' },
    cloudflare: { configured: true, tokenSaved: true, enabled: false },
    drive: { hasFileId: true },
  });
  expect(log.serviceWorker).toBeTruthy();
  expect(legacyProbe).toHaveBeenCalledTimes(1);

  const serialized = JSON.stringify(log);
  for (const privateValue of [
    'private-uid', 'private-generation', 'PRIVATE', 'secret-token-value',
    'private-drive-file', 'rfplan_private_old', 'Reta Antiga PRIVADA', 'simple_old_1',
  ]) {
    expect(serialized).not.toContain(privateValue);
  }
});

it('keeps Simple synced and manual confirmation green while legacy config stays disabled', async () => {
  setSimpleStatusSnapshot({
    state: 'synced', label: 'Tudo sincronizado', detail: 'Dados atualizados na nuvem',
    completeness: {
      complete: true, source: 'server', completeKinds: KINDS,
      missingKinds: [], pendingKinds: [], errorKinds: [],
    },
    lastServerConfirmedAt: '2026-12-16T11:00:00.000Z',
    recoveryDrafts: [],
    manualResult: { state: 'confirmed', detail: 'Dados atualizados na nuvem.' },
    result: null,
  });
  const log = await buildSyncDiagnostic();

  expect(log.simple).toMatchObject({
    state: 'sincronizado',
    conflicts: { count: 0, draftCount: 0, kinds: [], reasons: [] },
    recoveryDrafts: { count: 0, types: [], items: [] },
    lastConfirmation: { confirmed: true, serverSource: 'server', at: '2026-12-16T11:00:00.000Z' },
  });
  expect(log.legacy).toMatchObject({
    active: false,
    config: { globalSyncPaused: true, firestoreSyncEnabled: false, firestoreSyncMode: 'shadow' },
  });
});
