import { describe, expect, it, vi } from 'vitest';
import { createBaseState } from '../helpers/state-builders.js';
import {
  buildLegacyReturnPlan,
  preserveLegacyReturn,
  recoveryCommandFor,
} from '../../src/js/sync/simple/legacy-recovery.js';

const uid = 'legacy-return-user';
const generation = 'simple-generation';
const legacyGeneration = 'legacy-generation';
const eventId = 'ev-late';

function event(overrides = {}) {
  return {
    id: eventId,
    titulo: 'Original',
    data: '2026-12-09',
    status: 'agendado',
    tempoAcumulado: 0,
    notas: 'base',
    ...overrides,
  };
}

function operation(overrides = {}) {
  const base = event();
  const local = event({ titulo: 'Editado A' });
  return {
    opId: 'legacy-op-1',
    uid,
    generationId: legacyGeneration,
    entityKey: `evento:${eventId}`,
    entityType: 'evento',
    entityId: eventId,
    collection: 'eventos',
    path: ['eventos', 0],
    baseRevision: 1,
    revision: 2,
    action: 'upsert',
    baseRecord: { key: `evento:${eventId}`, entityType: 'evento', entityId: eventId,
      path: ['eventos', 0], data: base },
    data: local,
    status: 'pending',
    sequence: 1,
    createdAt: '2026-12-09T12:00:00.000Z',
    updatedAt: '2026-12-09T12:00:00.000Z',
    ...overrides,
  };
}

function stateWith(localEvent = event({ titulo: 'Editado A' })) {
  return createBaseState({ schemaVersion: 12, eventos: [localEvent] });
}

function plan({ operations = [operation()], conflicts = [], legacyState = stateWith(),
  remote = { eventos: { [eventId]: event({ notas: 'Editado B' }) } } } = {}) {
  return buildLegacyReturnPlan({
    uid,
    generation,
    legacyGeneration,
    legacyState,
    operations,
    conflicts,
    remoteRecords: remote,
  });
}

describe('legacy return recovery', () => {
  it('applies only the changed field and preserves independent remote changes', () => {
    const result = plan();
    expect(result.available).toBe(true);
    expect(result.intents[0]).toMatchObject({
      status: 'recoverable',
      reason: 'legacy-patch',
      pendingWrites: [{ action: 'patch', kind: 'eventos', docId: eventId,
        changes: { titulo: 'Editado A' } }],
      pendingPreconditions: [{ kind: 'eventos', docId: eventId,
        expected: expect.objectContaining({ notas: 'Editado B', titulo: 'Original' }),
        paths: ['titulo'] }],
    });
    expect(result.intents[0].pendingWrites[0].changes).not.toHaveProperty('notas');
  });

  it('preserves a material same-field conflict without a write', () => {
    const result = plan({
      remote: { eventos: { [eventId]: event({ titulo: 'Editado B' }) } },
    });
    expect(result.intents[0]).toMatchObject({
      status: 'conflict',
      pendingWrites: [],
      conflicts: [expect.objectContaining({ reason: 'same-field-edit', path: 'titulo',
        base: 'Original', local: 'Editado A', remote: 'Editado B' })],
    });
  });

  it('does not resurrect a document deleted by the other client', () => {
    const result = plan({ remote: { eventos: {} } });
    expect(result.intents[0]).toMatchObject({
      status: 'conflict',
      reason: 'delete-vs-stale-edit',
      pendingWrites: [],
    });
  });

  it('does not delete a document that exists remotely when the legacy base is absent', () => {
    const result = buildLegacyReturnPlan({
      uid, generation, legacyGeneration,
      legacyState: createBaseState({ schemaVersion: 12, eventos: [] }),
      operations: [operation({ action: 'delete', baseRevision: 1 })],
      remoteRecords: { eventos: { [eventId]: event() } },
    });
    expect(result.intents[0]).toMatchObject({
      status: 'conflict', reason: 'delete-vs-existing', pendingWrites: [],
    });
  });

  it('creates a new offline record with a null precondition', () => {
    const result = buildLegacyReturnPlan({
      uid, generation, legacyGeneration,
      legacyState: stateWith(event({ titulo: 'Criado A' })),
      operations: [operation({ baseRevision: 0, baseRecord: null })],
      remoteRecords: { eventos: {} },
    });
    expect(result.intents[0]).toMatchObject({
      status: 'recoverable', reason: 'legacy-create',
      pendingWrites: [{ action: 'create', kind: 'eventos', docId: eventId,
        data: expect.objectContaining({ titulo: 'Criado A' }) }],
      pendingPreconditions: [{ kind: 'eventos', docId: eventId, expected: null, paths: null }],
    });
  });

  it('treats an unacknowledged in-flight write conservatively', () => {
    const result = plan({ operations: [operation({ status: 'in-flight' })] });
    expect(result.intents[0]).toMatchObject({ status: 'conflict', reason: 'ambiguous-ack',
      pendingWrites: [] });
  });

  it('never turns a legacy conflict operation into a blind patch', () => {
    const result = plan({ operations: [operation({ status: 'conflict' })] });
    expect(result.intents[0]).toMatchObject({ status: 'conflict', reason: 'legacy-conflict',
      pendingWrites: [] });
  });

  it('keeps a legacy conflict record as material evidence', () => {
    const result = plan({ operations: [], conflicts: [{
      uid, generationId: legacyGeneration, entityKey: `evento:${eventId}`, entityId: eventId,
      collection: 'eventos', entityType: 'evento', status: 'open',
      localVersion: { record: event({ titulo: 'Local' }) },
      remoteVersion: { record: event({ titulo: 'Remoto' }) },
    }] });
    expect(result.intents[0]).toMatchObject({
      status: 'conflict', reason: 'legacy-conflict', pendingWrites: [],
    });
  });

  it('skips an already-equivalent write and remains deterministic', () => {
    const local = event();
    const result = plan({ legacyState: stateWith(local),
      remote: { eventos: { [eventId]: local } } });
    expect(result.available).toBe(false);
    expect(result.summary.alreadyApplied).toBe(1);
    const again = plan({ legacyState: stateWith(local),
      remote: { eventos: { [eventId]: local } } });
    expect(again.summary).toEqual(result.summary);
  });

  it('builds a recovery command without claiming a blind write', () => {
    const item = plan().intents[0];
    const command = recoveryCommandFor(item);
    expect(command).toMatchObject({
      action: 'legacy-return', writes: [],
      recoveryDraft: { action: 'legacy-return', legacyGeneration,
        pendingWrites: [{ action: 'patch', kind: 'eventos', docId: eventId }] },
    });
  });

  it('preserves each legacy intent once without replaying it', async () => {
    const result = plan();
    const repository = {
      listRecoveryDrafts: vi.fn(async () => []),
      preserveConflict: vi.fn(async command => ({ status: 'conflict', intentId: command.intentId })),
    };
    const first = await preserveLegacyReturn({ repository, plan: result });
    expect(first.preserved).toBe(1);
    expect(repository.preserveConflict).toHaveBeenCalledTimes(1);
    repository.listRecoveryDrafts.mockResolvedValue([{ intentId: result.intents[0].intentId }]);
    const second = await preserveLegacyReturn({ repository, plan: result });
    expect(second.preserved).toBe(0);
    expect(repository.preserveConflict).toHaveBeenCalledTimes(1);
  });
});
