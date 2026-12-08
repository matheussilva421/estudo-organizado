// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createBaseState, createEdital, createEvento } from '../helpers/state-builders.js';
import { convertLegacy, planRollback, verifySemanticEquivalence } from '../../src/js/sync/simple/migration.js';

const scope = { uid: 'migration-user', generation: 'migration-generation' };

function stateWithRecords() {
  return createBaseState({
    schemaVersion: 12,
    editais: [createEdital({ id: 'legacy-edital', nome: 'Legado' })],
    eventos: [createEvento({ id: 'legacy-event', titulo: 'Sessão antiga' })],
    syncTombstones: [],
  });
}

function input(state = stateWithRecords(), overrides = {}) {
  return {
    scope,
    localSnapshots: [{ state, complete: true }],
    remoteRecords: null,
    receipts: [],
    conflicts: [],
    ...overrides,
  };
}

describe('simple migration', () => {
  it('conversion_preserves_all_business_fields_and_ids', () => {
    const result = convertLegacy(input());
    expect(result.records.editais).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityId: 'legacy-edital', data: expect.objectContaining({ nome: 'Legado' }) }),
    ]));
    expect(result.records.eventos).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityId: 'legacy-event', data: expect.objectContaining({ titulo: 'Sessão antiga' }) }),
    ]));
    expect(result.manifest.complete).toBe(true);
  });

  it('conversion_is_deterministic', () => {
    const first = convertLegacy(input());
    const second = convertLegacy(input());
    expect(second.manifest).toEqual(first.manifest);
    expect(second.records).toEqual(first.records);
  });

  it('null_archived_plan_not_extra_meta', () => {
    const state = { ...stateWithRecords(), planejamentoArquivado: null };
    const result = convertLegacy(input(state));
    expect(result.records.meta.some(record => record.entityId === 'planejamentoArquivado')).toBe(false);
  });

  it('deleted_old_blocks_not_resurrected', () => {
    const state = stateWithRecords();
    state.planejamento = {
      ...state.planejamento,
      ativo: true,
      tipo: 'reta_final',
      retaFinal: {
        dataFinal: '2026-12-31',
        blocos: [{ id: 'bloco-a', discId: 'legacy-edital', minutos: 30, data: '2026-12-08' }],
      },
    };
    state.syncTombstones = [{ collection: 'retaFinalBlocos', id: 'bloco-a' }];
    const result = convertLegacy(input(state));
    expect(result.records.retaFinalBlocos.some(record => record.entityId === 'bloco-a')).toBe(false);
    expect(result.manifest.deletedIds).toContain('retaFinalBlocos:bloco-a');
    expect(result.manifest.counts.byCollection.retaFinalBlocos).toBe(result.records.retaFinalBlocos.length);
  });

  it('legacy_col_tombstone_and_multiple_snapshots_are_handled', () => {
    const first = stateWithRecords();
    first.planejamento = { ...first.planejamento, ativo: true, tipo: 'reta_final',
      retaFinal: { dataFinal: '2026-12-31', blocos: [{ id: 'legacy-block', discId: 'x', minutos: 20, data: '2026-12-08' }] } };
    first.syncTombstones = [{ col: 'retaFinalBlocos', id: 'legacy-block' }];
    const second = createBaseState({
      schemaVersion: 12,
      eventos: [createEvento({ id: 'second-snapshot-event' })],
    });
    const result = convertLegacy(input(first, {
      localSnapshots: [{ state: first, complete: true }, { state: second, complete: false }],
    }));
    expect(result.records.retaFinalBlocos.some(record => record.entityId === 'legacy-block')).toBe(false);
    expect(result.recovery.snapshots).toHaveLength(2);
    expect(result.manifest.complete).toBe(false);
  });

  it('map_entity_tombstones_prevent_block_resurrection', () => {
    const state = stateWithRecords();
    state.planejamento = { ...state.planejamento, ativo: true, tipo: 'reta_final',
      retaFinal: { dataFinal: '2026-12-31', blocos: [{ id: 'map-block', discId: 'x', minutos: 20, data: '2026-12-08' }] } };
    state.syncTombstones = [];
    state.config.entityTombstones = { 'retaFinalBlocos:map-block': 'delete' };
    const result = convertLegacy(input(state));
    expect(result.records.retaFinalBlocos.some(record => record.entityId === 'map-block')).toBe(false);
    expect(result.manifest.deletedIds).toContain('retaFinalBlocos:map-block');
  });

  it('published_plan_batches_reconstituted', () => {
    const state = stateWithRecords();
    state.planejamento = {
      ...state.planejamento,
      ativo: true,
      tipo: 'reta_final',
      planId: 'plan-batch',
      revision: 3,
      retaFinal: { dataFinal: '2026-12-31', blocos: [{ id: 'b-1', discId: 'x', minutos: 20, data: '2026-12-08' }] },
    };
    const result = convertLegacy(input(state));
    expect(result.manifest.planIds).toContain('plan-batch');
    expect(result.manifest.revision).toBe(3);
  });

  it('ambiguous_ack_never_replayed_blindly', () => {
    const result = convertLegacy(input(stateWithRecords(), {
      receipts: [{ id: 'r1', status: 'ambiguous' }],
    }));
    expect(result.decisionByReceipt.r1).toBe('unresolved');
    expect(result.unresolved).toContainEqual(expect.objectContaining({ type: 'ambiguous-ack' }));
  });

  it('unresolved_conflict_kept', () => {
    const conflict = { id: 'c1', status: 'open' };
    const result = convertLegacy(input(stateWithRecords(), { conflicts: [conflict] }));
    expect(result.conflicts).toContainEqual(conflict);
    expect(result.manifest.cutoverBlocked).toBe(true);
  });

  it('partial_baseline_blocks_cutover', () => {
    const result = convertLegacy(input(stateWithRecords(), {
      localSnapshots: [{ state: stateWithRecords(), complete: false }],
    }));
    expect(result.manifest.cutoverBlocked).toBe(true);
    expect(result.manifest.complete).toBe(false);
    expect(planRollback({ source: null, target: null, postCutoverChanges: [] }).mode).toBe('blocked');
  });

  it('reverse_conversion_preserves_post_cutover_changes', () => {
    const rollbackState = createBaseState({ schemaVersion: 12 });
    const rollbackTarget = { state: rollbackState, manifestHash: 'b', sourceManifestHash: 'a',
      semanticEquivalence: { ok: true, differences: [], targetHash: 'b' } };
    expect(planRollback({ source: { state: rollbackState, manifestHash: 'a' }, target: rollbackTarget, postCutoverChanges: [{ id: 'post' }] }).mode)
      .toBe('forward-recovery');
    expect(planRollback({ source: { state: rollbackState, manifestHash: 'a' }, target: rollbackTarget, postCutoverChanges: [] }).mode)
      .toBe('reverse-conversion');
  });

  it('rerun_after_interruption_idempotent', async () => {
    const first = convertLegacy(input());
    const second = convertLegacy(input());
    expect(second.manifest.hash).toBe(first.manifest.hash);
    const verification = verifySemanticEquivalence(stateWithRecords(), first);
    expect(verification.ok).toBe(true);
  });
});

