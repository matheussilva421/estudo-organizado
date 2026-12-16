import { describe, expect, it, vi } from 'vitest';
import { createBaseState, createDisciplina, createEdital } from '../helpers/state-builders.js';

const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];
const SCOPE = { uid: 'runtime-user', generation: 'runtime-generation' };

function stateWithTopics(topics) {
  return createBaseState({
    editais: [createEdital({
      id: 'ed-rapid',
      disciplinas: [createDisciplina({
        id: 'disc-rapid',
        assuntos: topics.map(id => ({
          id, nome: id, concluido: false, revisoesFetas: [], adiamentos: 0, linkedAulaIds: [],
        })),
        aulas: [],
      })],
    })],
  });
}

function setPath(target, path, value) {
  const segments = path.split('.');
  let current = target;
  for (const segment of segments.slice(0, -1)) {
    if (!current[segment] || typeof current[segment] !== 'object') current[segment] = {};
    current = current[segment];
  }
  const last = segments.at(-1);
  if (value === null) delete current[last];
  else current[last] = structuredClone(value);
}

describe('simple runtime local projections', () => {
  it('does not overwrite queued local actions when a remote snapshot arrives', async () => {
    vi.resetModules();
    const { normalizeStateRecords } = await import('../../src/js/sync/simple/domain-commands.js');
    const { beginAction, endAction } = await import('../../src/js/sync/simple/action-bridge.js?v=8.37');
    const s0 = stateWithTopics([]);
    const s1 = stateWithTopics(['ass-1']);
    const s2 = stateWithTopics(['ass-1', 'ass-2']);
    const s3 = stateWithTopics(['ass-1', 'ass-2', 'ass-3']);
    let current = structuredClone(s0);
    const remoteRecords = normalizeStateRecords(s0);
    const listeners = new Map();
    const submitted = [];
    const conflicts = [];
    let firstCommand = null;
    let confirmFirst = null;

    const emitKind = kind => {
      const callback = listeners.get(kind);
      callback?.({
        uid: SCOPE.uid,
        generation: SCOPE.generation,
        kind,
        documents: Object.entries(remoteRecords[kind]).map(([id, data]) => ({
          id, data: structuredClone(data),
        })),
        changes: [],
        metadata: { fromCache: false, hasPendingWrites: false },
      });
    };

    const applyToRemote = command => {
      const writes = Array.isArray(command.writes) ? command.writes : [command];
      for (const write of writes) {
        if (write.action === 'create') remoteRecords[write.kind][write.docId] = structuredClone(write.data);
        if (write.action === 'delete') delete remoteRecords[write.kind][write.docId];
        if (write.action === 'patch') {
          remoteRecords[write.kind][write.docId] ||= {};
          for (const [path, value] of Object.entries(write.changes || {})) {
            setPath(remoteRecords[write.kind][write.docId], path, value);
          }
        }
        emitKind(write.kind);
      }
    };

    const repository = {
      scope: { ...SCOPE },
      subscribe(kind, callback) {
        listeners.set(kind, callback);
        return () => listeners.delete(kind);
      },
      getWriteRevision: () => submitted.length,
      async confirmPending() { return { status: 'confirmed' }; },
      async listRecoveryDrafts() { return structuredClone(conflicts); },
      async saveRecoveryDraft(command) { conflicts.push(command); return { status: 'preserved' }; },
      async preserveConflict(command) {
        conflicts.push(command);
        return { status: 'conflict', intentId: command.intentId, conflicts: command.conflicts };
      },
      async submit(command) {
        submitted.push(command);
        if (submitted.length === 1) {
          firstCommand = command;
          return new Promise(resolve => { confirmFirst = resolve; });
        }
        applyToRemote(command);
        return { status: 'confirmed', intentId: command.intentId };
      },
    };

    vi.doMock('../../src/js/sync/simple/session.js?v=8.37', () => ({
      openSimpleSession({ services, scope }) {
        scope.uid = SCOPE.uid;
        scope.epoch = 1;
        scope.onIdentityChange({ uid: SCOPE.uid, epoch: 1 });
        return { mode: 'simple', scope, db: services.db, dispose() {} };
      },
    }));
    vi.doMock('../../src/js/sync/simple/repository.js?v=8.37', () => ({
      createSimpleRepository: () => repository,
    }));
    vi.doMock('../../src/js/sync/simple/legacy-recovery.js', () => ({
      discoverLegacyReturn: vi.fn(async () => null),
      preserveLegacyReturn: vi.fn(async () => ({ preserved: 0 })),
    }));

    const { startSimpleRuntime } = await import('../../src/js/sync/simple/runtime.js?runtime-pending-test');
    const runtime = await startSimpleRuntime({
      services: { db: {} },
      uid: SCOPE.uid,
      generationId: SCOPE.generation,
      getState: () => current,
      applyState: next => { current = next; },
      onStatus: vi.fn(),
      onError: error => { throw error; },
      readyTimeoutMs: 1_000,
    });
    try {
      for (const kind of KINDS) emitKind(kind);
      await runtime.ready;

      const firstToken = beginAction('add-assunto');
      current = structuredClone(s1);
      const first = endAction(firstToken);
      await vi.waitFor(() => expect(submitted).toHaveLength(1));

      const secondToken = beginAction('add-assunto');
      current = structuredClone(s2);
      const second = endAction(secondToken);
      expect(submitted).toHaveLength(1);

      applyToRemote(firstCommand);
      confirmFirst({ status: 'confirmed', intentId: firstCommand.intentId });
      const thirdToken = beginAction('add-assunto');
      const topicsBeforeThird = structuredClone(current)
        .editais[0].disciplinas[0].assuntos.map(topic => topic.id);
      current = structuredClone(s3);
      const third = endAction(thirdToken);

      const results = await Promise.all([first, second, third]);
      expect(topicsBeforeThird).toEqual(['ass-1', 'ass-2']);
      expect(results.map(result => result.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
      expect(conflicts).toEqual([]);
      expect(remoteRecords.disciplinas['disc-rapid'].assuntos.map(topic => topic.id))
        .toEqual(['ass-1', 'ass-2', 'ass-3']);
      expect(current.editais[0].disciplinas[0].assuntos.map(topic => topic.id))
        .toEqual(['ass-1', 'ass-2', 'ass-3']);
    } finally {
      await runtime.dispose();
      vi.doUnmock('../../src/js/sync/simple/session.js?v=8.37');
      vi.doUnmock('../../src/js/sync/simple/repository.js?v=8.37');
      vi.doUnmock('../../src/js/sync/simple/legacy-recovery.js');
    }
  });

  it('refreshes draft plan metadata and clears stale blocking results on a newer server snapshot', async () => {
    vi.resetModules();
    const { normalizeStateRecords } = await import('../../src/js/sync/simple/domain-commands.js');
    const { beginAction, endAction } = await import('../../src/js/sync/simple/action-bridge.js?v=8.37');
    const currentPlanId = 'rfplan_current';
    const currentStateWithPlan = () => {
      const value = stateWithTopics([]);
      value.planejamento = {
        ativo: true, tipo: 'reta_final', planId: currentPlanId, revision: 0,
        retaFinal: { nome: 'Reta atual', blocos: [] },
      };
      return value;
    };
    let current = currentStateWithPlan();
    const oldDraft = {
      uid: SCOPE.uid, generation: SCOPE.generation, intentId: 'simple_old',
      createdAt: '2026-12-12T23:08:17.905Z',
      command: {
        uid: SCOPE.uid, generation: SCOPE.generation, intentId: 'simple_old',
        action: 'remover-planejamento', writes: [],
        conflicts: [{
          kind: 'retaFinalBlocos', docId: 'rf_old_1', path: '$record',
          reason: 'delete-vs-edit', local: null, remote: { notas: 'PRIVATE' },
        }],
        recoveryDraft: {
          uid: SCOPE.uid, generation: SCOPE.generation, intentId: 'simple_old',
          action: 'remover-planejamento', conflicts: [], pendingWrites: [], pendingPreconditions: [],
          changes: [
            { kind: 'retaFinalBlocos', docId: 'rf_old_1', before: { id: 'rf_old_1', notas: 'PRIVATE' }, after: undefined },
            { kind: 'retaFinalBlocos', docId: 'rf_old_2', before: { id: 'rf_old_2' }, after: null },
            {
              kind: 'meta', docId: 'planejamento',
              before: {
                planId: 'rfplan_old', tipo: 'reta_final', revision: 0,
                retaFinal: { nome: 'Reta antiga', blocos: [null, null] },
              },
              after: { ativo: false, tipo: null, disciplinas: [], relevancia: {}, horarios: {}, sequencia: [] },
            },
          ],
        },
      },
    };
    const listeners = new Map();
    const drafts = [oldDraft];
    const repository = {
      scope: { ...SCOPE },
      subscribe(kind, callback) {
        listeners.set(kind, callback);
        return () => listeners.delete(kind);
      },
      getWriteRevision: () => 0,
      async confirmPending() { return { status: 'confirmed' }; },
      async listRecoveryDrafts() { return structuredClone(drafts); },
      async saveRecoveryDraft() { return { status: 'preserved' }; },
      async preserveConflict(command) { return { status: 'conflict', intentId: command.intentId, conflicts: [] }; },
      async submit(command) {
        return { status: 'rejected', intentId: command.intentId, error: { code: 'permission-denied' } };
      },
    };
    vi.doMock('../../src/js/sync/simple/session.js?v=8.37', () => ({
      openSimpleSession({ services, scope }) {
        scope.uid = SCOPE.uid;
        scope.epoch = 1;
        scope.onIdentityChange({ uid: SCOPE.uid, epoch: 1 });
        return { mode: 'simple', scope, db: services.db, dispose() {} };
      },
    }));
    vi.doMock('../../src/js/sync/simple/repository.js?v=8.37', () => ({
      createSimpleRepository: () => repository,
    }));
    vi.doMock('../../src/js/sync/simple/legacy-recovery.js', () => ({
      discoverLegacyReturn: vi.fn(async () => null),
      preserveLegacyReturn: vi.fn(async () => ({ preserved: 0 })),
    }));

    const { startSimpleRuntime } = await import('../../src/js/sync/simple/runtime.js?runtime-projection-refresh-test');
    const statuses = [];
    const runtime = await startSimpleRuntime({
      services: { db: {} }, uid: SCOPE.uid, generationId: SCOPE.generation,
      getState: () => current,
      applyState: next => { current = next; },
      onStatus: status => statuses.push(status),
      onError: error => { throw error; },
      readyTimeoutMs: 1_000,
    });
    try {
      await vi.waitFor(() => expect(statuses.some(status =>
        status.recoveryDrafts?.length === 1)).toBe(true));
      const beforePlan = statuses.find(status => status.recoveryDrafts?.length === 1);
      expect(beforePlan.recoveryDrafts[0]).toMatchObject({
        conflictCount: 1,
        changeSummary: [
          { kind: 'meta', action: 'modify', count: 1 },
          { kind: 'retaFinalBlocos', action: 'delete', count: 2 },
        ],
        affectedPlan: {
          planId: 'rfplan_old', affectsCurrentPlan: null,
          removedBlocks: 2, blockCount: 2,
        },
      });

      const emitKind = (kind, documents = []) => listeners.get(kind)?.({
        uid: SCOPE.uid, generation: SCOPE.generation, kind, documents, changes: [],
        metadata: { fromCache: false, hasPendingWrites: false },
      });
      const emitState = state => {
        const records = normalizeStateRecords(state);
        for (const kind of KINDS) {
          emitKind(kind, Object.entries(records[kind]).map(([id, data]) => ({ id, data })));
        }
      };
      emitState(current);
      await runtime.ready;
      await vi.waitFor(() => expect(statuses.at(-1)?.completeness?.complete).toBe(true));
      expect(statuses.at(-1).recoveryDrafts[0].affectedPlan).toMatchObject({
        planId: 'rfplan_old', affectsCurrentPlan: false,
      });

      drafts.length = 0;
      await runtime.refreshRecoveryDrafts();
      await vi.waitFor(() => expect(statuses.at(-1)).toMatchObject({
        state: 'synced', recoveryDrafts: [],
      }));

      const token = beginAction('add-assunto');
      const afterRejected = structuredClone(current);
      afterRejected.editais[0].disciplinas[0].assuntos = [{
        id: 'ass-runtime', nome: 'Tópico sintético', concluido: false,
        revisoesFetas: [], adiamentos: 0, linkedAulaIds: [],
      }];
      current = afterRejected;
      const outcome = await endAction(token);
      expect(outcome.status).toBe('rejected');
      await vi.waitFor(() => expect(statuses.some(status =>
        status.result?.status === 'rejected')).toBe(true));
      expect(statuses.find(status => status.result?.status === 'rejected').state)
        .toBe('attention');

      const beforeSnapshotEmit = statuses.length;
      emitKind('editais', Object.entries(normalizeStateRecords(afterRejected).editais)
        .map(([id, data]) => ({ id, data })));
      await vi.waitFor(() => expect(statuses.length).toBeGreaterThan(beforeSnapshotEmit));
      const afterSnapshot = statuses.at(-1);
      expect(afterSnapshot).toMatchObject({
        state: 'synced', label: 'Tudo sincronizado', result: null,
        lastOperationResult: { status: 'rejected', error: { code: 'permission-denied' } },
      });

      await runtime.recordManualResult({ state: 'confirmed', detail: 'Dados atualizados na nuvem.' });
      expect(statuses.at(-1)).toMatchObject({
        state: 'synced',
        result: null,
        manualResult: { state: 'confirmed', detail: 'Dados atualizados na nuvem.' },
      });
      expect(statuses.at(-1).manualResult.observedAt).toBeTruthy();
    } finally {
      await runtime.dispose();
      vi.doUnmock('../../src/js/sync/simple/session.js?v=8.37');
      vi.doUnmock('../../src/js/sync/simple/repository.js?v=8.37');
      vi.doUnmock('../../src/js/sync/simple/legacy-recovery.js');
    }
  });
});
