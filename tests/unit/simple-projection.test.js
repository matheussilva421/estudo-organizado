// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  applyDelta,
  captureConsistentState,
  createProjection,
  getCompleteness,
  toViewState,
} from '../../src/js/sync/simple/projection.js';

const scope = { uid: 'user-a', generation: 'generation-1' };
const expectedKinds = ['eventos', 'editais'];

function delta(kind, changes = [], metadata = { fromCache: false, hasPendingWrites: false }, extra = {}) {
  return { ...scope, kind, changes, metadata, ...extra };
}

function baseline(data = {
  eventos: { 'event-1': { id: 'event-1', title: 'Estudando' } },
  editais: { 'edital-1': { id: 'edital-1', title: 'Edital' } },
}) {
  return { complete: true, data };
}

describe('simple sync projection', () => {
  it('cache_cold_unknown_does_not_delete', () => {
    const projection = createProjection({ scope, expectedKinds, baseline: baseline() });

    const result = applyDelta(projection, delta('eventos', [
      { type: 'removed', id: 'event-1' },
    ], {
      fromCache: null,
      hasPendingWrites: false,
    }));

    expect(result.projection.data.eventos).toEqual({
      'event-1': { id: 'event-1', title: 'Estudando' },
    });
    expect(result.completeness.complete).toBe(false);
    expect(result.completeness.source).toBe('unknown');
    expect(toViewState(result.projection, { eventos: [{ id: 'event-1' }] }).eventos)
      .toEqual([{ id: 'event-1' }]);
  });

  it('partial_snapshot_cannot_claim_complete', () => {
    let projection = createProjection({ scope, expectedKinds });
    projection = applyDelta(projection, delta('eventos', [
      { type: 'added', id: 'event-1', data: { id: 'event-1' } },
    ])).projection;

    expect(getCompleteness(projection)).toMatchObject({
      complete: false,
      missingKinds: ['editais'],
    });
  });

  it('metadata_only_delta_no_domain_change', () => {
    const projection = createProjection({ scope, expectedKinds });
    const first = applyDelta(projection, delta('eventos', [
      { type: 'added', id: 'event-1', data: { id: 'event-1', title: 'Antes' } },
    ]));
    const metadataOnly = applyDelta(first.projection, delta('eventos', [], {
      fromCache: false,
      hasPendingWrites: false,
    }));

    expect(metadataOnly.changedKinds).toEqual([]);
    expect(metadataOnly.projection.data.eventos).toBe(first.projection.data.eventos);
    expect(metadataOnly.completeness.complete).toBe(false);
  });

  it('removed_record_updates_only_its_kind', () => {
    let projection = createProjection({ scope, expectedKinds });
    projection = applyDelta(projection, delta('eventos', [
      { type: 'added', id: 'event-1', data: { id: 'event-1' } },
    ])).projection;
    projection = applyDelta(projection, delta('editais', [
      { type: 'added', id: 'edital-1', data: { id: 'edital-1' } },
    ])).projection;

    const result = applyDelta(projection, delta('eventos', [
      { type: 'removed', id: 'event-1' },
    ]));

    expect(result.changedKinds).toEqual(['eventos']);
    expect(result.projection.data.eventos).toEqual({});
    expect(result.projection.data.editais).toEqual({ 'edital-1': { id: 'edital-1' } });
  });

  it('duplicate_delta_noop', () => {
    const projection = createProjection({ scope, expectedKinds });
    const addition = delta('eventos', [
      { type: 'added', id: 'event-1', data: { id: 'event-1', title: 'Igual' } },
    ]);
    const first = applyDelta(projection, addition);
    const duplicate = applyDelta(first.projection, addition);

    expect(duplicate.projection).toBe(first.projection);
    expect(duplicate.changedKinds).toEqual([]);
  });

  it('baseline_eviction_invalidates_complete', () => {
    let projection = createProjection({ scope, expectedKinds, baseline: baseline() });
    projection = applyDelta(projection, delta('eventos', [
      { type: 'added', id: 'event-1', data: { id: 'event-1', title: 'Estudando' } },
    ], { fromCache: true, hasPendingWrites: false })).projection;
    projection = applyDelta(projection, delta('editais', [
      { type: 'added', id: 'edital-1', data: { id: 'edital-1', title: 'Edital' } },
    ], { fromCache: true, hasPendingWrites: false })).projection;
    expect(getCompleteness(projection).complete).toBe(true);

    const result = applyDelta(projection, delta('eventos', [
      { type: 'removed', id: 'event-1' },
    ], { fromCache: true, hasPendingWrites: false }));

    expect(result.completeness.complete).toBe(false);
    expect(result.completeness.source).not.toBe('offline-baseline');
    expect(result.projection.data.eventos).toEqual({});
  });

  it('two_uids_no_shared_projection', () => {
    const first = createProjection({ scope, expectedKinds });
    const second = createProjection({
      scope: { uid: 'user-b', generation: 'generation-1' },
      expectedKinds,
    });
    const result = applyDelta(first, delta('eventos', [
      { type: 'added', id: 'private-a', data: { id: 'private-a' } },
    ]));

    expect(second.data.eventos).toEqual({});
    expect(result.projection).not.toBe(second);
    expect(second.scope.uid).toBe('user-b');
  });

  it('capture_refuses_unknown_completeness', () => {
    const projection = createProjection({ scope, expectedKinds });

    expect(() => captureConsistentState(projection)).toThrow(/complete|completude/i);
  });

  it('error_then_unknown_metadata_keeps_capture_blocked_until_server_recovery', () => {
    let projection = createProjection({ scope, expectedKinds });
    projection = applyDelta(projection, delta('eventos', [], {
      fromCache: false,
      hasPendingWrites: false,
    })).projection;
    projection = applyDelta(projection, delta('editais', [], {
      fromCache: false,
      hasPendingWrites: false,
    })).projection;
    expect(getCompleteness(projection).complete).toBe(true);

    projection = applyDelta(projection, delta('eventos', [], null, {
      error: new Error('listener disconnected'),
    })).projection;
    const unknown = applyDelta(projection, delta('eventos', [], {
      fromCache: null,
      hasPendingWrites: false,
    }));

    expect(unknown.completeness.complete).toBe(false);
    expect(() => captureConsistentState(unknown.projection)).toThrow(/complete|completude/i);

    projection = applyDelta(unknown.projection, delta('eventos', [], {
      fromCache: false,
      hasPendingWrites: false,
    })).projection;
    expect(getCompleteness(projection).complete).toBe(false);
    projection = applyDelta(projection, delta('editais', [], {
      fromCache: false,
      hasPendingWrites: false,
    })).projection;
    expect(getCompleteness(projection).complete).toBe(true);
    expect(captureConsistentState(projection).completeness.source).toBe('server');
  });

  it('adapter_preserves_local_ui_and_operational_state_without_mutation', () => {
    const projection = createProjection({
      scope,
      expectedKinds: ['eventos'],
      baseline: { complete: true, data: { eventos: { 'event-1': { id: 'event-1' } } } },
    });
    const localUiState = Object.freeze({
      eventos: Object.freeze([{ id: 'local-event' }]),
      config: Object.freeze({ visualizacao: 'semana' }),
      cronoLivre: Object.freeze({ _timerStart: 123, tempoAcumulado: 60 }),
      revisoes: Object.freeze([{ id: 'derived-local' }]),
    });
    const frozenProjection = Object.freeze(projection);

    const adapted = toViewState(frozenProjection, localUiState);

    expect(adapted).toEqual(localUiState);
    expect(adapted).not.toBe(localUiState);
    expect(projection.data.eventos).toEqual({ 'event-1': { id: 'event-1' } });
  });
});
