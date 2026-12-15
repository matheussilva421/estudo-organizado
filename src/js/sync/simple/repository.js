import {
  collection as sdkCollection, deleteDoc as sdkDeleteDoc, doc as sdkDoc,
  onSnapshot as sdkOnSnapshot, setDoc as sdkSetDoc, updateDoc as sdkUpdateDoc,
  runTransaction as sdkRunTransaction,
  waitForPendingWrites as sdkWaitForPendingWrites, writeBatch as sdkWriteBatch,
} from '../../../vendor/firebase-client.bundle.js?v=8.37';
import { listRecoveryDrafts, reconcileRecoveryDraft, saveRecoveryDraft } from './recovery.js';

const DOMAIN_KINDS = new Set(['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones']);
const WRITE_KINDS = new Set([...DOMAIN_KINDS, 'publicationStaging']);
const PRIVATE_FIELDS = new Set(['cfToken', 'cloudflareToken', 'token', 'accessToken', 'refreshToken', 'password', 'credential', 'credentials', 'driveFileId', 'lastSync', '_timerStart', '_timerGoalDirty', 'firestoreSync', 'entitySync', 'ui', 'uiState']);
const inFlight = new Map();
const ACK_TIMEOUT_MS = 15_000;

function cleanData(value) {
  if (Array.isArray(value)) return value.map(cleanData);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !PRIVATE_FIELDS.has(key) && !/(?:token|credential|password|secret)/i.test(key))
    .map(([key, item]) => [key, cleanData(item)]));
}

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function sameValue(first, second) {
  return stable(first) === stable(second);
}

function readPath(value, path) {
  if (!path) return value;
  let current = value;
  for (const key of path.split('.')) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function validateScope(scope) {
  const generation = scope?.generation ?? scope?.generationId ??
    (scope?.epoch == null ? null : String(scope.epoch));
  if (typeof scope?.uid !== 'string' || !scope.uid || typeof generation !== 'string' || !generation) {
    throw new TypeError('Simple repository requires a UID and generation scope.');
  }
  if (scope.uid.includes('/') || generation.includes('/')) throw new TypeError('UID and generation must be path segments.');
  return { uid: scope.uid, generation, epoch: scope.epoch ?? null };
}

function validateWrite(write) {
  if (!write || typeof write !== 'object' || Array.isArray(write) || !['create', 'patch', 'delete'].includes(write.action)) {
    throw new TypeError('Simple write requires create, patch, or delete action.');
  }
  if (!WRITE_KINDS.has(write.kind)) throw new TypeError('Unsupported simple domain kind.');
  if ((typeof write.docId !== 'string' && typeof write.docId !== 'number') || !String(write.docId)) {
    throw new TypeError('Simple write requires a document ID.');
  }
  if (String(write.docId).includes('/')) throw new TypeError('Document ID must be a path segment.');
  if (write.action === 'create' && (!write.data || typeof write.data !== 'object' || Array.isArray(write.data))) {
    throw new TypeError('Create command requires domain data.');
  }
  if (write.action === 'patch' && (!write.changes || typeof write.changes !== 'object' || Array.isArray(write.changes))) {
    throw new TypeError('Patch command requires changed fields.');
  }
  return { ...write, docId: String(write.docId) };
}

function validateCommand(command, scope) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || typeof command.intentId !== 'string' || !command.intentId) {
    throw new TypeError('Simple repository command requires intentId.');
  }
  if (command.uid !== undefined && command.uid !== scope.uid) throw new Error('Command UID does not match active scope.');
  if (command.generation !== undefined && command.generation !== scope.generation) throw new Error('Command generation does not match active scope.');
  if (Object.hasOwn(command, 'writes')) {
    if (!Array.isArray(command.writes) || command.writes.length === 0) throw new TypeError('Batch writes must be a non-empty array.');
    return {
      ...command,
      uid: scope.uid,
      generation: scope.generation,
      writes: command.writes.map(write => {
        const clean = validateWrite(write);
        if (clean.action === 'create') clean.data = cleanData(clean.data);
        if (clean.action === 'patch') clean.changes = cleanData(clean.changes);
        return clean;
      }),
    };
  }
  const write = validateWrite(command);
  if (write.action === 'create') write.data = cleanData(write.data);
  if (write.action === 'patch') write.changes = cleanData(write.changes);
  return { ...write, uid: scope.uid, generation: scope.generation,
    ...(Array.isArray(command.preconditions) ? { preconditions: command.preconditions } : {}) };
}

