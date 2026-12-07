// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import {
  buildPlanCommand,
  deriveRetaFinalEventId,
  materializeSimpleRetaFinalEvents,
  validatePlanImport,
} from '../../src/js/sync/simple/reta-final.js';
import { createProjection, getCompleteness, toViewState } from '../../src/js/sync/simple/projection.js';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';

const scope = { uid: 'reta-user', generation: 'reta-generation' };

function block(id, overrides = {}) {
  return {
    id,
    discId: 'disc-1',
    topicos: [{ assId: 'ass-1', aulaId: null }],
    minutos: 60,
    ordem: 0,
    data: '2026-12-08',
    dataOriginal: '2026-12-08',
    dataPlanejada: '2026-12-08',
    status: 'pendente',
    rolagens: 0,
    ...overrides,
  };
}

function plan(id, blocks = [block(`${id}-block`)]) {
  return {
    ativo: true,
    tipo: 'reta_final',
    planId: id,
    schemaVersionRetaFinal: 2,
    revision: 1,
    updatedAt: '2026-12-07T12:00:00.000Z',
    retaFinal: {
      nome: id,
      dataFinal: '2026-12-31',
      minutosPadrao: 60,
      blocos: blocks,
    },
  };
}

function v2Payload(id, blocks = [block(`${id}-block`)]) {
  return {
    versao: 2,
    tipo: 'reta_final',
    nome: id,
    planId: id,
    exportRevision: 1,
    dataFinal: '2026-12-31',
    minutosPadrao: 60,
    blocos: blocks.map(({ id: blockId, discId, topicos, minutos, dataPlanejada, dataOriginal }) => ({
      id: blockId,
      discId,
      topicos,
      minutos,
      dataPlanejada,
      dataOriginal,
    })),
  };
}

function legacyPayload(name = 'Plano B') {
  return {
    versao: 1,
    nome: name,
    dataFinal: '2026-12-31',
    minutosPadrao: 60,
    dias: [{ data: '2026-12-08', blocos: [{ disciplina: 'Direito Penal', topicos: ['Crimes'] }] }],
  };
}

function projectionFor(currentPlan, extras = {}) {
  return {
    completeness: { complete: true },
    data: {
      ...normalizeStateRecords({ planejamento: currentPlan, ...extras }),
      disciplinas: {
        'disc-1': {
          id: 'disc-1', nome: 'Direito Penal', editalId: 'ed-1', position: 0,
          assuntos: [{ id: 'ass-1', nome: 'Crimes' }], aulas: [],
        },
        ...(extras.disciplinas || {}),
      },
    },
  };
}

function rejected(result) {
  expect(result).toMatchObject({ kind: 'domainRejection', status: 'rejected', writes: [] });
}

