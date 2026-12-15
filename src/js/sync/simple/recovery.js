const RECOVERY_DB_NAME = 'EstudoOrganizadoSimpleRecovery';
const RECOVERY_DB_VERSION = 1;
const RECOVERY_STORE = 'drafts';
const PRIVATE_FIELDS = new Set([
  'cfToken', 'cloudflareToken', 'token', 'accessToken', 'refreshToken',
  'password', 'credential', 'credentials', 'driveFileId', 'lastSync',
  '_timerStart', '_timerGoalDirty', 'firestoreSync', 'entitySync', 'ui', 'uiState',
]);

let databasePromise;

function openRecoveryDatabase() {
  if (databasePromise) return databasePromise;
  if (!globalThis.indexedDB?.open) {
    return Promise.reject(new Error('IndexedDB is unavailable for recovery drafts.'));
  }
  databasePromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(RECOVERY_DB_NAME, RECOVERY_DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = event => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(RECOVERY_STORE)) {
        db.createObjectStore(RECOVERY_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = event => resolve(event.target.result);
    request.onerror = event => {
      databasePromise = null;
      reject(event.target.error || new Error('Could not open recovery database.'));
    };
    request.onblocked = () => {
      databasePromise = null;
      reject(new Error('Recovery database upgrade is blocked.'));
    };
  });
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Recovery database request failed.'));
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('Recovery transaction aborted.'));
    transaction.onerror = () => reject(transaction.error || new Error('Recovery transaction failed.'));
  });
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== 'object') return value;
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE_FIELDS.has(key) || /(?:token|credential|password|secret)/i.test(key)) continue;
    clean[key] = sanitize(item);
  }
  return clean;
}

function validateCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) ||
      typeof command.uid !== 'string' || !command.uid ||
      typeof command.intentId !== 'string' || !command.intentId ||
      typeof command.generation !== 'string' || !command.generation) {
    throw new TypeError('Recovery command requires uid, generation, and intentId.');
  }
}

function draftKey(uid, intentId) {
  return `${uid}\u0000${intentId}`;
}

export async function saveRecoveryDraft(command) {
  validateCommand(command);
  const uid = command.uid;
  const intentId = command.intentId;
  const db = await openRecoveryDatabase();
  const key = draftKey(uid, intentId);
  const readTx = db.transaction(RECOVERY_STORE, 'readonly');
  const readCommitted = transactionComplete(readTx);
  const existing = await requestResult(readTx.objectStore(RECOVERY_STORE).get(key));
  await readCommitted;
  if (existing && JSON.stringify(existing.command) !== JSON.stringify(sanitize(command))) {
    throw new Error('intentId already belongs to a different recovery command.');
  }
  if (!existing) {
    const writeTx = db.transaction(RECOVERY_STORE, 'readwrite');
    const writeCommitted = transactionComplete(writeTx);
    writeTx.objectStore(RECOVERY_STORE).put({
      key,
      schemaVersion: RECOVERY_DB_VERSION,
      uid,
      generation: command.generation,
      intentId,
      command: sanitize(command),
      createdAt: new Date().toISOString(),
    });
    await writeCommitted;
  }
}

export async function listRecoveryDrafts(scope) {
  if (typeof scope?.uid !== 'string' || !scope.uid) {
    throw new TypeError('Recovery listing requires a UID scope.');
  }
  const db = await openRecoveryDatabase();
  const tx = db.transaction(RECOVERY_STORE, 'readonly');
  const committed = transactionComplete(tx);
  const rows = await requestResult(tx.objectStore(RECOVERY_STORE).getAll());
  await committed;
  return rows.filter(row => row.schemaVersion === RECOVERY_DB_VERSION && row.uid === scope.uid &&
    (scope.generation === undefined || row.generation === scope.generation))
    .sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)) ||
      String(left.intentId).localeCompare(String(right.intentId)))
    .map(({ key: _key, ...draft }) => draft);
}

export async function reconcileRecoveryDraft(intentId, evidence) {
  if (typeof intentId !== 'string' || !intentId ||
      typeof evidence?.uid !== 'string' || !evidence.uid) {
    throw new TypeError('Recovery reconciliation requires intentId and UID evidence.');
  }
  const canClear = ((evidence.status === 'equivalent' || evidence.status === 'acknowledged') && evidence.verified === true) ||
    (evidence.status === 'resolved' && evidence.userConfirmed === true);
  if (!canClear) return { status: 'preserved' };

  const db = await openRecoveryDatabase();
  const key = draftKey(evidence.uid, intentId);
  const readTx = db.transaction(RECOVERY_STORE, 'readonly');
  const readCommitted = transactionComplete(readTx);
  const draft = await requestResult(readTx.objectStore(RECOVERY_STORE).get(key));
  await readCommitted;
  if (draft) {
    const tx = db.transaction(RECOVERY_STORE, 'readwrite');
    const committed = transactionComplete(tx);
    tx.objectStore(RECOVERY_STORE).delete(key);
    await committed;
  }
  return { status: draft ? 'reconciled' : 'not-found' };
}
