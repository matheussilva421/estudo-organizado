import { afterAll, beforeAll, it, expect } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, disableNetwork, doc, enableNetwork, getDoc, getDocs,
  serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const separator = emulatorHost.lastIndexOf(':');
const emulatorAvailable = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const projectId = 'demo-estudo-simple-cutover';
const uid = 'synthetic-owner';
const generation = 'synthetic-generation';
const controlPath = `users/${uid}/v1SimpleControl/current`;
const simpleRoot = `users/${uid}/v1SimpleNamespaces/${generation}`;
const legacyRoot = `users/${uid}/v1SyncNamespaces/legacy-generation`;
const entityKey = 'evento:legacy-event';
const entityId = Buffer.from(entityKey).toString('hex');
const simpleEvent = {
  id: 'event-1', titulo: 'Evento sintético', data: '2026-12-08',
  status: 'agendado', tempoAcumulado: 0,
};
const digest = data => createHash('sha256').update(data ?? 'null').digest('hex');
let environment;
let owner;

function control(state, generationId = generation) {
  return { schemaVersion: 1, generationId, state };
}

function legacyOperation(revision, opId) {
  const data = JSON.stringify({ key: entityKey, entityType: 'evento', entityId: 'legacy-event',
    path: ['eventos', 0], data: { id: 'legacy-event', revision } });
  return { schemaVersion: 1, generationId: 'legacy-generation', collection: 'eventos',
    entityType: 'evento', entityId: 'legacy-event', baseRevision: revision - 1, revision,
    opId, opDigest: digest(data), deleted: false, updatedAt: serverTimestamp(), data };
}

function writeLegacyOperation(db, revision, opId) {
  const entity = legacyOperation(revision, opId);
  const { data: _data, ...receipt } = entity;
  const batch = writeBatch(db);
  batch.set(doc(db, legacyRoot, 'eventos', entityId), entity);
  batch.set(doc(db, legacyRoot, 'operations', opId), receipt);
  return batch.commit();
}

async function setControlAsAdmin(state, generationId = generation) {
  const admin = environment.authenticatedContext('synthetic-admin', { admin: true }).firestore();
  const ref = doc(admin, controlPath);
  if (state === 'legacy') await setDoc(ref, control(state, generationId));
  else await updateDoc(ref, { state });
}

