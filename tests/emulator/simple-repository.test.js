import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const separator = emulatorHost.lastIndexOf(':');
const projectId = 'demo-estudo-simple-repository';
let environment;

function recoveryStub() {
  const drafts = new Map();
  return {
    async saveRecoveryDraft(command) { drafts.set(command.intentId, structuredClone(command)); },
    async reconcileRecoveryDraft(intentId) { drafts.delete(intentId); return { status: 'reconciled' }; },
    async listRecoveryDrafts() { return [...drafts.values()]; },
  };
}

beforeAll(async () => {
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { host: emulatorHost.slice(0, separator), port: Number(emulatorHost.slice(separator + 1)), rules: 'rules_version = \'2\'; service cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if false; } } }' },
  });
});
afterAll(async () => { await environment?.cleanup(); });

describe('simple repository against Firestore Emulator', () => {
  it('writes entity operations only at the scoped simple namespace', async () => {
    await environment.clearFirestore();
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      const repository = createSimpleRepository({
        db,
        scope: { uid: 'synthetic-user', generation: 'synthetic-generation', epoch: 1 },
        recovery: recoveryStub(),
        firestore: { doc, collection, setDoc, updateDoc, deleteDoc,
          onSnapshot: () => () => {}, waitForPendingWrites: async () => {},
          writeBatch: dbRef => writeBatch(dbRef) },
      });
      const path = 'users/synthetic-user/v1SimpleNamespaces/synthetic-generation/eventos/event-1';
      await expect(repository.submit({ intentId: 'create-1', action: 'create', kind: 'eventos', docId: 'event-1', data: { id: 'event-1', title: 'First', notes: 'Keep' } }))
        .resolves.toMatchObject({ status: 'confirmed' });
      await expect(repository.submit({ intentId: 'patch-1', action: 'patch', kind: 'eventos', docId: 'event-1', changes: { title: 'Second' } }))
        .resolves.toMatchObject({ status: 'confirmed' });
      expect((await getDoc(doc(db, path))).data()).toEqual({ id: 'event-1', title: 'Second', notes: 'Keep' });
      await expect(repository.submit({ intentId: 'delete-1', action: 'delete', kind: 'eventos', docId: 'event-1' }))
        .resolves.toMatchObject({ status: 'confirmed' });
      expect((await getDoc(doc(db, path))).exists()).toBe(false);
    });
  });
});
