import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';
import { buildPlanCommand } from '../../src/js/sync/simple/reta-final.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const separator = emulatorHost.lastIndexOf(':');
const emulatorAvailable = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const projectId = 'demo-simple-reta-final';
let environment;

function fixturePlan(id, count) {
  return {
    ativo: true, tipo: 'reta_final', planId: id, schemaVersionRetaFinal: 2,
    revision: 1, updatedAt: '2026-12-07T12:00:00.000Z',
    retaFinal: {
      nome: id, dataFinal: '2026-12-31', minutosPadrao: 60,
      blocos: Array.from({ length: count }, (_, index) => ({
        id: `${id}-block-${index}`, discId: 'disc-synthetic',
        topicos: [{ assId: 'ass-synthetic', aulaId: null }],
        minutos: 60, ordem: index, data: '2026-12-08',
        dataOriginal: '2026-12-08', dataPlanejada: '2026-12-08',
        status: 'pendente', rolagens: 0,
      })),
    },
  };
}

function importPayload(id, count) {
  const plan = fixturePlan(id, count);
  return {
    versao: 2, tipo: 'reta_final', nome: id, planId: id, exportRevision: 1,
    dataFinal: '2026-12-31', minutosPadrao: 60,
    blocos: plan.retaFinal.blocos.map(({ id: blockId, discId, topicos, minutos, dataPlanejada, dataOriginal }) => ({
      id: blockId, discId, topicos, minutos, dataPlanejada, dataOriginal,
    })),
  };
}

function recoveryStub() {
  return {
    async saveRecoveryDraft() {},
    async reconcileRecoveryDraft() { return { status: 'reconciled' }; },
    async listRecoveryDrafts() { return []; },
  };
}

function repository(db, uid) {
  return createSimpleRepository({
    db,
    scope: { uid, generation: 'synthetic-generation' },
    recovery: recoveryStub(),
    firestore: {
      doc, setDoc, updateDoc: async (ref, changes) => setDoc(ref, changes, { merge: true }),
      deleteDoc: async ref => writeBatch(db).delete(ref).commit(),
      collection,
      onSnapshot: () => () => {}, waitForPendingWrites: async () => {},
      writeBatch: dbRef => writeBatch(dbRef),
    },
  });
}