async function expectValidWrite(label, operation) {
  try {
    await assertSucceeds(operation);
  } catch (error) {
    throw new Error(`${label}: ${error?.message || error}`);
  }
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

it.skipIf(!emulatorAvailable)('fences legacy and new writes across the monotonic cutover', async () => {
  await environment.clearFirestore();
  owner = environment.authenticatedContext(uid).firestore();
  const admin = environment.authenticatedContext('synthetic-admin', { admin: true }).firestore();
  const snapshot = { version: 1, deviceId: 'synthetic', payloadUpdatedAt: 'now', payload: {} };
  const guard = { schema: 2, guardVersion: 1, deviceId: 'synthetic', checkedAt: 'now' };
  const legacyEntity = { version: 1, key: 'evento:legacy', collection: 'eventos', id: 'legacy',
    revision: 1, payload: { id: 'legacy' } };
  const legacyPath = doc(owner, 'users', uid, 'snapshots', 'main');
  const guardPath = doc(owner, 'users', uid, 'syncMeta', 'reta-final-guard');
  const entityPath = doc(owner, 'users', uid, 'entities', 'evento-legacy');
  const clientControl = doc(owner, controlPath);

  // Missing control preserves legacy behavior; admin provisions generation metadata.
  await assertSucceeds(setDoc(legacyPath, snapshot));
  await assertSucceeds(setDoc(guardPath, guard));
  await assertSucceeds(setDoc(entityPath, legacyEntity));
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'v1SyncControl', 'current'), {
      schemaVersion: 1, generationId: 'legacy-generation',
    });
    batch.set(doc(db, legacyRoot), {
      schemaVersion: 1, generationId: 'legacy-generation', state: 'active', revision: 0,
      migrationId: 'migration-synthetic', sourceSha256: 'a'.repeat(64),
      businessDigest: 'b'.repeat(64), counts: { total: 0, byCollection: {
        editais: 0, disciplinas: 0, eventos: 0, habitos: 0,
        retaFinalBlocos: 0, meta: 0, tombstones: 0,
      } },
    });
    await batch.commit();
  });
  await assertSucceeds(writeLegacyOperation(owner, 1, 'legacy-op-1'));
  await assertFails(setDoc(clientControl, control('legacy')));
  await setControlAsAdmin('legacy');

  await assertFails(updateDoc(clientControl, { state: 'maintenance' }));
  await setControlAsAdmin('maintenance');
  for (const write of [
    setDoc(legacyPath, { ...snapshot, payloadUpdatedAt: 'blocked' }),
    setDoc(guardPath, { ...guard, checkedAt: 'blocked' }),
    updateDoc(entityPath, { ...legacyEntity, revision: 2, payload: { id: 'changed' } }),
    writeLegacyOperation(owner, 2, 'legacy-op-2'),
    setDoc(doc(owner, simpleRoot, 'eventos', 'event-1'), simpleEvent),
  ]) await assertFails(write);
  await assertSucceeds(getDoc(legacyPath));
  await assertSucceeds(getDoc(entityPath));
  await assertSucceeds(getDoc(doc(owner, controlPath)));

  await setControlAsAdmin('simple');
  await assertFails(updateDoc(clientControl, { state: 'legacy' }));
  await assertFails(updateDoc(doc(admin, controlPath), { state: 'maintenance' }));
  await assertFails(updateDoc(doc(admin, controlPath), { generationId: 'new-generation' }));
  await expectValidWrite('evento válido', setDoc(doc(owner, simpleRoot, 'eventos', 'event-1'), simpleEvent));
  await expectValidWrite('edital válido', setDoc(doc(owner, simpleRoot, 'editais', 'ed-1'), {
    id: 'ed-1', nome: 'Edital sintético', disciplinas: [],
  }));
  await expectValidWrite('disciplina válida', setDoc(doc(owner, simpleRoot, 'disciplinas', 'disc-1'), {
    id: 'disc-1', nome: 'Disciplina sintética', editalId: 'ed-1',
    position: 0, assuntos: [], aulas: [],
  }));
  await expectValidWrite('hábito válido', setDoc(doc(owner, simpleRoot, 'habitos', 'questoes:q-1'), {
    id: 'q-1', category: 'questoes', data: '2026-12-08', eventoId: 'event-1',
  }));
  await expectValidWrite('bloco válido', setDoc(doc(owner, simpleRoot, 'retaFinalBlocos', 'rf-1'), {
    id: 'rf-1', position: 0, minutos: 30, topicos: [], status: 'pendente',
  }));
  await expectValidWrite('meta planejamento válido', setDoc(doc(owner, simpleRoot, 'meta', 'planejamento'), {
    ativo: false, disciplinas: [],
  }));
  await expectValidWrite('meta raiz válida', setDoc(doc(owner, simpleRoot, 'meta', '$root'), {
    planejamentoArquivado: null, revisoes: [], arquivo: [],
  }));
  await expectValidWrite('tombstone válido', setDoc(doc(owner, simpleRoot, 'tombstones', 'root:edital:deleted'), {
    source: 'root', type: 'edital', id: 'deleted',
  }));
  await expectValidWrite('meta config válida', setDoc(doc(owner, simpleRoot, 'meta', 'config'), {
    visualizacao: 'mes', entityTombstones: [],
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'eventos', 'bad-event'), {
    id: 'bad-event', titulo: 'Inválido', data: '08/12/2026',
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'editais', 'bad-edital'), {
    id: 'bad-edital', nome: 'Inválido', disciplinas: 'not-a-list',
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'disciplinas', 'bad-disc'), {
    id: 'bad-disc', nome: 'Inválida', editalId: 'ed-1', position: -1,
    assuntos: [], aulas: [],
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'meta', 'unexpected'), {
    ativo: true,
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'meta', 'planejamento'), {
    ativo: 'true',
  }));
  await assertFails(setDoc(doc(owner, simpleRoot, 'eventos', 'event-secret'), {
    ...simpleEvent, id: 'event-secret', cfToken: 'must-not-be-persisted',
  }));
  await assertFails(setDoc(doc(owner, 'users', uid, 'v1SimpleNamespaces', 'inactive-generation',
    'eventos', 'event-1'), { ...simpleEvent, id: 'stale' }));
  await assertFails(setDoc(legacyPath, { ...snapshot, payloadUpdatedAt: 'still-blocked' }));
  await assertFails(deleteDoc(doc(admin, controlPath)));

  const other = environment.authenticatedContext('other-owner').firestore();
  await assertFails(getDoc(doc(other, controlPath)));
  await assertFails(getDocs(collection(other, simpleRoot, 'eventos')));
});

it.skipIf(!emulatorAvailable)('rejects an offline legacy write queued before maintenance', async () => {
  await environment.clearFirestore();
  owner = environment.authenticatedContext(uid).firestore();
  const legacyPath = doc(owner, 'users', uid, 'snapshots', 'main');
  const before = { version: 1, deviceId: 'synthetic', payloadUpdatedAt: 'before', payload: {} };
  await assertSucceeds(setDoc(legacyPath, before));
  await disableNetwork(owner);
  const queued = setDoc(legacyPath, { ...before, payloadUpdatedAt: 'stale-offline-write' });
  await setControlAsAdmin('legacy');
  await setControlAsAdmin('maintenance');
  await enableNetwork(owner);
  await expect(queued).rejects.toMatchObject({ code: 'permission-denied' });
  expect((await getDoc(legacyPath)).data().payloadUpdatedAt).toBe('before');
});
