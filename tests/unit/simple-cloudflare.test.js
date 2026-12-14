import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBaseState, createEdital } from '../helpers/state-builders.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { createProjection, applyDelta } from '../../src/js/sync/simple/projection.js';
import { createSimpleManualCloudflareAdapter, syncCloudflareNow } from '../../src/js/sync/simple/cloudflare.js';

const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];
const baseScope = { uid: 'uid-a', generation: 'generation-a', epoch: 1 };

function fixture(scope = baseScope, recovery = createBaseState({ schemaVersion: 12 })) {
  const records = normalizeStateRecords(recovery);
  let projection = createProjection({ scope, expectedKinds: KINDS });
  for (const kind of KINDS) {
    projection = applyDelta(projection, {
      uid: scope.uid,
      generation: scope.generation,
      kind,
      changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
      metadata: { fromCache: false, hasPendingWrites: false },
    }).projection;
  }
  return { scope, projection, recovery };
}

function fakeTransport(overrides = {}) {
  const snapshots = new Map();
  const transport = {
    capabilities: { immutableSnapshots: true },
    putSnapshot: vi.fn(async envelope => {
      const existing = snapshots.get(envelope.backupId);
      if (existing && existing.contentHash !== envelope.contentHash) {
        return { accepted: false, status: 409 };
      }
      if (!existing) snapshots.set(envelope.backupId, structuredClone(envelope));
      return { accepted: true, backupId: envelope.backupId, contentHash: envelope.contentHash };
    }),
    getSnapshot: vi.fn(async backupId => {
      return structuredClone(snapshots.get(backupId) || null);
    }),
    snapshots,
    ...overrides,
  };
  return transport;
}

afterEach(() => vi.restoreAllMocks());