beforeAll(async () => {
  if (!emulatorAvailable) return;
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: emulatorHost.slice(0, separator),
      port: Number(emulatorHost.slice(separator + 1)),
      rules: await readFile('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => { await environment?.cleanup(); });

describe('simple Reta Final against Firestore Emulator rules', () => {
  it.skipIf(!emulatorAvailable)(emulatorAvailable
    ? 'publishes A → delete → B atomically, survives reload and is visible to a second client'
    : 'NOT_RUN: FIRESTORE_EMULATOR_HOST não está definido neste ambiente', async () => {
    await environment.clearFirestore();
    const uid = 'synthetic-user';
    const firstContext = environment.authenticatedContext(uid);
    const secondContext = environment.authenticatedContext(uid);
    const firstDb = firstContext.firestore();
    const secondDb = secondContext.firestore();
    const firstRepository = repository(firstDb, uid);
    const scope = { uid, generation: 'synthetic-generation' };
    const path = (kind, id) => doc(secondDb, 'users', uid, 'v1SimpleNamespaces', scope.generation, kind, id);
    const control = doc(secondDb, 'users', uid, 'v1SimpleControl', 'current');
    const stageId = `retaFinalPublication:rfpub_${'a'.repeat(64)}:stage:0`;
    const unprovisionedStage = {
      contract: 'simple.reta-final-publication-stage.v1',
      publicationId: `rfpub_${'a'.repeat(64)}`, planId: 'plan-rules', revision: 1, index: 0,
      blockIds: ['block-rules'], blocks: [{ id: 'block-rules' }], digest: 'b'.repeat(64),
    };
    await assertFails(setDoc(control, {
      schemaVersion: 1, generationId: scope.generation, state: 'legacy',
    }));
    await assertFails(setDoc(path('publicationStaging', stageId), unprovisionedStage));
    const adminDb = environment.authenticatedContext('synthetic-admin', { admin: true }).firestore();
    const adminControl = doc(adminDb, 'users', uid, 'v1SimpleControl', 'current');
    await setDoc(adminControl, { schemaVersion: 1, generationId: scope.generation, state: 'legacy' });
    await assertFails(updateDoc(control, { state: 'simple' }));
    await assertFails(updateDoc(adminControl, { generationId: 'other-generation' }));
    await updateDoc(adminControl, { state: 'maintenance' });
    await updateDoc(adminControl, { state: 'simple' });
    await setDoc(path('publicationStaging', stageId), unprovisionedStage);
    expect((await getDoc(path('publicationStaging', stageId))).exists()).toBe(true);
    await assertFails(setDoc(path('publicationStaging', 'malformed-stage'), {
      contract: 'simple.reta-final-publication-stage.v1', publicationId: 'not-a-stable-id',
    }));
    const validStage = {
      contract: 'simple.reta-final-publication-stage.v1',
      publicationId: `rfpub_${'a'.repeat(64)}`, planId: 'plan-rules', revision: 1, index: 0,
      blockIds: ['block-rules'], blocks: [{ id: 'block-rules' }], digest: 'b'.repeat(64),
    };
    await assertFails(setDoc(doc(secondDb, 'users', uid, 'v1SimpleNamespaces', 'inactive-generation',
      'publicationStaging', `retaFinalPublication:${validStage.publicationId}:stage:0`), validStage));
    await assertFails(setDoc(doc(secondDb, 'users', 'other-user', 'v1SimpleNamespaces', scope.generation,
      'publicationStaging', `retaFinalPublication:${validStage.publicationId}:stage:0`), validStage));
    const emptyProjection = plan => ({
      complete: true,
      data: normalizeStateRecords(plan ? { planejamento: plan } : {}),
    });

    let command = buildPlanCommand({
      scope, intentId: 'import-A', action: 'import', currentPlan: null,
      payload: importPayload('plan-A', 2), projection: emptyProjection(null),
    });
    await expect(firstRepository.submit(command)).resolves.toMatchObject({ status: 'confirmed' });
    let planA = fixturePlan('plan-A', 2);

    command = buildPlanCommand({
      scope, intentId: 'delete-A', action: 'delete', currentPlan: planA,
      projection: emptyProjection(planA),
    });
    await expect(firstRepository.submit(command)).resolves.toMatchObject({ status: 'confirmed' });
    expect((await getDoc(path('meta', 'planejamento'))).exists()).toBe(false);

    const oldLarge = fixturePlan('old-large', 300);
    // Seed old-large using a local batch to force the documented staging path.
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      const batch = writeBatch(db);
      const records = normalizeStateRecords({ planejamento: oldLarge });
      for (const [id, data] of Object.entries(records.retaFinalBlocos)) {
        batch.set(doc(db, 'users', uid, 'v1SimpleNamespaces', scope.generation, 'retaFinalBlocos', id), data);
      }
      batch.set(doc(db, 'users', uid, 'v1SimpleNamespaces', scope.generation, 'meta', 'planejamento'), records.meta.planejamento);
      await batch.commit();
    });
    const replacement = buildPlanCommand({
      scope, intentId: 'replace-large-with-B', action: 'replace', currentPlan: oldLarge,
      payload: importPayload('plan-B', 256),
      projection: { complete: true, data: normalizeStateRecords({ planejamento: oldLarge }) },
    });
    expect(replacement.kind).toBe('domainPublication');
    await expect(firstRepository.submit(replacement.stageManifest)).resolves.toMatchObject({ status: 'confirmed' });
    for (const stage of replacement.stage) {
      await expect(firstRepository.submit(stage)).resolves.toMatchObject({ status: 'confirmed' });
    }
    expect((await getDoc(path('meta', 'planejamento'))).exists()).toBe(true);
    const receipts = [
      { intentId: replacement.stageManifest.intentId, status: 'confirmed', digest: replacement.activate.requires[0].digest },
      ...replacement.stage.map((stage, index) => ({
        intentId: stage.intentId, status: 'confirmed', digest: replacement.manifest.stages[index].digest,
      })),
    ];
    const activation = await replacement.activate.afterStagesConfirmed(
      receipts, async docId => getDoc(path('publicationStaging', docId)),
    );
    expect(activation.writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'create', kind: 'meta', docId: 'planejamento' }),
    ]));
    await expect(firstRepository.submit(activation)).resolves.toMatchObject({ status: 'confirmed' });
    await expect(firstRepository.submit(replacement.cleanup.command)).resolves.toMatchObject({ status: 'confirmed' });

    // Read again as a fresh client context: this is the Emulator persistence/reload boundary.
    const visible = await getDoc(path('meta', 'planejamento'));
    expect(visible.data().planId).toBe('plan-B');
    expect((await getDoc(path('retaFinalBlocos', 'plan-B-block-0'))).exists()).toBe(true);
    const secondView = await getDoc(path('meta', 'planejamento'));
    expect(secondView.data().planId).toBe('plan-B');
    await expect(getDoc(doc(firstDb, 'users', 'someone-else', 'v1SimpleNamespaces', scope.generation, 'meta', 'planejamento')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await firstContext.cleanup();
    await secondContext.cleanup();
  });
});
