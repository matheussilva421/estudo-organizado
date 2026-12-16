// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTransactionalIdb } from './reta-final-draft-idb-helper.js';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import {
  getSimpleStatusSnapshot, setSimpleStatusSnapshot, summarizeRecoveryDrafts,
} from '../../src/js/sync/simple/status-snapshot.js';

const UID = 'incident-user';
const GENERATION = 'gen-incident';
const OLD_PLAN_ID = 'rfplan_old';
const CURRENT_PLAN_ID = 'rfplan_current';
const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones'];

function oldBlocks() {
  return [
    { id: 'rf_old_1', data: '2026-12-07', status: 'concluido', notas: 'PRIVATE NOTE' },
    { id: 'rf_old_2', data: '2026-12-08', status: 'pendente', notas: 'PRIVATE NOTE' },
    { id: 'rf_old_3', data: '2026-12-09', status: 'pendente', notas: 'PRIVATE NOTE' },
  ];
}

function removalCommand(intentId, planId = OLD_PLAN_ID) {
  const blocks = oldBlocks();
  const conflicts = blocks.slice(0, 2).map(block => ({
    kind: 'retaFinalBlocos',
    docId: block.id,
    path: '$record',
    reason: 'delete-vs-edit',
    base: { notas: 'PRIVATE BASE' },
    local: null,
    remote: { notas: 'PRIVATE REMOTE' },
  }));
  const changes = [
    ...blocks.map(block => ({
      kind: 'retaFinalBlocos', docId: block.id,
      before: block, after: undefined,
    })),
    {
      kind: 'meta', docId: 'planejamento',
      before: {
        ativo: true, tipo: 'reta_final', planId, revision: 0,
        retaFinal: {
          nome: 'Reta Final antiga 07/12',
          blocos: blocks.map(() => null),
        },
      },
      after: {
        ativo: false, tipo: null, disciplinas: [], relevancia: {},
        horarios: {}, sequencia: [],
      },
    },
  ];
  return {
    uid: UID, generation: GENERATION, intentId, action: 'remover-planejamento',
    writes: [], conflicts,
    recoveryDraft: {
      uid: UID, generation: GENERATION, intentId, action: 'remover-planejamento',
      changes, conflicts, pendingWrites: [], pendingPreconditions: [],
    },
  };
}

function activeBlocks() {
  return [
    { id: 'rf_current_1', status: 'concluido', data: '2026-12-14' },
    { id: 'rf_current_2', status: 'concluido', data: '2026-12-15' },
    { id: 'rf_current_3', status: 'pendente', data: '2026-12-16' },
    { id: 'rf_current_4', status: 'pendente', data: '2026-12-17' },
  ];
}

function activeProjection(blocks = activeBlocks()) {
  return {
    data: {
      meta: {
        planejamento: {
          ativo: true, tipo: 'reta_final', planId: CURRENT_PLAN_ID, revision: 1,
          retaFinal: { nome: 'Reta Final ativa', blocos: blocks.map(() => null) },
        },
      },
      retaFinalBlocos: Object.fromEntries(blocks.map(block => [block.id, block])),
    },
  };
}

async function loadRecovery() {
  vi.resetModules();
  return import('../../src/js/sync/simple/recovery.js');
}

function dummyFirestore({ pendingWrite = false } = {}) {
  const state = { calls: [], resolveWrite: null };
  const noWrite = () => { throw new Error('unexpected Firestore write'); };
  const firestore = {
    doc: (_db, ...segments) => ({ path: segments.join('/') }),
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    setDoc: () => {
      state.calls.push('setDoc');
      if (!pendingWrite) return Promise.resolve();
      return new Promise(resolve => { state.resolveWrite = resolve; });
    },
    updateDoc: noWrite,
    deleteDoc: noWrite,
    writeBatch: () => ({ set: noWrite, update: noWrite, delete: noWrite, commit: noWrite }),
    runTransaction: noWrite,
    onSnapshot: () => () => {},
    waitForPendingWrites: async () => {},
  };
  return { firestore, state };
}