function result(status, intentId, extra = {}) { return { status, intentId, ...extra }; }
function cloneConflict(value) {
  return value === undefined ? undefined : structuredClone(value);
}
function isTimeoutError(error) {
  const detail = `${error?.code || ''} ${error?.name || ''} ${error?.message || ''}`.toLowerCase();
  return detail.includes('timeout') || detail.includes('timed out') ||
    detail.includes('deadline-exceeded');
}
function hasMaterialConflict(source) {
  const conflicts = Array.isArray(source?.conflicts) ? source.conflicts : [];
  return conflicts.some(conflict => !['offline-baseline', 'projection-incomplete']
    .includes(conflict?.reason));
}
// Keep this export for clients still loading the 11.00 manual sync module.
export function isConditionalOfflineDraft(draft) {
  const source = draft?.command;
  const pending = source?.recoveryDraft;
  return source?.action !== 'legacy-return' && source?.conflicts?.length > 0 && !hasMaterialConflict(source) &&
    Array.isArray(pending?.pendingWrites) && pending.pendingWrites.length > 0 &&
    Array.isArray(pending.pendingPreconditions) && pending.pendingWrites.every(write =>
      pending.pendingPreconditions.some(check => check.kind === write.kind && check.docId === write.docId));
}
function classify(error) {
  const code = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
  if (['permission-denied', 'invalid-argument', 'failed-precondition', 'not-found', 'does not exist', 'already-exists', 'unauthenticated', 'resource-exhausted'].some(x => code.includes(x))) return 'rejected';
  return 'unknown';
}

