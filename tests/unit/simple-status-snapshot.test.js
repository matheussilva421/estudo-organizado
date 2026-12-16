import { beforeEach, describe, expect, it } from 'vitest';
import { getSimpleStatusSnapshot, setSimpleStatusSnapshot } from '../../src/js/sync/simple/status-snapshot.js';

describe('simple status snapshot', () => {
  beforeEach(() => setSimpleStatusSnapshot({ state: 'attention', label: 'Atenção necessária', detail: 'reset' }));

  it('maps simple states to the status contract used by the sync center', () => {
    setSimpleStatusSnapshot({ state: 'synced', label: 'Tudo sincronizado', detail: 'Dados atualizados na nuvem' });
    expect(getSimpleStatusSnapshot()).toMatchObject({
      state: 'sincronizado',
      label: 'Tudo sincronizado',
      message: 'Dados atualizados na nuvem',
      pendingCount: 0,
      conflictCount: 0,
    });
  });

  it('keeps attention status assertive without inheriting legacy queue counts', () => {
    setSimpleStatusSnapshot({ state: 'attention', label: 'Atenção necessária', detail: 'Revise o item' });
    expect(getSimpleStatusSnapshot()).toMatchObject({
      state: 'atencao-necessaria', ariaLive: 'assertive', pendingCount: 0, conflictCount: 0,
    });
  });

  it('surfaces unresolved recovery drafts without copying academic values', () => {
    setSimpleStatusSnapshot({
      state: 'attention', label: 'Atenção necessária', detail: 'Há alterações em conflito.',
      conflicts: { count: 1 },
      recoveryDrafts: [{
        intentId: 'simple_1', action: 'toggle-aula-estudada', createdAt: '2026-12-15T12:00:00.000Z',
        conflicts: [{ kind: 'disciplinas', docId: 'disc_1', path: 'aulas', reason: 'same-field-edit', local: 'PRIVATE' }],
        command: { private: 'PRIVATE' },
      }],
    });
    const snapshot = getSimpleStatusSnapshot();
    expect(snapshot).toMatchObject({
      state: 'atencao-necessaria', conflictCount: 1,
      recoveryDrafts: [{
        intentId: 'simple_1', action: 'toggle-aula-estudada',
        conflicts: [{ kind: 'disciplinas', docId: 'disc_1', path: 'aulas', reason: 'same-field-edit' }],
      }],
    });
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE');
  });

  it('keeps only sanitized metadata needed to describe drafts and manual sync', () => {
    setSimpleStatusSnapshot({
      state: 'attention',
      label: 'Atenção necessária',
      detail: 'Há alterações em conflito. Revise os itens pendentes.',
      completeness: {
        complete: true,
        source: 'server',
        missingKinds: [],
        pendingKinds: [],
        errorKinds: [],
      },
      lastServerConfirmedAt: '2026-12-16T10:20:00.000Z',
      recoveryDrafts: [{
        intentId: 'simple_1',
        action: 'remover-planejamento',
        createdAt: '2026-12-12T23:08:17.905Z',
        conflicts: [{
          kind: 'retaFinalBlocos', docId: 'rf_1', path: '$record',
          reason: 'delete-vs-edit', base: { notas: 'PRIVATE' }, remote: { titulo: 'PRIVATE' },
        }],
        conflictCount: 1,
        conflictReasons: [{ reason: 'delete-vs-edit', count: 1 }],
        conflictKinds: [{ kind: 'retaFinalBlocos', count: 1 }],
        changesCount: 121,
        changeSummary: [
          { kind: 'retaFinalBlocos', action: 'delete', count: 120 },
          { kind: 'meta', action: 'modify', count: 1 },
        ],
        affectedPlan: {
          planId: 'rfplan_old', name: 'Reta Final antiga', tipo: 'reta_final',
          revision: 0, blockCount: 120, removedBlocks: 120, affectsCurrentPlan: false,
          private: 'PRIVATE',
        },
        command: { private: 'PRIVATE' },
      }],
      manualResult: {
        state: 'confirmed', detail: 'Dados atualizados na nuvem.',
        observedAt: '2026-12-16T10:21:00.000Z',
      },
      result: {
        status: 'conflict', detail: 'Remoção não confirmada.', code: 'failed-precondition',
        error: { message: 'PRIVATE' }, observedAt: '2026-12-16T10:20:30.000Z',
      },
    });
    const snapshot = getSimpleStatusSnapshot();
    expect(snapshot).toMatchObject({
      authority: 'simple', conflictCount: 1,
      completeness: { complete: true, source: 'server', pendingKinds: [], errorKinds: [] },
      lastServerConfirmedAt: '2026-12-16T10:20:00.000Z',
      manualResult: { status: 'confirmed', detail: 'Dados atualizados na nuvem.' },
      lastOperationResult: { status: 'conflict', code: 'failed-precondition' },
      recoveryDrafts: [{
        intentId: 'simple_1', action: 'remover-planejamento',
        conflictCount: 1, changesCount: 121, confirmationState: 'unconfirmed',
        conflictReasons: [{ reason: 'delete-vs-edit', count: 1 }],
        changeSummary: [
          { kind: 'retaFinalBlocos', action: 'delete', count: 120 },
          { kind: 'meta', action: 'modify', count: 1 },
        ],
        affectedPlan: {
          planId: 'rfplan_old', name: 'Reta Final antiga', tipo: 'reta_final',
          blockCount: 120, removedBlocks: 120, affectsCurrentPlan: false,
        },
      }],
    });
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('PRIVATE');
    expect(serialized).not.toContain('base');
    expect(serialized).not.toContain('remote');
    expect(snapshot.recoveryDrafts[0].affectedPlan).not.toHaveProperty('private');
  });
});
