import { describe, expect, it, vi } from 'vitest';
import { createBaseState, createDisciplina, createEdital, createEvento } from '../helpers/state-builders.js';
import { buildCommand, executeCommand, isDomainAction, normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import {
  beginAction,
  createActionBridge,
  endAction,
  installActionBridgeForHarness,
} from '../../src/js/sync/simple/action-bridge.js?v=8.37';
import { invokeActionHandler, registerAction, setupActionDispatcher } from '../../src/js/ui/actions/dispatcher.js';

const scope = { uid: 'simple-user', generation: 'simple-generation' };

function projectionFor(state) {
  return { data: normalizeStateRecords(state), completeness: { complete: true, source: 'server' } };
}

function build(beforeState, afterState, { action = 'save-edital', projection = projectionFor(beforeState), origin = 'user', intentId } = {}) {
  return buildCommand({ scope, intentId, action, input: { beforeState, afterState }, projection, origin });
}

function writesOf(command) {
  if (!command) return [];
  return command.writes || [{
    action: command.action,
    kind: command.kind,
    docId: command.docId,
    data: command.data,
    changes: command.changes,
  }];
}

function repositoryDouble() {
  const submitted = [];
  const drafts = [];
  return {
    submitted,
    drafts,
    async submit(command) {
      submitted.push(command);
      return { status: 'confirmed', intentId: command.intentId };
    },
    async saveRecoveryDraft(draft) {
      drafts.push(structuredClone(draft));
      return { status: 'preserved', intentId: draft.intentId };
    },
  };
}

describe('simple domain commands', () => {
  it('same_value_no_write', () => {
    const state = createBaseState({ editais: [createEdital({ nome: 'Edital A' })] });
    expect(build(state, structuredClone(state))).toBeNull();
  });

  it('hydration_never_sends', async () => {
    const before = createBaseState();
    const after = createBaseState({ editais: [createEdital()] });
    const repository = repositoryDouble();

    const command = build(before, after, { origin: 'hydration' });
    await executeCommand(command, repository);

    expect(command).toBeNull();
    expect(repository.submitted).toEqual([]);
  });

  it('history_append_stable_id', () => {
    const before = createBaseState({ revisoes: [{ id: 'rev-1', data: '2026-12-01' }] });
    const after = createBaseState({ revisoes: [
      { id: 'rev-1', data: '2026-12-01' },
      { id: 'rev-2', data: '2026-12-07' },
    ] });

    const first = build(before, after, { action: 'append-revision', intentId: 'random-a' });
    const retry = build(before, after, { action: 'append-revision', intentId: 'random-b' });

    expect(first.intentId).toBe(retry.intentId);
    expect(writesOf(first)).toContainEqual(expect.objectContaining({
      action: 'patch', kind: 'meta', docId: '$root',
    }));
  });

  it('delete_then_stale_edit_no_resurrection', async () => {
    const before = createBaseState({ editais: [createEdital({ id: 'ed-1', nome: 'Antes' })] });
    const after = createBaseState({ editais: [createEdital({ id: 'ed-1', nome: 'Edição antiga' })] });
    const projection = projectionFor(createBaseState());
    const repository = repositoryDouble();

    const command = build(before, after, { projection });
    const result = await executeCommand(command, repository);

    expect(command.writes).toEqual([]);
    expect(result).toMatchObject({ status: 'conflict', recoverable: true });
    expect(repository.submitted).toEqual([]);
    expect(repository.drafts).toHaveLength(1);
  });

  it('independent_fields_patch', () => {
    const before = createBaseState({
      planejamento: { ...createBaseState().planejamento, relevancia: { discA: 1, discB: 2 } },
    });
    const after = structuredClone(before);
    after.planejamento.relevancia.discA = 3;
    const projection = projectionFor(before);
    projection.data.meta.planejamento.relevancia.discB = 9;

    const command = build(before, after, { action: 'pw-update-relevancia', projection });
    const write = writesOf(command)[0];

    expect(write).toMatchObject({ action: 'patch', kind: 'meta', docId: 'planejamento' });
    expect(write.changes).toEqual({ 'relevancia.discA': 3 });
  });

  it('same_field_conflict_has_recoverable_outcome', async () => {
    const before = createBaseState({ eventos: [createEvento({ id: 'ev-1', titulo: 'Base' })] });
    const after = structuredClone(before);
    after.eventos[0].titulo = 'Edição local';
    const projection = projectionFor(before);
    projection.data.eventos['ev-1'].titulo = 'Edição remota';
    const repository = repositoryDouble();

    const command = build(before, after, { action: 'save-event', projection });
    const result = await executeCommand(command, repository);

    expect(command.conflicts).toEqual([expect.objectContaining({
      kind: 'eventos', docId: 'ev-1', path: 'titulo',
      base: 'Base', local: 'Edição local', remote: 'Edição remota',
    })]);
    expect(result).toMatchObject({ status: 'conflict', recoverable: true });
    expect(repository.submitted).toEqual([]);
    expect(repository.drafts).toHaveLength(1);
  });

  it('derived_event_not_recreated', () => {
    const before = createBaseState();
    const after = createBaseState({ eventos: [createEvento({
      id: 'derived-1', isAutoGenerated: true, rfBlocoId: 'rf-1',
    })] });

    const command = build(before, after, { action: 'derive-event' });

    expect(command).toBeNull();
    expect(normalizeStateRecords(after).eventos).not.toHaveProperty('derived-1');
  });

  it('writes a completed automatic Reta Final session even with zero timer minutes', async () => {
    const event = createEvento({ id: 'derived-1', isAutoGenerated: true, rfBlocoId: 'rf-1' });
    const before = createBaseState({ eventos: [event] });
    const completed = { ...event, status: 'estudei', dataEstudo: event.data, notas: 'Revisar o tópico' };
    const after = { ...before, eventos: [completed] };
    const repository = repositoryDouble();

    const command = build(before, after, { action: 'save-registro-sessao' });
    await executeCommand(command, repository);

    expect(repository.submitted).toHaveLength(1);
    expect(writesOf(repository.submitted[0])).toEqual([
      expect.objectContaining({ action: 'create', kind: 'eventos', docId: event.id,
        data: expect.objectContaining({ status: 'estudei', rfBlocoId: 'rf-1', notas: completed.notas }) }),
    ]);
    expect(writesOf(repository.submitted[0])[0].data).not.toHaveProperty('isAutoGenerated');
  });

  it('writes edits to migrated completed sessions with a Firestore-compatible marker', () => {
    const event = createEvento({ id: 'old-study', isAutoGenerated: true, rfBlocoId: 'rf-1', status: 'estudei' });
    const before = createBaseState({ eventos: [event] });
    const after = { ...before, eventos: [{ ...event, notas: 'Revisto' }] };
    const projection = projectionFor(before);
    projection.data.eventos[event.id] = event;

    const command = build(before, after, { action: 'save-registro-sessao', projection });

    expect(writesOf(command)[0]).toMatchObject({ action: 'patch', docId: event.id,
      changes: { notas: 'Revisto', isAutoGenerated: false } });
    expect(command.preconditions[0]).toMatchObject({ expected: { isAutoGenerated: true },
      paths: ['isAutoGenerated', 'notas'] });
  });

  it('offline_baseline_patch_becomes_recoverable_draft', () => {
    const before = createBaseState({ eventos: [createEvento({ id: 'ev-offline', titulo: 'Original' })] });
    const after = structuredClone(before);
    after.eventos[0].titulo = 'Editado offline';
    const offline = projectionFor(before);
    offline.completeness = { complete: true, source: 'offline-baseline' };
    const command = build(before, after, { projection: offline });
    expect(command.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: 'offline-baseline' }),
    ]));
    expect(command.recoveryDraft.pendingWrites).toHaveLength(1);
    expect(command.recoveryDraft.pendingPreconditions[0]).toMatchObject({
      kind: 'eventos', docId: 'ev-offline', paths: ['titulo'],
    });
  });

  it('server_baseline_patch_carries_field_precondition', () => {
    const before = createBaseState({ eventos: [createEvento({ id: 'ev-cas', titulo: 'Original' })] });
    const after = structuredClone(before);
    after.eventos[0].titulo = 'Editado online';
    const command = build(before, after);
    expect(command.preconditions).toEqual([expect.objectContaining({
      kind: 'eventos', docId: 'ev-cas', paths: ['titulo'],
    })]);
  });

  it('offline_create_and_preference_remain_allowed', () => {
    const before = createBaseState({ eventos: [] });
    const afterCreate = structuredClone(before);
    afterCreate.eventos.push(createEvento({ id: 'ev-new-offline', titulo: 'Novo offline' }));
    const offline = projectionFor(before);
    offline.completeness = { complete: true, source: 'offline-baseline' };
    expect(build(before, afterCreate, { projection: offline, action: 'save-event' }))
      .toMatchObject({ action: 'create', kind: 'eventos', docId: 'ev-new-offline' });

    const afterPreference = structuredClone(before);
    afterPreference.config.visualizacao = 'semana';
    expect(build(before, afterPreference, { projection: offline, action: 'update-config' }))
      .toMatchObject({ action: 'patch', kind: 'meta', docId: 'config' });
  });

  it('add_minutes_is_local_only_until_the_session_is_saved', async () => {
    const before = createBaseState({ eventos: [createEvento({ id: 'ev-timer', duracao: 60 })] });
    const after = structuredClone(before);
    after.eventos[0].duracao = 65;
    const repository = repositoryDouble();
    const command = build(before, after, { action: 'add-minutes' });

    expect(command).toMatchObject({ action: 'add-minutes', localOnly: true, writes: [] });
    await executeCommand(command, repository);
    expect(repository.submitted).toEqual([]);
  });

  it('keeps mark-studied local while it only opens the registration modal', async () => {
    const before = createBaseState({ eventos: [createEvento({ id: 'ev-modal', status: 'agendado', tempoAcumulado: 1 })] });
    const after = structuredClone(before);
    after.eventos[0].tempoAcumulado = 7;
    after.eventos[0]._timerStart = null;
    const repository = repositoryDouble();
    const command = build(before, after, { action: 'mark-studied' });

    expect(command).toMatchObject({ action: 'mark-studied', localOnly: true, writes: [] });
    await executeCommand(command, repository);
    expect(repository.submitted).toEqual([]);
    expect(repository.drafts).toEqual([]);
  });

  it('saves a free-timer session without a false cronoLivre metadata conflict', () => {
    const remote = createBaseState({
      cronoLivre: { tempoAcumulado: 0, discId: '', assId: null },
    });
    const before = structuredClone(remote);
    before.cronoLivre = { tempoAcumulado: 0, discId: 'disc_1', assId: 'ass_1' };
    const after = structuredClone(before);
    after.cronoLivre = { _timerStart: null, tempoAcumulado: 0 };
    after.eventos.push(createEvento({ id: 'ev-free', status: 'estudei', discId: 'disc_1', assId: 'ass_1', tempoAcumulado: 7 }));

    const command = build(before, after, {
      action: 'save-registro-sessao', projection: projectionFor(remote),
    });

    expect(command.conflicts).toBeUndefined();
    expect(writesOf(command)).toEqual([
      expect.objectContaining({ action: 'create', kind: 'eventos', docId: 'ev-free' }),
    ]);
  });

  it('session_save_persists_local_duration_added_through_add_minutes', () => {
    const remote = createBaseState({
      eventos: [createEvento({ id: 'ev-timer', duracao: 60, tempoAcumulado: 0 })],
    });
    const before = structuredClone(remote);
    before.eventos[0].duracao = 65;
    const after = structuredClone(before);
    after.eventos[0].status = 'estudei';
    after.eventos[0].dataEstudo = after.eventos[0].data;
    after.eventos[0].sessao = { tiposEstudo: ['leitura'] };

    const command = build(before, after, {
      action: 'save-registro-sessao', projection: projectionFor(remote),
    });

    expect(writesOf(command)).toContainEqual(expect.objectContaining({
      action: 'patch', kind: 'eventos', docId: 'ev-timer',
      changes: expect.objectContaining({ duracao: 65 }),
    }));
    expect(command.preconditions).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ paths: expect.arrayContaining(['duracao']) }),
    ]));
  });

  it('cascade_preserves_unrelated_history', () => {
    const edital = createEdital({ id: 'ed-1', disciplinas: [createDisciplina({ id: 'disc-1' })] });
    const before = createBaseState({
      editais: [edital],
      eventos: [
        createEvento({ id: 'session-linked', discId: 'disc-1', assId: 'ass-1', sessao: { minutos: 30 } }),
        createEvento({ id: 'session-unrelated', discId: null, sessao: { minutos: 45 } }),
      ],
      revisoes: [{ id: 'revision-1', assuntoId: 'ass-1', data: '2026-12-07' }],
      arquivo: [{ id: 'archived-1', titulo: 'Histórico preservado' }],
    });
    const after = structuredClone(before);
    after.editais = [];
    after.eventos[0].discId = null;
    after.eventos[0].assId = null;

    const command = build(before, after, { action: 'delete-edital' });
    const writes = writesOf(command);

    expect(writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'delete', kind: 'editais', docId: 'ed-1' }),
      expect.objectContaining({ action: 'delete', kind: 'disciplinas', docId: 'disc-1' }),
    ]));
    expect(writes.find(write => write.docId === 'session-linked')?.changes).toMatchObject({ discId: null, assId: null });
    expect(writes.some(write => ['revision-1', 'archived-1'].includes(write.docId))).toBe(false);
    expect(writes.some(write => write.kind === 'eventos' && write.docId === 'session-unrelated')).toBe(false);
  });

  it('action_bridge_writes_only_inside_installed_explicit_dispatch', async () => {
    const before = createBaseState();
    let current = before;
    const repository = repositoryDouble();
    const bridge = createActionBridge({
      scope,
      getState: () => current,
      getProjection: () => projectionFor(before),
      repository,
    });
    const dispose = installActionBridgeForHarness(bridge);

    const token = beginAction('save-edital');
    current = createBaseState({ editais: [createEdital({ id: 'ed-bridge' })] });
    await endAction(token);

    expect(repository.submitted).toHaveLength(1);
    expect(repository.submitted[0]).toMatchObject({ action: 'create', kind: 'editais', docId: 'ed-bridge' });
    dispose();
  });

  it('queues consecutive same-tab actions until the previous projection is applied', async () => {
    const disc = assuntos => createDisciplina({ id: 'disc-rapid', assuntos, aulas: [] });
    const state = assuntos => createBaseState({
      editais: [createEdital({ id: 'ed-rapid', disciplinas: [disc(assuntos)] })],
    });
    const s0 = state([]);
    const s1 = state([{ id: 'ass-rapid-1', nome: 'Tópico 1', concluido: false, revisoesFetas: [], adiamentos: 0, linkedAulaIds: [] }]);
    const s2 = state([...s1.editais[0].disciplinas[0].assuntos, { id: 'ass-rapid-2', nome: 'Tópico 2', concluido: false, revisoesFetas: [], adiamentos: 0, linkedAulaIds: [] }]);
    let current = s0;
    let projection = projectionFor(s0);
    let releaseFirst;
    const firstGate = new Promise(resolve => { releaseFirst = resolve; });
    const submitted = [];
    const repository = {
      getWriteRevision: () => submitted.length,
      async confirmPending() { return { status: 'confirmed' }; },
      async submit(command) {
        submitted.push(command);
        if (submitted.length === 1) {
          await firstGate;
          return { status: 'confirmed', intentId: command.intentId };
        }
        const checks = command.preconditions || [];
        for (const check of checks) {
          const remote = projection.data?.[check.kind]?.[check.docId];
          for (const path of check.paths || []) {
            const read = value => path.split('.').reduce((acc, key) => acc?.[key], value);
            if (JSON.stringify(read(remote)) !== JSON.stringify(read(check.expected))) {
              return { status: 'conflict', intentId: command.intentId, conflicts: check };
            }
          }
        }
        if (submitted.length === 2) projection = projectionFor(s2);
        return { status: 'confirmed', intentId: command.intentId };
      },
    };
    const bridge = createActionBridge({
      scope,
      getState: () => current,
      getProjection: () => projection,
      repository,
    });

    const firstToken = bridge.begin('add-assunto');
    current = s1;
    const first = bridge.end(firstToken);
    const secondToken = bridge.begin('add-assunto');
    current = s2;
    const second = bridge.end(secondToken);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(submitted).toHaveLength(1);
    projection = projectionFor(s1);
    releaseFirst();
    await first;
    await second;
    expect(submitted).toHaveLength(2);
    expect(submitted[1].preconditions[0]).toMatchObject({ kind: 'disciplinas', docId: 'disc-rapid', paths: ['assuntos'] });
  });

  it('no_action_bridge_means_no_write', async () => {
    const before = createBaseState();
    const repository = repositoryDouble();
    const bridge = createActionBridge({
      scope,
      getState: () => before,
      getProjection: () => projectionFor(before),
      repository,
    });
    const dispose = installActionBridgeForHarness(bridge);
    dispose();

    const token = beginAction('save-edital');
    await endAction(token);

    expect(token).toBeNull();
    expect(repository.submitted).toEqual([]);
  });

  it('dispatcher_brackets_the_registered_data_action', async () => {
    const before = createBaseState();
    let current = before;
    const repository = repositoryDouble();
    const bridge = createActionBridge({
      scope,
      getState: () => current,
      getProjection: () => projectionFor(before),
      repository,
    });
    const dispose = installActionBridgeForHarness(bridge);
    registerAction('save-edital', () => {
      current = createBaseState({ editais: [createEdital({ id: 'ed-dispatcher' })] });
    });
    setupActionDispatcher();
    const button = document.createElement('button');
    button.dataset.action = 'save-edital';
    document.body.append(button);

    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(repository.submitted).toHaveLength(1);
    expect(repository.submitted[0]).toMatchObject({ action: 'create', kind: 'editais', docId: 'ed-dispatcher' });
    button.remove();
    dispose();
  });

  it('sync_end_rejection_is_captured_without_unhandled_rejection', async () => {
    const errors = [];
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onUnhandled = reason => errors.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const bridge = {
      begin: () => ({}),
      end: async () => { throw new Error('sensitive repository payload'); },
    };
    const dispose = installActionBridgeForHarness(bridge);

    const result = invokeActionHandler('save-edital', null, null, () => 23);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(result).toBe(23);
    expect(errors).toEqual([]);
    expect(warnings).toHaveBeenCalledWith(expect.stringMatching(/status=attention/));
    expect(warnings.mock.calls.flat().join(' ')).not.toContain('sensitive repository payload');
    dispose();
    process.off('unhandledRejection', onUnhandled);
    warnings.mockRestore();
  });

  it('async_handler_rejection_is_captured_without_unhandled_rejection', async () => {
    const errors = [];
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onUnhandled = reason => errors.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const bridge = { begin: () => ({}), end: async () => null };
    const dispose = installActionBridgeForHarness(bridge);

    await expect(invokeActionHandler('save-edital', null, null, async () => {
      throw new Error('async handler rejected');
    })).resolves.toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(errors).toEqual([]);
    expect(warnings).toHaveBeenCalledWith(expect.stringMatching(/status=attention/));
    dispose();
    process.off('unhandledRejection', onUnhandled);
    warnings.mockRestore();
  });

  it('bridge_absent_preserves_legacy_handler_return', () => {
    const expected = { legacy: true };
    const expectedPromise = Promise.resolve(expected);

    const legacyReturn = invokeActionHandler('save-edital', null, null, () => expectedPromise);

    expect(legacyReturn).toBe(expectedPromise);
  });
});

describe('simple domain action allowlist', () => {
  it('captures planning and derived-event mutations introduced through real actions', () => {
    expect(isDomainAction('remover-planejamento')).toBe(true);
    expect(isDomainAction('rf-plan-delete')).toBe(false);
    expect(isDomainAction('restaurar-planejamento-arquivado')).toBe(true);
    expect(isDomainAction('clear-ciclo-events')).toBe(true);
    expect(isDomainAction('rf-quick-mark')).toBe(true);
    expect(isDomainAction('run-lesson-mapper')).toBe(true);
    expect(isDomainAction('toggle-aula-dashboard')).toBe(true);
    expect(isDomainAction('excluir-analise-banca')).toBe(true);
    expect(isDomainAction('rf-apply-draft')).toBe(true);
  });
});