export function createSimpleRepository({ db, scope: inputScope, recovery = { saveRecoveryDraft, reconcileRecoveryDraft, listRecoveryDrafts }, firestore = null, pendingSubmissionsTimeoutMs = ACK_TIMEOUT_MS, clock = globalThis } = {}) {
  if (!db) throw new TypeError('Simple repository requires the Firebase singleton database.');
  const scope = validateScope(inputScope);
  let writeRevision = 0;
  let restoreInProgress = false;
  const activeSubmissions = new Set();
  const sdk = firestore || { collection: sdkCollection, deleteDoc: sdkDeleteDoc, doc: sdkDoc,
    onSnapshot: sdkOnSnapshot, setDoc: sdkSetDoc, updateDoc: sdkUpdateDoc,
    runTransaction: sdkRunTransaction,
    waitForPendingWrites: sdkWaitForPendingWrites, writeBatch: sdkWriteBatch };
  const refFor = write => sdk.doc(db, 'users', scope.uid, 'v1SimpleNamespaces', scope.generation, write.kind, write.docId);

  const preconditionKey = check => `${check.kind}\u0000${check.docId}`;
  function tombstonePreconditions(write) {
    if (write.action !== 'create' || write.kind === 'meta' || write.kind === 'tombstones') return [];
    const id = String(write.data.id ?? write.docId);
    const kinds = new Set(['unknown', write.kind]);
    if (write.kind === 'habitos' && write.data.category) kinds.add(`habitos.${write.data.category}`);
    const checks = [];
    for (const kind of kinds) {
      for (const source of ['root', 'config']) {
        const docId = `${source}:${kind}:${id}`;
        if (docId.includes('/')) throw new Error('Invalid restore identity.');
        checks.push({ kind: 'tombstones', docId, expected: null });
      }
    }
    return checks;
  }
  function restoreBatches(units) {
    const batches = [];
    let batch = [];
    let batchKeys = new Set();
    for (const unit of units) {
      const addedKeys = unit.preconditions
        .map(preconditionKey)
        .filter(key => !batchKeys.has(key));
      const nextReads = new Set([...batchKeys, ...addedKeys]).size;
      if (batch.length && (batch.length >= 500 || nextReads > 500)) {
        batches.push(batch);
        batch = [];
        batchKeys = new Set();
      }
      batch.push(unit);
      for (const key of addedKeys) batchKeys.add(key);
    }
    if (batch.length) batches.push(batch);
    return batches;
  }

  async function writeOne(write) {
    const ref = refFor(write);
    if (write.action === 'create') return sdk.setDoc(ref, cleanData(write.data));
    if (write.action === 'patch') return sdk.updateDoc(ref, cleanData(write.changes));
    return sdk.deleteDoc(ref);
  }

  async function perform(command, canContinue = () => true) {
    const preconditions = Array.isArray(command.preconditions) ? command.preconditions : [];
    if (preconditions.length) {
      return sdk.runTransaction(db, async transaction => {
        if (!canContinue()) throw new Error('The restore preview is no longer current.');
        await Promise.all(preconditions.map(async precondition => {
          const ref = refFor(precondition);
          const snapshot = await transaction.get(ref);
          const current = snapshot.exists() ? cleanData(snapshot.data()) : null;
          const expected = precondition.expected === undefined ? null : precondition.expected;
          const paths = Array.isArray(precondition.paths) ? precondition.paths : null;
          if (expected === null) {
            if (current !== null) {
              throw Object.assign(new Error('simple-precondition-conflict'), {
                code: 'failed-precondition',
                conflicts: [{ kind: precondition.kind, docId: precondition.docId,
                  reason: 'delete-vs-existing', local: null, remote: current }],
              });
            }
          } else if (current === null) {
            throw Object.assign(new Error('simple-precondition-conflict'), {
              code: 'failed-precondition',
              conflicts: [{ kind: precondition.kind, docId: precondition.docId,
                reason: 'delete-vs-stale-edit', local: expected, remote: null }],
            });
          } else {
            if (paths === null && !sameValue(current, expected)) {
              throw Object.assign(new Error('simple-precondition-conflict'), {
                code: 'failed-precondition',
                conflicts: [{ kind: precondition.kind, docId: precondition.docId,
                  reason: 'delete-vs-stale-edit', base: cloneConflict(expected),
                  local: null, remote: current }],
              });
            }
            for (const path of paths || []) {
              const expectedValue = readPath(expected, path);
              const remoteValue = readPath(current, path);
              if (!sameValue(remoteValue, expectedValue)) {
                throw Object.assign(new Error('simple-precondition-conflict'), {
                  code: 'failed-precondition',
                  conflicts: [{ kind: precondition.kind, docId: precondition.docId,
                    path, reason: 'same-field-edit', base: expectedValue,
                    local: expectedValue, remote: remoteValue }],
                });
              }
            }
          }
        }));
        const writes = Object.hasOwn(command, 'writes') ? command.writes
          .filter(write => write.action !== 'patch' || Object.keys(write.changes).length > 0)
          : [command];
        if (!canContinue()) throw new Error('The restore preview is no longer current.');
        for (const write of writes) {
          const ref = refFor(write);
          if (write.action === 'create') transaction.set(ref, cleanData(write.data));
          else if (write.action === 'patch') transaction.update(ref, cleanData(write.changes));
          else transaction.delete(ref);
        }
        return writes.length;
      });
    }
    if (Object.hasOwn(command, 'writes')) {
      const writes = command.writes.filter(write =>
        write.action !== 'patch' || Object.keys(write.changes).length > 0);
      if (writes.length === 0) return;
      const batch = sdk.writeBatch(db);
      for (const write of writes) {
        const ref = refFor(write);
        if (write.action === 'create') batch.set(ref, cleanData(write.data));
        else if (write.action === 'patch') batch.update(ref, cleanData(write.changes));
        else batch.delete(ref);
      }
      return batch.commit();
    }
    if (command.action === 'patch' && Object.keys(command.changes).length === 0) return;
    return writeOne(command);
  }

  async function submit(input, { sourceIntentId = null, persistDraft = true } = {}) {
    const command = validateCommand(input, scope);
    if (restoreInProgress) {
      return result('rejected', command.intentId, {
        error: Object.assign(new Error('A restore operation is already in progress.'), {
          code: 'restore-in-progress',
        }),
      });
    }
    if (Object.hasOwn(command, 'writes')) {
      command.writes = command.writes.filter(write =>
        write.action !== 'patch' || Object.keys(write.changes).length > 0);
      if (command.writes.length === 0) return result('confirmed', command.intentId, { noOp: true });
    }
    const key = `${scope.uid}\u0000${command.intentId}`;
    if (inFlight.has(key)) {
      const current = inFlight.get(key);
      if (current.fingerprint !== JSON.stringify(command)) return result('rejected', command.intentId, { error: new Error('intentId already belongs to another command.') });
      return current.promise;
    }
    if (!Object.hasOwn(command, 'writes') && command.action === 'patch' && Object.keys(command.changes).length === 0) {
      return result('confirmed', command.intentId, { noOp: true });
    }
    writeRevision += 1;
    let resolvePending;
    const pending = new Promise(resolve => { resolvePending = resolve; });
    const entry = { fingerprint: JSON.stringify(command), intentId: command.intentId,
      sourceIntentId, promise: pending, hold: false };
    inFlight.set(key, entry);
    activeSubmissions.add(entry);
    void (async () => {
      if (persistDraft) {
        try { await recovery.saveRecoveryDraft(command); }
        catch (error) {
          resolvePending(result('rejected', command.intentId, { error, localRecoveryFailed: true }));
          return;
        }
      }
      let writeOutcome;
      let writePromise;
      try {
        writePromise = Promise.resolve(perform(command));
        let timeoutId;
        const timeout = new Promise(resolve => {
          timeoutId = setTimeout(() => resolve({ timeout: true }), ACK_TIMEOUT_MS);
        });
        writeOutcome = await Promise.race([
          writePromise.then(() => ({ confirmed: true }), error => ({ error })),
          timeout,
        ]);
        clearTimeout(timeoutId);
      } catch (error) {
        resolvePending(result(classify(error), command.intentId, { error }));
        return;
      }
      if (writeOutcome.timeout) {
        entry.hold = true;
        const releaseIntent = async () => {
          if (inFlight.get(key) === entry) inFlight.delete(key);
          activeSubmissions.delete(entry);
        };
        void writePromise.then(async () => {
          try {
            await recovery.reconcileRecoveryDraft(command.intentId, {
              uid: scope.uid, status: 'acknowledged', verified: true, source: 'late-firestore-write-ack',
            });
          } catch { /* keep the durable draft if local reconciliation fails */ }
          await releaseIntent();
        }, releaseIntent);
        resolvePending(result('pending', command.intentId));
        return;
      }
      if (writeOutcome.error) {
        const conflict = Array.isArray(writeOutcome.error?.conflicts)
          ? writeOutcome.error.conflicts : null;
        resolvePending(result(conflict ? 'conflict' : classify(writeOutcome.error), command.intentId,
          { error: writeOutcome.error, ...(conflict ? { conflicts: conflict, recoverable: true } : {}) }));
        return;
      }
      try {
        await recovery.reconcileRecoveryDraft(command.intentId, { uid: scope.uid, status: 'acknowledged', verified: true, source: 'firestore-write-ack' });
        resolvePending(result('confirmed', command.intentId));
      } catch (error) {
        resolvePending(result('confirmed', command.intentId, { recoveryPending: true, recoveryError: error }));
      }
    })().finally(() => {
      if (!entry.hold) {
        if (inFlight.get(key) === entry) inFlight.delete(key);
        activeSubmissions.delete(entry);
      }
    });
    return pending;
  }

  function subscribe(kind, callback) {
    if (!DOMAIN_KINDS.has(kind) || typeof callback !== 'function') throw new TypeError('Subscription requires an allowlisted kind and callback.');
    const ref = sdk.collection(db, 'users', scope.uid, 'v1SimpleNamespaces', scope.generation, kind);
    // Metadata-only snapshots are required to prove that a cache snapshot was
    // later confirmed by the server even when the documents did not change.
    return sdk.onSnapshot(ref, { includeMetadataChanges: true }, snapshot => callback({
      uid: scope.uid, generation: scope.generation, kind,
      documents: (snapshot.docs || []).map(item => ({
        id: item.id, data: cleanData(item.data()),
      })),
      changes: (snapshot.docChanges?.() || []).map(change => ({ type: change.type, id: change.doc.id,
        data: change.type === 'removed' ? undefined : cleanData(change.doc.data()) })),
      metadata: { fromCache: snapshot.metadata?.fromCache ?? null, hasPendingWrites: snapshot.metadata?.hasPendingWrites === true },
    }), error => callback({ uid: scope.uid, generation: scope.generation, kind, error }));
  }

  return {
    scope: Object.freeze({ ...scope }),
    getWriteRevision() { return writeRevision; },
    async restoreFromBackup(input, canContinue) {
      const command = validateCommand(input, scope);
      if (!command.preconditions?.length) throw new Error('Restore requires transaction preconditions.');
      if (restoreInProgress) {
        throw Object.assign(new Error('A restore operation is already in progress.'), {
          code: 'restore-in-progress',
        });
      }
      const writes = (Array.isArray(command.writes) ? command.writes : [command])
        .filter(write => write.action !== 'patch' || Object.keys(write.changes || {}).length > 0);
      if (!writes.length) return true;
      const primaryByKey = new Map();
      for (const precondition of command.preconditions) {
        const key = preconditionKey(precondition);
        if (!primaryByKey.has(key)) primaryByKey.set(key, precondition);
      }
      const units = writes.map(write => {
        const primary = primaryByKey.get(preconditionKey(write));
        if (!primary) throw new TypeError('Restore requires a precondition for every write.');
        return { write, preconditions: [primary, ...tombstonePreconditions(write)] };
      });
      const batches = restoreBatches(units);
      const authorize = typeof canContinue === 'function' ? canContinue : () => true;
      restoreInProgress = true;
      let completedBatches = 0;
      let confirmedWrites = 0;
      try {
        for (let index = 0; index < batches.length; index += 1) {
          const batch = batches[index];
          const batchPreconditions = [];
          const seen = new Set();
          for (const unit of batch) {
            for (const check of unit.preconditions) {
              const key = preconditionKey(check);
              if (seen.has(key)) continue;
              seen.add(key);
              batchPreconditions.push(check);
            }
          }
          const batchAllowed = () => Boolean(authorize({ batchIndex: index }));
          try {
            if (!batchAllowed()) throw Object.assign(new Error('The restore preview is no longer current.'), {
              code: 'restore-cancelled',
            });
            await perform({ ...command, writes: batch.map(unit => unit.write),
              preconditions: batchPreconditions }, batchAllowed);
          } catch (error) {
            if (error && (typeof error === 'object' || typeof error === 'function')) {
              error.partialRestore = {
                completedBatches,
                totalBatches: batches.length,
                confirmedWrites,
                totalWrites: writes.length,
              };
            }
            throw error;
          }
          completedBatches += 1;
          confirmedWrites += batch.length;
          writeRevision += 1;
        }
      } finally {
        restoreInProgress = false;
      }
    },
    submit,
    async saveRecoveryDraft(command) {
      if (command?.uid !== scope.uid || command?.generation !== scope.generation) {
        throw new Error('Recovery draft scope does not match the active repository.');
      }
      await recovery.saveRecoveryDraft(command);
      return { status: 'preserved', intentId: command.intentId };
    },
    async preserveConflict(command) {
      await recovery.saveRecoveryDraft(command);
      return result('conflict', command.intentId, {
        recoverable: true, conflicts: cloneConflict(command.conflicts),
      });
    },
    async listRecoveryDrafts() {
      return recovery.listRecoveryDrafts({ uid: scope.uid, generation: scope.generation });
    },
    async discardRecoveryDraft(intentId) {
      if (typeof intentId !== 'string' || !intentId) {
        throw new TypeError('A recovery draft intentId is required.');
      }
      if ([...activeSubmissions].some(entry =>
        entry.intentId === intentId || entry.sourceIntentId === intentId)) {
        throw Object.assign(
          new Error('A gravação original ainda está em andamento; aguarde a confirmação antes de descartar.'),
          { code: 'draft-write-pending' },
        );
      }
      const drafts = await recovery.listRecoveryDrafts({ uid: scope.uid, generation: scope.generation });
      if (!drafts.some(draft => draft.intentId === intentId)) {
        throw new Error('Recovery draft not found for the active account.');
      }
      const outcome = await recovery.reconcileRecoveryDraft(intentId, {
        uid: scope.uid, status: 'resolved', userConfirmed: true,
      });
      if (outcome?.status === 'not-found') throw new Error('Recovery draft not found.');
      writeRevision += 1;
      return { status: 'confirmed', intentId };
    },
    async reapplyConditionalOfflineDrafts(options = {}) {
      return this.reapplyRecoveryDrafts({ ...options, offlineOnly: true });
    },
    async reapplyRecoveryDrafts({ offlineOnly = false, canContinue = () => true } = {}) {
      const drafts = await recovery.listRecoveryDrafts({ uid: scope.uid, generation: scope.generation });
      const outcomes = [];
      for (const draft of drafts) {
        if (!canContinue()) break;
        if (offlineOnly && !isConditionalOfflineDraft(draft)) continue;
        const source = draft?.command;
        if (source && hasMaterialConflict(source)) continue;
        if (source && !source.conflicts &&
          (source.action === 'create' || source.action === 'patch' || source.action === 'delete' ||
            (Array.isArray(source.writes) && source.writes.length > 0))) {
          let outcome;
          try { outcome = await submit(source); }
          catch (error) { outcome = result('rejected', source.intentId, { error }); }
          outcomes.push(outcome);
          continue;
        }
        const pendingWrites = source?.recoveryDraft?.pendingWrites;
        if (!Array.isArray(pendingWrites) || pendingWrites.length === 0) continue;
        const preconditions = source.recoveryDraft.pendingPreconditions;
        const intentId = `${source.intentId}_reapply`;
        const retry = pendingWrites.length === 1
          ? { uid: scope.uid, generation: scope.generation, intentId, ...pendingWrites[0] }
          : { uid: scope.uid, generation: scope.generation, intentId, writes: pendingWrites };
        if (Array.isArray(preconditions) && preconditions.length) retry.preconditions = preconditions;
        let outcome;
          try { outcome = await submit(retry, { sourceIntentId: source.intentId }); }
        catch (error) { outcome = result('rejected', intentId, { error }); }
          if (outcome?.status === 'conflict' || outcome?.status === 'rejected') {
            // A precondição falhou antes de qualquer escrita: o rascunho do
            // retry é transitório e não deve virar um segundo conflito órfão.
            try {
              await recovery.reconcileRecoveryDraft(intentId, { uid: scope.uid,
                status: 'resolved', userConfirmed: true });
            } catch { /* keep the original draft even if cleanup fails */ }
          }
        if (outcome?.status === 'confirmed') {
          try {
            await recovery.reconcileRecoveryDraft(intentId, { uid: scope.uid,
              status: 'acknowledged', verified: true, source: 'manual-reapply' });
            await recovery.reconcileRecoveryDraft(source.intentId, { uid: scope.uid,
              status: 'resolved', userConfirmed: true });
          } catch { /* keep the draft if local reconciliation fails */ }
        }
        outcomes.push(outcome);
      }
      return outcomes;
    },
    subscribe,
    async confirmPending() {
      const submissions = [...activeSubmissions].map(entry => entry.promise);
      if (submissions.length > 0) {
        let timeoutId;
        const settled = Promise.allSettled(submissions);
        const timeout = new Promise(resolve => {
          timeoutId = clock.setTimeout(() => resolve('timeout'),
            Math.max(0, pendingSubmissionsTimeoutMs));
        });
        try {
          const drain = await Promise.race([settled, timeout]);
          if (drain === 'timeout') {
            return { status: 'pending', code: 'SIMPLE_CONFIRM_TIMEOUT' };
          }
          let pendingSubmission = null;
          let rejectedSubmission = null;
          for (const submission of drain) {
            if (submission.status === 'rejected') {
              if (isTimeoutError(submission.reason)) {
                pendingSubmission ||= {
                  status: 'pending', code: 'SIMPLE_CONFIRM_TIMEOUT', error: submission.reason,
                };
                continue;
              }
              const status = classify(submission.reason);
              if (status === 'rejected') {
                rejectedSubmission ||= { status, error: submission.reason };
              } else {
                pendingSubmission ||= { status: 'pending', error: submission.reason };
              }
              continue;
            }
            const status = submission.value?.status ?? submission.value?.state;
            if (status === 'rejected') {
              if (isTimeoutError(submission.value?.error)) {
                pendingSubmission ||= {
                  ...submission.value, status: 'pending', code: 'SIMPLE_CONFIRM_TIMEOUT',
                };
              } else {
                rejectedSubmission ||= submission.value;
              }
            } else if (status === 'pending' || status === 'unknown') {
              pendingSubmission ||= { ...submission.value, status: 'pending' };
            } else if (status !== 'confirmed') {
              pendingSubmission ||= { status: 'pending' };
            }
          }
          if (rejectedSubmission) return rejectedSubmission;
          if (pendingSubmission) return pendingSubmission;
        } finally {
          if (timeoutId !== undefined) clock.clearTimeout(timeoutId);
        }
      }
      await sdk.waitForPendingWrites(db);
      return { status: 'confirmed' };
    },
  };
}