describe('manual independent Cloudflare snapshots', () => {
  it('reads the newest verified backup for this account and generation, across sessions', async () => {
    const { scope, projection, recovery } = fixture();
    const transport = fakeTransport();
    const uploaded = await syncCloudflareNow({ scope, projection, recovery, transport });
    const saved = transport.snapshots.get(uploaded.backupId);
    transport.listSnapshots = vi.fn(async () => [{
      backupId: saved.backupId, scope: saved.scope, contentHash: saved.contentHash, createdAt: saved.createdAt,
    }]);
    const adapter = createSimpleManualCloudflareAdapter({
      session: { mode: 'simple', scope: { ...scope, epoch: 2 } }, projection, transport,
    });

    await expect(adapter.readLatestBackup()).resolves.toEqual(saved);
    expect(transport.listSnapshots).toHaveBeenCalledWith({ ...scope, epoch: 2 }, expect.anything());
    expect(transport.putSnapshot).toHaveBeenCalledOnce();

    saved.data.eventos.push({ id: 'tampered' });
    await expect(adapter.readLatestBackup()).rejects.toThrow(/integrity/i);
  });

  it('preserves habits and root data stored under encoded Firestore IDs', async () => {
    const habit = { id: 'habit-1', data: '2026-12-14' };
    const archived = { id: 'archived-1', titulo: 'Sessão arquivada' };
    const review = { id: 'review-1', data: '2026-12-14' };
    const { scope, projection } = fixture(baseScope, createBaseState({
      schemaVersion: 12, habitos: { questoes: [habit] }, arquivo: [archived], revisoes: [review],
    }));
    projection.data.habitos['questoes%3Ahabit-1'] = projection.data.habitos['questoes:habit-1'];
    delete projection.data.habitos['questoes:habit-1'];
    projection.data.meta['%24root'] = projection.data.meta.$root;
    delete projection.data.meta.$root;

    const transport = fakeTransport();
    const result = await syncCloudflareNow({ scope, projection, transport, fromProjection: true });

    expect(result.state).toBe('verified');
    const { data } = transport.snapshots.get(result.backupId);
    expect(data.habitos.questoes).toEqual([habit]);
    expect(data.arquivo).toEqual([archived]);
    expect(data.revisoes).toEqual([review]);
    expect(projection.data.habitos).toHaveProperty('questoes%3Ahabit-1');
    expect(projection.data.meta).toHaveProperty('%24root');
  });

  it('refuses conflicting encoded and plain document IDs before contacting Cloudflare', async () => {
    const { scope, projection } = fixture();
    projection.data.meta['%24root'] = { revisoes: [{ id: 'different' }], arquivo: [] };
    const transport = fakeTransport();

    const result = await syncCloudflareNow({ scope, projection, transport, fromProjection: true });

    expect(result.state).toBe('blocked');
    expect(transport.getSnapshot).not.toHaveBeenCalled();
    expect(transport.putSnapshot).not.toHaveBeenCalled();
  });

  it('preserves migrated automatic events in a backup built directly from the confirmed projection', async () => {
    const { scope, projection } = fixture();
    delete projection.data.meta.ciclo;
    projection.data.meta.config.entityTombstones = [null, null];
    Object.assign(projection.data.meta.$root, {
      schemaVersion: 12, eventos: [null], editais: [], syncTombstones: [null],
      habitos: { leitura: [] }, planejamento: null, config: null,
    });
    projection.data.tombstones.deleted = { id: 'deleted', col: 'eventos' };
    projection.data.eventos.migrated = {
      id: 'migrated', titulo: 'Histórico migrado', status: 'estudei',
      data: '2026-12-07', isAutoGenerated: true, tempoAcumulado: 90,
    };
    const transport = fakeTransport();
    const result = await syncCloudflareNow({ scope, projection, transport, fromProjection: true });
    expect(result.state).toBe('verified');
    expect(transport.snapshots.get(result.backupId).data.eventos).toEqual([projection.data.eventos.migrated]);
    expect(transport.snapshots.get(result.backupId).data.config.entityTombstones).toEqual([null, null]);
    expect(transport.snapshots.get(result.backupId).data.syncTombstones).toEqual([{ id: 'deleted', col: 'eventos' }]);
  });

  it('backs up the active Reta Final agenda while preserving study history and the Firestore projection', async () => {
    const nextDate = '2099-12-14';
    const manual = { id: 'manual', status: 'agendado', data: nextDate };
    const { scope, projection } = fixture(baseScope, createBaseState({
      schemaVersion: 12, eventos: [manual],
      planejamento: { ativo: true, tipo: 'reta_final', planId: 'active-plan', retaFinal: {
        blocos: [{ id: 'active-block', data: nextDate, minutos: 100, status: 'pendente' }],
      } },
    }));
    const old = { id: 'old-auto', status: 'agendado', data: nextDate, rfBlocoId: 'old-block',
      isAutoGenerated: true, tempoAcumulado: 0, notas: 'Importada', rfNotasAutomaticas: 'Importada' };
    const history = { ...old, id: 'studied', status: 'estudei', tempoAcumulado: 250 };
    const timer = { ...old, id: 'timed', tempoAcumulado: 23 };
    const annotated = { ...old, id: 'annotated', notas: 'Anotação pessoal' };
    Object.assign(projection.data.eventos, { [old.id]: old, [history.id]: history,
      [timer.id]: timer, [annotated.id]: annotated });
    const before = structuredClone(projection.data);
    const transport = fakeTransport();

    const result = await syncCloudflareNow({ scope, projection, transport, fromProjection: true });

    expect(result.state).toBe('verified');
    const { data } = transport.snapshots.get(result.backupId);
    expect(data.eventos).toHaveLength(5);
    expect(data.eventos).toEqual(expect.arrayContaining([manual, history, timer, annotated,
      expect.objectContaining({ rfBlocoId: 'active-block', data: nextDate, duracao: 100,
        isAutoGenerated: true, status: 'agendado' }),
    ]));
    expect(data.eventos.some(event => event.id === 'old-auto')).toBe(false);
    expect(projection.data).toEqual(before);
  });
  it('two_devices_distinct_immutable_backups', async () => {
    const first = fixture(baseScope);
    const second = fixture({ uid: 'uid-b', generation: 'generation-b', epoch: 4 });
    const transport = fakeTransport();

    const a = await syncCloudflareNow({ ...first, transport });
    const b = await syncCloudflareNow({ ...second, transport });

    expect(a.state).toBe('verified');
    expect(b.state).toBe('verified');
    expect(a.backupId).not.toBe(b.backupId);
    expect(transport.snapshots.size).toBe(2);
    expect([...transport.snapshots.values()].map(item => item.scope.uid).sort()).toEqual(['uid-a', 'uid-b']);
  });

  it('requires_explicit_immutable_transport_capability', async () => {
    const transport = fakeTransport();
    transport.capabilities.immutableSnapshots = false;
    const result = await syncCloudflareNow({ ...fixture(), transport });
    expect(result.state).toBe('blocked');
    expect(result.detail).toMatch(/JSON/);
    expect(transport.putSnapshot).not.toHaveBeenCalled();
  });

  it('eventual_read_not_false_success', async () => {
    const transport = fakeTransport({ getSnapshot: vi.fn(async () => null) });
    const result = await syncCloudflareNow({ ...fixture(), transport });
    expect(result.state).toBe('uploaded_unverified');
    expect(result.detail).toMatch(/leitura|verifica|diverg/i);
  });

  it('divergent_remote_preserved', async () => {
    let uploaded;
    let reads = 0;
    const transport = fakeTransport({
      putSnapshot: vi.fn(async envelope => {
        uploaded = structuredClone(envelope);
        return { accepted: true, backupId: envelope.backupId, contentHash: envelope.contentHash };
      }),
      getSnapshot: vi.fn(async () => {
        reads += 1;
        return reads === 1 ? null : { format: 'estudo-organizado.backup', backupId: 'older-snapshot' };
      }),
    });
    const result = await syncCloudflareNow({ ...fixture(), transport });
    expect(result.state).toBe('uploaded_unverified');
    expect(result.detail).toMatch(/diverg/i);
    expect(transport.putSnapshot).toHaveBeenCalledTimes(1);
    expect(uploaded.backupId).toBe(result.backupId);
  });

  it('partial_refused', async () => {
    const partial = createProjection({ scope: baseScope, expectedKinds: KINDS });
    const transport = fakeTransport();
    const result = await syncCloudflareNow({
      ...fixture(), projection: partial, transport,
    });
    expect(result.state).toBe('blocked');
    expect(transport.putSnapshot).not.toHaveBeenCalled();
  });

  it('double_click_dedup', async () => {
    let release;
    const transport = fakeTransport({
      putSnapshot: vi.fn(() => new Promise(resolve => { release = resolve; })),
    });
    const input = { ...fixture(), transport };
    const first = syncCloudflareNow(input);
    const second = syncCloudflareNow(input);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(transport.putSnapshot).toHaveBeenCalledTimes(1);
    release({ accepted: true, backupId: transport.putSnapshot.mock.calls[0][0].backupId,
      contentHash: transport.putSnapshot.mock.calls[0][0].contentHash });
    expect(await first).toEqual(await second);
  });

  it('newer_snapshot_during_flight_uploads_after_previous', async () => {
    let releaseFirst;
    let calls = 0;
    const transport = fakeTransport({
      putSnapshot: vi.fn(envelope => {
        calls += 1;
        if (calls === 1) {
          return new Promise(resolve => {
            releaseFirst = () => {
              transport.snapshots.set(envelope.backupId, structuredClone(envelope));
              resolve({
                accepted: true,
                backupId: envelope.backupId,
                contentHash: envelope.contentHash,
              });
            };
          });
        }
        transport.snapshots.set(envelope.backupId, structuredClone(envelope));
        return Promise.resolve({
          accepted: true,
          backupId: envelope.backupId,
          contentHash: envelope.contentHash,
        });
      }),
    });
    const firstInput = fixture(baseScope);
    const secondState = createBaseState({
      schemaVersion: 12,
      eventos: [{ id: 'newer-event', titulo: 'Versão B' }],
    });
    const secondInput = fixture(baseScope, secondState);

    const first = syncCloudflareNow({ ...firstInput, transport });
    const second = syncCloudflareNow({ ...secondInput, transport });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(transport.putSnapshot).toHaveBeenCalledTimes(1);
    releaseFirst();
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(transport.putSnapshot).toHaveBeenCalledTimes(2);
    expect(firstResult.state).toBe('verified');
    expect(secondResult.state).toBe('verified');
    expect(secondResult.backupId).not.toBe(firstResult.backupId);
    expect([...transport.snapshots.values()]).toHaveLength(2);
  });

  it('incomplete_snapshot_with_same_data_is_not_deduplicated_as_complete', async () => {
    let releaseFirst;
    const transport = fakeTransport({
      putSnapshot: vi.fn(envelope => new Promise(resolve => {
        releaseFirst = () => {
          transport.snapshots.set(envelope.backupId, structuredClone(envelope));
          resolve({ accepted: true, backupId: envelope.backupId, contentHash: envelope.contentHash });
        };
      })),
    });
    const uniqueState = createBaseState({
      schemaVersion: 12,
      editais: [createEdital({ id: 'incomplete-case-edital', nome: 'Caso concorrente' })],
    });
    const complete = fixture(baseScope, uniqueState);
    const incompleteProjection = structuredClone(complete.projection);
    for (const kind of KINDS) incompleteProjection.serverSeen[kind] = false;
    const incomplete = { ...complete, projection: incompleteProjection };

    const first = syncCloudflareNow({ ...complete, transport });
    const second = syncCloudflareNow({ ...incomplete, transport });
    await vi.waitFor(() => expect(transport.putSnapshot).toHaveBeenCalledTimes(1));
    releaseFirst();
    const [completeResult, incompleteResult] = await Promise.all([first, second]);

    expect(completeResult.state).toBe('verified');
    expect(incompleteResult.state).toBe('blocked');
    expect(transport.putSnapshot).toHaveBeenCalledTimes(1);
  });

  it('401_429_no_retry_storm', async () => {
    for (const [status, expected] of [[401, 'error'], [429, 'blocked']]) {
      const putSnapshot = vi.fn(async () => ({ accepted: false, status }));
      const result = await syncCloudflareNow({ ...fixture(), transport: fakeTransport({ putSnapshot }) });
      expect(result.state).toBe(expected);
      expect(putSnapshot).toHaveBeenCalledTimes(1);
    }
  });

  it('401_429_during_verification_are_not_success', async () => {
    for (const [status, expected] of [[401, 'error'], [429, 'blocked']]) {
      const getSnapshot = vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ status });
      const result = await syncCloudflareNow({
        ...fixture(), transport: fakeTransport({ getSnapshot }),
      });
      expect(result.state).toBe(expected);
      expect(result.backupId).toBeTruthy();
      expect(getSnapshot).toHaveBeenCalledTimes(2);
    }
  });

  it('tampered_payload_rejected', async () => {
    const getSnapshot = vi.fn().mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ format: 'estudo-organizado.backup' });
    const transport = fakeTransport({ getSnapshot });
    const result = await syncCloudflareNow({ ...fixture(), transport });
    expect(result.state).toBe('uploaded_unverified');
    expect(result.detail).toMatch(/integridade|diverg/i);
  });

  it('no_restore_or_firestore_write_on_click', async () => {
    const restore = vi.fn();
    const firestoreWrite = vi.fn();
    const transport = fakeTransport();
    const result = await syncCloudflareNow({ ...fixture(), transport, restore, firestoreWrite });
    expect(result.state).toBe('verified');
    expect(restore).not.toHaveBeenCalled();
    expect(firestoreWrite).not.toHaveBeenCalled();
    expect(transport.putSnapshot).toHaveBeenCalledTimes(1);
  });

  it('no_secret_in_logs', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await syncCloudflareNow({
      ...fixture(),
      transport: fakeTransport({ putSnapshot: async () => { throw new Error('Bearer private-token'); } }),
    });
    expect(result.state).toBe('error');
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('different_content_yields_distinct_content_addressed_ids', async () => {
    const transport = fakeTransport();
    const original = fixture();
    const first = await syncCloudflareNow({ ...original, transport });
    const changedState = createBaseState({ schemaVersion: 12, eventos: [{ id: 'different', titulo: 'Outro' }] });
    const changed = fixture(baseScope, changedState);
    const second = await syncCloudflareNow({ ...changed, transport });
    expect(first.state).toBe('verified');
    expect(second.state).toBe('verified');
    expect(first.backupId).not.toBe(second.backupId);
    expect(transport.snapshots.has(first.backupId)).toBe(true);
    expect(transport.snapshots.has(second.backupId)).toBe(true);
    expect(transport.snapshots.get(first.backupId).data.eventos).toEqual([]);
  });
});
