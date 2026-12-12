import { describe, expect, it, vi } from 'vitest';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { submitSimpleRetaFinalPlan } from '../../src/js/sync/simple/reta-final-plan-command.js?v=8.37';

const scope = { uid: 'user-1', generation: 'gen-1' };
const kinds = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];

function localPlan() {
  return {
    ativo: true,
    tipo: 'reta_final',
    planId: 'rfplan_local',
    schemaVersionRetaFinal: 2,
    revision: 1,
    retaFinal: {
      nome: 'Reta Final local',
      dataFinal: '2026-12-31',
      minutosPadrao: 100,
      blocos: [{
        id: 'rf_local', discId: 'disc-1', topicos: [{ assId: 'ass-1', aulaId: null }],
        minutos: 100, ordem: 0, data: '2026-12-14', dataOriginal: '2026-12-14',
        dataPlanejada: '2026-12-14', status: 'pendente', rolagens: 0,
      }],
    },
  };
}

function oldPlan() {
  return {
    ativo: true,
    tipo: 'reta_final',
    planId: 'rfplan_old',
    schemaVersionRetaFinal: 2,
    revision: 0,
    retaFinal: {
      nome: 'Reta antiga',
      dataFinal: '2026-12-31',
      minutosPadrao: 100,
      blocos: [{
        id: 'rf_old', discId: 'disc-1', topicos: [], minutos: 100, ordem: 0,
        data: '2026-12-01', dataOriginal: '2026-12-01', dataPlanejada: '2026-12-01',
        status: 'pendente', rolagens: 0,
      }],
    },
  };
}

function runtime(state = { planejamento: oldPlan() }, submit = vi.fn(async () => ({ status: 'confirmed', intentId: 'intent-1' }))) {
  return {
    repository: { scope, submit },
    projection: {
      scope,
      expectedKinds: kinds,
      data: normalizeStateRecords(state),
      baselineData: null,
      baselineAvailable: false,
      baselineProof: false,
      serverSeen: Object.fromEntries(kinds.map(kind => [kind, true])),
      pendingByKind: Object.fromEntries(kinds.map(kind => [kind, false])),
      errorsByKind: Object.fromEntries(kinds.map(kind => [kind, false])),
    },
    submit,
  };
}

describe('simple Reta Final plan command', () => {
  it('import_writes_local_ids_and_removes_old_remote_blocks', async () => {
    const plan = localPlan();
    const rt = runtime();
    const result = await submitSimpleRetaFinalPlan({
      action: 'import', plan, state: { planejamento: plan }, runtime: rt,
    });

    expect(result.status).toBe('confirmed');
    const command = rt.submit.mock.calls[0][0];
    expect(command.action).toBe('import-reta-final');
    expect(command.writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'create', kind: 'retaFinalBlocos', docId: 'rf_local' }),
      expect.objectContaining({ action: 'delete', kind: 'retaFinalBlocos', docId: 'rf_old' }),
      expect.objectContaining({ action: 'create', kind: 'meta', docId: 'planejamento' }),
    ]));
    expect(command.writes.find(write => write.docId === 'rf_local')?.data.discId).toBe('disc-1');
  });

  it('delete_removes_remote_blocks_and_plan_pointer', async () => {
    const rt = runtime();
    const result = await submitSimpleRetaFinalPlan({ action: 'delete', runtime: rt });

    expect(result.status).toBe('confirmed');
    const command = rt.submit.mock.calls[0][0];
    expect(command.action).toBe('delete-reta-final');
    expect(command.writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'delete', kind: 'retaFinalBlocos', docId: 'rf_old' }),
      expect.objectContaining({ action: 'delete', kind: 'meta', docId: 'planejamento' }),
    ]));
  });

  it('unconfirmed_projection_is_unavailable_without_submit', async () => {
    const rt = runtime();
    rt.projection.serverSeen = Object.fromEntries(kinds.map(kind => [kind, false]));
    const result = await submitSimpleRetaFinalPlan({ action: 'delete', runtime: rt });

    expect(result.status).toBe('unavailable');
    expect(rt.submit).not.toHaveBeenCalled();
  });

  it('missing_local_plan_is_rejected_for_import', async () => {
    const rt = runtime();
    const result = await submitSimpleRetaFinalPlan({ action: 'import', plan: null, runtime: rt });
    expect(result.status).toBe('rejected');
    expect(rt.submit).not.toHaveBeenCalled();
  });

  it('missing_runtime_is_unavailable', async () => {
    const result = await submitSimpleRetaFinalPlan({ action: 'delete', runtime: null });
    expect(result.status).toBe('unavailable');
  });
});
