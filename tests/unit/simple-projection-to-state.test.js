import { describe, expect, it } from 'vitest';
import { createBaseState, createDisciplina, createEdital, createEvento } from '../helpers/state-builders.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { applyDelta, createProjection, projectionToState } from '../../src/js/sync/simple/projection.js';

const scope = { uid: 'uid_a', generation: 'gen_a' };
const kinds = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];

function knownProjection(state) {
  const projection = createProjection({ scope, expectedKinds: kinds });
  return {
    ...projection,
    data: normalizeStateRecords(state),
    serverSeen: Object.fromEntries(kinds.map(kind => [kind, true])),
  };
}

describe('projectionToState', () => {
  it('rehydrates nested editais, disciplines, habits, planning and root history', () => {
    const disciplina = createDisciplina({ id: 'disc_a', nome: 'Disciplina A' });
    const state = createBaseState({
      schemaVersion: 12,
      editais: [createEdital({ id: 'ed_a', nome: 'Edital A', disciplinas: [disciplina] })],
      eventos: [createEvento({ id: 'ev_a', titulo: 'Evento A' })],
      habitos: { ...createBaseState().habitos, questoes: [{ id: 'h_a', data: '2026-12-09', quantidade: 4 }] },
      planejamento: {
        ...createBaseState().planejamento,
        ativo: true,
        tipo: 'reta_final',
        planId: 'plan_a',
        retaFinal: { dataFinal: '2027-01-01', blocos: [{ id: 'b_a', discId: 'disc_a', topicos: [], minutos: 30, data: '2026-12-09' }] },
      },
      revisoes: [{ id: 'rev_a', data: '2026-12-09' }],
      arquivo: [{ id: 'arch_a', titulo: 'Arquivado' }],
    });

    const adapted = projectionToState(knownProjection(state), { config: { cfUrl: 'http://local' } });

    expect(adapted.editais[0].disciplinas[0]).toMatchObject({ id: 'disc_a', nome: 'Disciplina A' });
    expect(adapted.editais[0].disciplinas[0]).not.toHaveProperty('editalId');
    expect(adapted.eventos).toHaveLength(1);
    expect(adapted.habitos.questoes[0]).toMatchObject({ id: 'h_a', quantidade: 4 });
    expect(adapted.planejamento.retaFinal.blocos[0].id).toBe('b_a');
    expect(adapted.config.cfUrl).toBe('http://local');
    expect(adapted.revisoes[0].id).toBe('rev_a');
    expect(adapted.arquivo[0].id).toBe('arch_a');
  });

  it('keeps unknown local categories when the projection is not known', () => {
    const projection = createProjection({ scope, expectedKinds: kinds });
    const local = { habitos: { leitura: [{ id: 'local' }] }, eventos: [{ id: 'cached' }] };
    const adapted = projectionToState(projection, local);
    expect(adapted.habitos.leitura[0].id).toBe('local');
    expect(adapted.eventos[0].id).toBe('cached');
  });

  it('replaces a kind with the complete snapshot and drops stale ids', () => {
    let projection = createProjection({ scope, expectedKinds: kinds });
    projection = { ...projection, data: { ...projection.data,
      eventos: { stale: { id: 'stale', titulo: 'Antigo' } } } };
    projection = applyDelta(projection, {
      uid: scope.uid, generation: scope.generation, kind: 'eventos',
      documents: [{ id: 'fresh', data: { id: 'fresh', titulo: 'Novo' } }],
      changes: [], metadata: { fromCache: true, hasPendingWrites: false },
    }).projection;
    expect(Object.keys(projection.data.eventos)).toEqual(['fresh']);
    projection = applyDelta(projection, {
      uid: scope.uid, generation: scope.generation, kind: 'eventos',
      documents: [], changes: [], metadata: { fromCache: false, hasPendingWrites: false },
    }).projection;
    expect(projection.data.eventos).toEqual({});
  });

  it('preserves nested disciplines while the discipline kind is unknown', () => {
    const projection = knownProjection({ ...createBaseState(), editais: [] });
    projection.serverSeen = { ...projection.serverSeen, disciplinas: false };
    const local = {
      editais: [{ id: 'ed_a', nome: 'Edital local', disciplinas: [{ id: 'disc_local' }] }],
    };
    const adapted = projectionToState(projection, local);
    expect(adapted.editais[0].disciplinas[0].id).toBe('disc_local');
  });

  it('preserves local reta-final blocks and an active timer during partial hydration', () => {
    const state = createBaseState({
      planejamento: { ...createBaseState().planejamento, ativo: true, tipo: 'reta_final',
        retaFinal: { blocos: [{ id: 'b_local' }] } },
      eventos: [createEvento({ id: 'ev_local', status: 'agendado' })],
    });
    const projection = knownProjection(state);
    projection.serverSeen = { ...projection.serverSeen, retaFinalBlocos: false };
    const local = {
      planejamento: state.planejamento,
      eventos: [{ ...state.eventos[0], _timerStart: 123, tempoAcumulado: 60 }],
      cronoLivre: { _timerStart: 456, tempoAcumulado: 10 },
    };
    const adapted = projectionToState(projection, local);
    expect(adapted.planejamento.retaFinal.blocos[0].id).toBe('b_local');
    expect(adapted.eventos[0]).toMatchObject({ _timerStart: 123, tempoAcumulado: 60 });
    expect(adapted.cronoLivre._timerStart).toBe(456);
  });

  it('preserves local derived events that are intentionally absent from remote records', () => {
    const state = createBaseState({ eventos: [] });
    const projection = knownProjection(state);
    const derived = { id: 'auto_1', isAutoGenerated: true, titulo: 'Derivado', data: '2026-12-09', status: 'agendado' };
    const adapted = projectionToState(projection, { eventos: [derived] });
    expect(adapted.eventos).toEqual([derived]);
  });

  it('rebuilds the active schedule when Firestore returns pending events from replaced plans', () => {
    const today = '2026-12-14';
    const block = { id: 'current', discId: 'disc_a', topicos: [], minutos: 100,
      data: today, dataPlanejada: today, status: 'pendente', notas: 'Do plano atual' };
    const state = createBaseState({
      editais: [createEdital({ disciplinas: [createDisciplina({ id: 'disc_a', nome: 'Português' })] })],
      planejamento: { ativo: true, tipo: 'reta_final', planId: 'active', schemaVersionRetaFinal: 2,
        retaFinal: { dataFinal: '2027-02-28', blocos: [block] } },
      eventos: [createEvento({ id: 'manual', data: today })],
    });
    const projection = knownProjection(state);
    const stale = { tipo: 'conteudo', data: today, status: 'agendado', tempoAcumulado: 0,
      duracao: 100, isAutoGenerated: true, notas: 'Do plano anterior', rfNotasAutomaticas: 'Do plano anterior' };
    Object.assign(projection.data.eventos, {
      old1: { ...stale, id: 'old1', rfBlocoId: 'old-block1' },
      old2: { ...stale, id: 'old2', rfBlocoId: 'old-block2' },
      studied: { ...stale, id: 'studied', rfBlocoId: 'old-block3', status: 'estudei' },
    });
    const local = { eventos: [{ ...stale, id: 'old-local', rfBlocoId: 'old-block4' }] };
    const adapted = projectionToState(projection, local, { today });
    const partial = { ...projection, serverSeen: { ...projection.serverSeen, meta: false } };
    const duringHydration = projectionToState(partial, adapted, { today });
    expect(duringHydration.eventos.map(event => event.id)).toEqual(adapted.eventos.map(event => event.id));

    expect(adapted.eventos.map(event => event.rfBlocoId || event.id)).toEqual(['manual', 'old-block3', 'current']);
    expect(adapted.eventos[2]).toMatchObject({ titulo: 'Estudar Português', notas: block.notas, data: today });
    expect(projectionToState(projection, adapted, { today }).eventos).toEqual(adapted.eventos);
    expect(Object.keys(projection.data.eventos)).toEqual(['manual', 'old1', 'old2', 'studied']);
  });

  it('preserves local elapsed timer time until the session is saved', () => {
    const state = createBaseState({ eventos: [] });
    const projection = knownProjection(state);
    projection.data.eventos = {
      ev_timer: { id: 'ev_timer', titulo: 'Timer', data: '2026-12-09', status: 'agendado',
        tempoAcumulado: 1, duracao: 60 },
    };
    const adapted = projectionToState(projection, {
      eventos: [{ id: 'ev_timer', titulo: 'Timer', data: '2026-12-09', status: 'agendado',
        tempoAcumulado: 4, duracao: 60, _timerStart: null }],
    });
    expect(adapted.eventos[0]).toMatchObject({ _timerStart: null, tempoAcumulado: 4 });
  });

  it('clears meta-derived local fields and tombstones absent from a complete snapshot', () => {
    const state = createBaseState();
    const projection = knownProjection({ ...state, planejamento: null, ciclo: null, cronoLivre: null, bancaRelevance: null, syncTombstones: [] });
    projection.data.meta = { config: { visualizacao: 'mes' } };
    projection.data.tombstones = {};
    const adapted = projectionToState(projection, {
      planejamento: { ativo: true },
      ciclo: { ativo: true },
      cronoLivre: { _timerStart: 123, tempoAcumulado: 90 },
      bancaRelevance: { hotTopics: [{ id: 'old' }] },
      syncTombstones: [{ id: 'old' }],
      revisoes: [{ id: 'old-revision' }],
      arquivo: [{ id: 'old-archive' }],
    });
    expect(adapted.planejamento).toBeNull();
    expect(adapted.ciclo).toBeNull();
    expect(adapted.cronoLivre).toEqual({ _timerStart: null, tempoAcumulado: 0 });
    expect(adapted.bancaRelevance).toEqual({ hotTopics: [], userMappings: {}, lessonMappings: {} });
    expect(adapted.syncTombstones).toEqual([]);
    expect(adapted.revisoes).toEqual([]);
    expect(adapted.arquivo).toEqual([]);
  });
});
