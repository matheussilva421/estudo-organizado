import { afterEach, describe, expect, it, vi } from 'vitest';

const MOCKED = [
  '../../src/js/store.js?v=8.37',
  '../../src/js/utils.js?v=8.37',
  '../../src/js/sync/v1-next/bootstrap.js?v=8.37',
  '../../src/js/sync/sync-center.js?v=8.37',
  '../../src/js/sync/simple/status-snapshot.js?v=8.37',
  '../../src/js/sync/firestore-sync-engine.js?v=8.37',
  '../../src/js/sync/manual-sync.js?v=8.37',
  '../../src/js/views/config/backup-settings.js?v=8.37',
  '../../src/js/views/reta-final-conflicts.js?v=8.37',
];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

async function loadRenderer() {
  vi.resetModules();
  vi.doMock('../../src/js/store.js?v=8.37', () => ({ state: { config: {}, eventos: [] } }));
  vi.doMock('../../src/js/utils.js?v=8.37', () => ({ esc: escapeHtml }));
  vi.doMock('../../src/js/sync/v1-next/bootstrap.js?v=8.37', () => ({
    isLegacySyncBlocked: () => false,
  }));
  vi.doMock('../../src/js/sync/sync-center.js?v=8.37', () => ({
    buildSyncCenterModel: () => ({ health: { status: 'idle' }, sources: [] }),
  }));
  vi.doMock('../../src/js/sync/simple/status-snapshot.js?v=8.37', () => ({
    getSimpleStatusSnapshot: () => null,
  }));
  vi.doMock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => ({
    getFirestoreSyncStatus: () => ({}),
  }));
  vi.doMock('../../src/js/sync/manual-sync.js?v=8.37', () => ({
    isSimpleManualFirestoreInstalled: () => false,
    isSimpleManualCloudflareInstalled: () => false,
  }));
  vi.doMock('../../src/js/views/config/backup-settings.js?v=8.37', () => ({
    formatBackupDateTime: () => '—',
  }));
  vi.doMock('../../src/js/views/reta-final-conflicts.js?v=8.37', () => ({
    collectRetaFinalConflicts: () => [],
    renderRetaFinalConflictReview: () => '',
  }));
  return import('../../src/js/views/config/sync-center.js?v=8.37');
}

afterEach(() => {
  for (const modulePath of MOCKED) vi.doUnmock(modulePath);
});

describe('simple recovery draft descriptions', () => {
  it('describes an old Reta Final removal draft without showing the raw action token', async () => {
    const { renderSimpleRecoveryDrafts } = await loadRenderer();
    const html = renderSimpleRecoveryDrafts({
      recoveryDrafts: [{
        intentId: 'simple_1',
        action: 'remover-planejamento',
        createdAt: '2026-12-12T23:08:17.905Z',
        conflictCount: 8,
        conflictReasons: [{ reason: 'delete-vs-edit', count: 8 }],
        conflictKinds: [{ kind: 'retaFinalBlocos', count: 8 }],
        changesCount: 121,
        affectedPlan: {
          planId: 'rfplan_old',
          name: 'Reta Final TJPB + DPE-PB — Prioridades | início 07/12/2026',
          tipo: 'reta_final', revision: 0, blockCount: 120, removedBlocks: 120,
          affectsCurrentPlan: false,
        },
      }],
    });

    expect(html).toContain('Remoção de planejamento não confirmada');
    expect(html).toContain('Planejamento afetado: Reta Final TJPB + DPE-PB — Prioridades | início 07/12/2026');
    expect(html).toContain('120 bloco(s) teriam sido removidos');
    expect(html).toContain('Este não é o planejamento ativo na nuvem; o planejamento atual permanece preservado.');
    expect(html).toContain('Intenção registrada em ');
    expect(html).toContain('a nuvem tinha edições mais recentes neste registro');
    expect(html).toContain('(8 conflito(s))');
    expect(html).toContain('Estado: não confirmada no Firestore; rascunho preservado apenas neste dispositivo.');
    expect(html).toContain('Descartar remove apenas este rascunho local. O planejamento atualmente salvo na nuvem permanece preservado.');
    expect(html).toContain('data-action="simple-discard-recovery"');
    expect(html).toContain('data-intent-id="simple_1"');
    expect(html).not.toContain('>remover-planejamento<');
  });

  it('warns when a draft touches the active plan and keeps unknown actions readable', async () => {
    const { renderSimpleRecoveryDrafts } = await loadRenderer();
    const html = renderSimpleRecoveryDrafts({
      recoveryDrafts: [
        {
          intentId: 'simple_2', action: 'save-disc-manager',
          createdAt: '2026-12-16T10:00:00.000Z', conflictCount: 1,
          conflictReasons: [{ reason: 'same-field-edit', count: 1 }],
          affectedPlan: {
            planId: 'rfplan_current', name: 'Reta Final atual', tipo: 'reta_final',
            blockCount: 106, removedBlocks: 0, affectsCurrentPlan: true,
          },
        },
        { intentId: 'simple_3', action: 'custom_raw_action', conflictCount: 0 },
      ],
    });

    expect(html).toContain('Edição de disciplina não confirmada');
    expect(html).toContain('o mesmo campo foi alterado na nuvem');
    expect(html).toContain('Este rascunho se refere ao planejamento ativo na nuvem. Revise antes de descartar.');
    expect(html).toContain('Alteração local não confirmada');
    expect(html).toContain('operação ainda não confirmada pelo Firestore');
    expect(html).toContain('O estado atual da nuvem permanece preservado e esta operação não será reaplicada.');
    expect(html).not.toContain('custom_raw_action');
    expect(html).not.toContain('undefined');
  });
});