describe('simple Reta Final commands', () => {
  it('invalid_replace_keeps_a', () => {
    const current = plan('A');
    const before = structuredClone(current);
    const result = buildPlanCommand({
      scope, intentId: 'replace-invalid', action: 'replace', currentPlan: current,
      payload: { ...v2Payload('B'), blocos: [{ ...v2Payload('B').blocos[0], discId: '' }] },
      projection: projectionFor(current),
    });

    rejected(result);
    expect(current).toEqual(before);
  });

  it('explicit_delete_then_invalid_import_keeps_deleted', () => {
    const current = plan('A');
    const projection = projectionFor(current);
    const deletion = buildPlanCommand({ scope, intentId: 'delete-A', action: 'delete', currentPlan: current, projection });
    const invalidImport = buildPlanCommand({
      scope, intentId: 'import-invalid-B', action: 'import', currentPlan: null,
      payload: { ...v2Payload('B'), planId: '' }, projection: projectionFor(null),
    });

    expect(deletion.writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'delete', kind: 'meta', docId: 'planejamento' }),
      expect.objectContaining({ action: 'delete', kind: 'retaFinalBlocos', docId: 'A-block' }),
    ]));
    rejected(invalidImport);
    expect(invalidImport.writes).toEqual([]);
  });

  it('limit_rejection_zero_mutations', () => {
    const current = plan('A');
    const oversized = { ...v2Payload('B'), blocos: Array.from({ length: 257 }, (_, index) => ({
      ...v2Payload('B').blocos[0], id: `b-${index}`, ordem: index,
    })) };
    const validation = validatePlanImport(oversized, 256);
    const result = buildPlanCommand({
      scope, intentId: 'import-too-large', action: 'import', currentPlan: null,
      payload: oversized, projection: projectionFor(null),
    });

    expect(validation.ok).toBe(false);
    rejected(result);
    expect(current.retaFinal.blocos).toHaveLength(1);
    expect(result.writes).toEqual([]);
  });

  it('existing_large_plan_not_truncated', () => {
    const blocks = Array.from({ length: 300 }, (_, index) => block(`old-${index}`, { ordem: index }));
    const records = normalizeStateRecords({ planejamento: plan('large-A', blocks) });

    expect(Object.keys(records.retaFinalBlocos)).toHaveLength(300);
    expect(records.meta.planejamento.retaFinal.blocos).toHaveLength(300);
    expect(records.meta.planejamento.retaFinal.blocos.every((item) => item === null)).toBe(true);
  });

  it('associated_history_preserved', () => {
    const current = plan('A');
    const history = [{ id: 'session-1', rfBlocoId: 'A-block', status: 'estudei', tempoAcumulado: 1200 }];
    const result = buildPlanCommand({
      scope, intentId: 'replace-A-with-B', action: 'replace', currentPlan: current,
      payload: v2Payload('B'), projection: projectionFor(current, {
        eventos: history,
        revisoes: [{ id: 'revision-1', planId: 'A' }],
        arquivo: [{ id: 'archive-1', planId: 'A' }],
      }),
    });

    expect(result.writes.every((write) => write.kind !== 'eventos')).toBe(true);
    expect(result.writes.find((write) => write.docId === '$root')).toBeUndefined();
  });

  it('interrupted_publication_not_visible', async () => {
    const oldBlocks = Array.from({ length: 300 }, (_, index) => block(`old-${index}`, { ordem: index }));
    const newBlocks = Array.from({ length: 256 }, (_, index) => block(`new-${index}`, { ordem: index }));
    const current = plan('large-A', oldBlocks);
    const result = buildPlanCommand({
      scope, intentId: 'replace-large', action: 'replace', currentPlan: current,
      payload: v2Payload('large-B', newBlocks), projection: projectionFor(current),
    });

    expect(result.kind).toBe('domainPublication');
    expect(result.publicationId).toBeTruthy();
    expect(result.manifest.stages.length).toBeGreaterThan(1);
    expect(result.stage).toHaveLength(result.manifest.stages.length);
    expect(result.stageManifest).toMatchObject({ writes: [expect.objectContaining({ kind: 'publicationStaging' })] });
    expect(result.stage.every(command => command.writes.every(write => write.kind === 'publicationStaging'))).toBe(true);
    expect(result.abort.command).toMatchObject({ writes: expect.any(Array) });
    expect(result.stage.every((command) => command.writes.every((write) => write.kind === 'publicationStaging'))).toBe(true);
    await expect(result.activate.afterStagesConfirmed([]))
      .resolves.toMatchObject({ kind: 'domainRejection', writes: [] });
    const receipts = [
      { intentId: result.stageManifest.intentId, status: 'confirmed', digest: result.activate.requires[0].digest },
      ...result.stage.map((command, index) => ({
        intentId: command.intentId, status: 'confirmed', digest: result.manifest.stages[index].digest,
      })),
    ];
    const staged = new Map([
      ...result.stageManifest.writes,
      ...result.stage.flatMap(command => command.writes),
    ].map(write => [write.docId, write.data]));
    const activation = await result.activate.afterStagesConfirmed(receipts, async docId => staged.get(docId));
    const activationStagingWrites = activation.writes.filter(write => write.kind === 'publicationStaging');
    expect(activationStagingWrites.every(write => write.action === 'delete')).toBe(true);
    expect(activationStagingWrites).toHaveLength(result.manifest.stages.length + 1);
    expect(activation.writes.some((write) => write.docId === 'planejamento')).toBe(true);
  });

  it('old_a_never_resurrected', () => {
    const current = plan('A');
    const replacement = buildPlanCommand({
      scope, intentId: 'replace-A-B', action: 'replace', currentPlan: current,
      payload: v2Payload('B'), projection: projectionFor(current),
    });
    const nextPlan = plan('B', [block('B-block')]);
    const nextProjection = projectionFor(nextPlan);
    const retry = buildPlanCommand({
      scope, intentId: 'replace-A-B', action: 'replace', currentPlan: nextPlan,
      payload: v2Payload('B'), projection: nextProjection,
    });

    expect(replacement.writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'delete', kind: 'retaFinalBlocos', docId: 'A-block' }),
    ]));
    expect(retry).toBeNull();
    expect(retry?.writes || []).not.toContainEqual(expect.objectContaining({ docId: 'A-block', action: 'create' }));
  });

  it('stable_block_event_ids', () => {
    const payload = v2Payload('plan-stable');
    expect(validatePlanImport(payload, 256).ok).toBe(true);
    const first = buildPlanCommand({
      scope, intentId: 'legacy-import-1', action: 'import', currentPlan: null,
      payload, projection: projectionFor(null),
    });
    const retry = buildPlanCommand({
      scope, intentId: 'legacy-import-1', action: 'import', currentPlan: null,
      payload, projection: projectionFor(null),
    });

    expect(first.writes).toEqual(retry.writes);
    expect(first.writes.filter((write) => write.kind === 'eventos')).toEqual([]);
    expect(first.writes.find((write) => write.kind === 'retaFinalBlocos')?.docId).toBe('plan-stable-block');
  });

  it('stable_event_id_survives_retry_and_reload', () => {
    const eventId = deriveRetaFinalEventId({ planId: 'plan-stable', blockId: 'block-stable' });
    const first = materializeSimpleRetaFinalEvents(plan('plan-stable', [block('block-stable')]), [], {
      today: '2026-12-08',
    });
    const reloaded = materializeSimpleRetaFinalEvents(
      plan('plan-stable', [block('block-stable')]), structuredClone(first.events),
      { today: '2026-12-08' },
    );

    expect(eventId).toBe(deriveRetaFinalEventId({ planId: 'plan-stable', blockId: 'block-stable' }));
    expect(first.events).toHaveLength(1);
    expect(first.events[0]).toMatchObject({ id: eventId, rfBlocoId: 'block-stable', isAutoGenerated: true });
    expect(reloaded.events).toHaveLength(1);
    expect(reloaded.events[0].id).toBe(eventId);
  });

  it('publication_staging_is_not_projected_or_subscribed_as_domain', async () => {
    const stagingRecord = { publicationId: 'publication-1', digest: 'stage-hash' };
    const projection = createProjection({
      scope,
      expectedKinds: ['meta', 'eventos', 'retaFinalBlocos'],
      baseline: { complete: true, data: {
        meta: {}, eventos: {}, retaFinalBlocos: {}, publicationStaging: { 'stage-0': stagingRecord },
      } },
    });
    expect(getCompleteness(projection).complete).toBe(false);
    expect(getCompleteness(projection).missingKinds).toEqual(['meta', 'eventos', 'retaFinalBlocos']);
    expect(projection.data).not.toHaveProperty('publicationStaging');
    expect(projection.baselineData).not.toHaveProperty('publicationStaging');
    const view = toViewState(projection, {
      eventos: [], meta: {}, retaFinalBlocos: {}, publicationStaging: [stagingRecord],
    });
    expect(view).not.toHaveProperty('publicationStaging');
    expect(() => createProjection({ scope, expectedKinds: ['publicationStaging'] }))
      .toThrow(/not a projected domain kind/);

    const subscriptions = [];
    const backendWriteKinds = [];
    const repository = createSimpleRepository({
      db: {}, scope,
      recovery: {
        async saveRecoveryDraft() {}, async reconcileRecoveryDraft() {}, async listRecoveryDrafts() { return []; },
      },
      firestore: {
        doc: (_db, ...segments) => ({ path: segments.join('/') }),
        collection: (_db, ...segments) => ({ path: segments.join('/') }),
        async setDoc(ref) { backendWriteKinds.push(ref.path.split('/').at(-2)); },
        async updateDoc(ref) { backendWriteKinds.push(ref.path.split('/').at(-2)); },
        async deleteDoc(ref) { backendWriteKinds.push(ref.path.split('/').at(-2)); },
        writeBatch() { return { set() { return this; }, update() { return this; }, delete() { return this; }, async commit() {} }; },
        onSnapshot(ref) { subscriptions.push(ref.path); return () => {}; },
        async waitForPendingWrites() {},
      },
    });
    await expect(repository.submit({
      intentId: 'stage-1', action: 'create', kind: 'publicationStaging',
      docId: 'publication-1-stage-0', data: { publicationId: 'publication-1' },
    })).resolves.toMatchObject({ status: 'confirmed' });
    repository.subscribe('meta', () => {});

    expect(subscriptions).toEqual([`users/${scope.uid}/v1SimpleNamespaces/${scope.generation}/meta`]);
    expect(() => repository.subscribe('publicationStaging', () => {})).toThrow(/allowlisted kind/);
    expect(backendWriteKinds).toEqual(['publicationStaging']);
  });
});