beforeEach(() => {
  globalThis.indexedDB = createTransactionalIdb({ version: 0 }).indexedDB;
  setSimpleStatusSnapshot({
    state: 'attention', label: 'Atenção necessária', detail: 'reset', recoveryDrafts: [],
  });
});

afterEach(() => {
  delete globalThis.indexedDB;
  vi.resetModules();
});

describe('personal sync recovery incident', () => {
  it('persists two removal drafts across reload and describes them as previous-plan conflicts', async () => {
    let recovery = await loadRecovery();
    await recovery.saveRecoveryDraft(removalCommand('simple_old_1'));
    await new Promise(resolve => setTimeout(resolve, 5));
    await recovery.saveRecoveryDraft(removalCommand('simple_old_2'));

    recovery = await loadRecovery();
    const drafts = await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION });
    expect(drafts.map(draft => draft.intentId)).toEqual(['simple_old_1', 'simple_old_2']);
    expect(drafts.every(draft => draft.createdAt && draft.command.action === 'remover-planejamento')).toBe(true);

    const summarized = summarizeRecoveryDrafts(drafts, activeProjection());
    expect(summarized).toHaveLength(2);
    for (const draft of summarized) {
      expect(draft).toMatchObject({
        action: 'remover-planejamento',
        conflicts: expect.any(Array),
        conflictCount: 2,
        conflictReasons: [{ reason: 'delete-vs-edit', count: 2 }],
        conflictKinds: [{ kind: 'retaFinalBlocos', count: 2 }],
        changesCount: 4,
        changeSummary: [
          { kind: 'meta', action: 'modify', count: 1 },
          { kind: 'retaFinalBlocos', action: 'delete', count: 3 },
        ],
        affectedPlan: {
          planId: OLD_PLAN_ID,
          name: 'Reta Final antiga 07/12',
          tipo: 'reta_final', revision: 0, blockCount: 3, removedBlocks: 3,
          affectsCurrentPlan: false,
        },
        confirmationState: 'unconfirmed',
      });
    }
    const serialized = JSON.stringify(summarized);
    expect(serialized).not.toContain('PRIVATE NOTE');
    expect(serialized).not.toContain('PRIVATE BASE');
    expect(serialized).not.toContain('PRIVATE REMOTE');

    setSimpleStatusSnapshot({
      state: 'attention', label: 'Atenção necessária',
      detail: 'Há alterações em conflito. Revise os itens pendentes.',
      recoveryDrafts: summarized,
    });
    const snapshot = getSimpleStatusSnapshot();
    expect(snapshot.conflictCount).toBe(2);
    expect(snapshot.recoveryDrafts.map(draft => draft.intentId))
      .toEqual(['simple_old_1', 'simple_old_2']);
    expect(snapshot.recoveryDrafts.every(draft => draft.affectedPlan.affectsCurrentPlan === false))
      .toBe(true);
  });

  it('flags a current-plan draft, preserves active completed blocks and keeps legacy config outside Simple', async () => {
    const command = removalCommand('simple_current_1', CURRENT_PLAN_ID);
    const summarized = summarizeRecoveryDrafts([
      { ...command, createdAt: '2026-12-16T10:00:00.000Z' },
    ], activeProjection());
    expect(summarized[0].affectedPlan).toMatchObject({
      planId: CURRENT_PLAN_ID, affectsCurrentPlan: true, blockCount: 3, removedBlocks: 3,
    });

    const projection = activeProjection();
    const beforeActive = JSON.stringify(projection.data);
    const completed = projection.data.retaFinalBlocos;
    const completedBefore = Object.values(completed).filter(block => block.status === 'concluido').length;
    const currentRecords = normalizeStateRecords({
      planejamento: {
        ...projection.data.meta.planejamento,
        retaFinal: { ...projection.data.meta.planejamento.retaFinal, blocos: activeBlocks() },
      },
      config: {
        globalSyncPaused: true,
        firestoreSync: { enabled: false, mode: 'shadow' },
        cfToken: 'PRIVATE TOKEN',
        editalOrder: ['ed-1'],
      },
    });
    expect(currentRecords.meta.config).toEqual({ editalOrder: ['ed-1'] });
    expect(currentRecords.meta.config).not.toHaveProperty('globalSyncPaused');
    expect(currentRecords.meta.config).not.toHaveProperty('firestoreSync');
    expect(JSON.stringify(currentRecords.meta.config)).not.toContain('PRIVATE TOKEN');
    expect(JSON.stringify(projection.data)).toBe(beforeActive);
    expect(Object.values(projection.data.retaFinalBlocos)
      .filter(block => block.status === 'concluido')).toHaveLength(completedBefore);
    expect(completedBefore).toBe(2);
    expect(Object.keys(projection.data.retaFinalBlocos)).toHaveLength(4);
  });

  it('discards only the selected draft and never replays or changes the active plan', async () => {
    const recovery = await loadRecovery();
    await recovery.saveRecoveryDraft(removalCommand('simple_old_1'));
    await recovery.saveRecoveryDraft(removalCommand('simple_old_2'));
    const { firestore } = dummyFirestore();
    const repository = createSimpleRepository({
      db: {}, scope: { uid: UID, generation: GENERATION }, recovery, firestore,
    });
    const projection = activeProjection();
    const remoteBefore = JSON.stringify(projection.data);

    expect(await repository.reapplyConditionalOfflineDrafts()).toEqual([]);
    expect(await repository.confirmPending()).toEqual({ status: 'confirmed' });
    expect((await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION }))).toHaveLength(2);
    expect(JSON.stringify(projection.data)).toBe(remoteBefore);

    await expect(repository.discardRecoveryDraft('simple_old_1'))
      .resolves.toEqual({ status: 'confirmed', intentId: 'simple_old_1' });
    expect((await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION }))
      .map(draft => draft.intentId)).toEqual(['simple_old_2']);
    expect(JSON.stringify(projection.data)).toBe(remoteBefore);

    await expect(repository.discardRecoveryDraft('simple_old_2'))
      .resolves.toEqual({ status: 'confirmed', intentId: 'simple_old_2' });
    expect(await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION })).toEqual([]);
    expect(JSON.stringify(projection.data)).toBe(remoteBefore);
    expect(Object.values(projection.data.retaFinalBlocos)
      .filter(block => block.status === 'concluido')).toHaveLength(2);
    setSimpleStatusSnapshot({
      state: 'synced', label: 'Tudo sincronizado', detail: 'Dados atualizados na nuvem',
      recoveryDrafts: [],
    });
    expect(getSimpleStatusSnapshot()).toMatchObject({
      recoveryDrafts: [], conflictCount: 0, state: 'sincronizado',
    });
  });

  it('protects a draft while its original submission is still active', async () => {
    const recovery = await loadRecovery();
    const command = {
      uid: UID, generation: GENERATION, intentId: 'simple_inflight',
      action: 'create', kind: 'eventos', docId: 'ev-inflight',
      data: { id: 'ev-inflight', titulo: 'Evento sintético' },
    };
    await recovery.saveRecoveryDraft(command);
    const { firestore, state } = dummyFirestore({ pendingWrite: true });
    const repository = createSimpleRepository({
      db: {}, scope: { uid: UID, generation: GENERATION }, recovery, firestore,
    });
    const submission = repository.submit(command);
    await vi.waitFor(() => expect(state.resolveWrite).toBeTypeOf('function'));

    await expect(repository.discardRecoveryDraft('simple_inflight'))
      .rejects.toMatchObject({ code: 'draft-write-pending' });
    expect((await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION })))
      .toHaveLength(1);

    state.resolveWrite();
    await expect(submission).resolves.toMatchObject({ status: 'confirmed' });
    expect(await recovery.listRecoveryDrafts({ uid: UID, generation: GENERATION })).toEqual([]);
    expect(state.calls).toEqual(['setDoc']);
    expect(KINDS).toContain(command.kind);
  });
});
