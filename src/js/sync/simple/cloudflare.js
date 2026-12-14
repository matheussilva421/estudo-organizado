import { buildBackupEnvelope, isBackupEnvelope, validateBackupEnvelope } from './backup.js';
import { sha256Utf8 } from '../v1-next/sha256.js';

/** Candidate transport for the immutable Worker; no legacy KV key is touched. */
export function createCloudflareHttpTransport({ baseUrl, token, fetchRef = globalThis.fetch } = {}) {
  const normalizedBase = typeof baseUrl === 'string' ? baseUrl.replace(/\/+$/, '') : '';
  if (!/^https?:\/\//i.test(normalizedBase) || typeof token !== 'string' || !token ||
    typeof fetchRef !== 'function') {
    throw new TypeError('Cloudflare transport requires an HTTP base URL, token and fetch.');
  }
  const root = `${normalizedBase}/`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  return {
    capabilities: { immutableSnapshots: true },
    async getSnapshot(id, options = {}) {
      const response = await fetchRef(new URL(`backup/${encodeURIComponent(id)}`, root), {
        headers, signal: options.signal,
      });
      if (response.status === 404) return null;
      if (!response.ok) throw Object.assign(new Error('Cloudflare snapshot read failed'), {
        status: response.status,
      });
      return response.json();
    },
    async listSnapshots(scope, options = {}) {
      if (typeof scope?.uid !== 'string' || !scope.uid ||
        typeof scope?.generation !== 'string' || !scope.generation) {
        throw new TypeError('Cloudflare snapshot discovery requires a UID and generation scope.');
      }
      const url = new URL('backups', root);
      url.searchParams.set('uid', scope.uid);
      url.searchParams.set('generation', scope.generation);
      const response = await fetchRef(url, { headers, signal: options.signal });
      if (!response.ok) throw Object.assign(new Error('Cloudflare snapshot listing failed'), {
        status: response.status,
      });
      const payload = await response.json();
      if (!Array.isArray(payload?.backups)) {
        throw new Error('Cloudflare snapshot listing returned an invalid response.');
      }
      return payload.backups;
    },
    async putSnapshot(envelope, options = {}) {
      const response = await fetchRef(new URL('backup', root), {
        method: 'POST', headers, body: JSON.stringify(envelope), signal: options.signal,
      });
      let payload = null;
      try { payload = await response.json(); } catch { /* status remains authoritative */ }
      if (!response.ok) return { accepted: false, status: response.status, ...(payload || {}) };
      return payload;
    },
  };
}

const inFlight = new Map();
const tails = new Map();
const LOCAL_BACKUP_HINT = ' Use Exportar local para guardar também uma cópia JSON.';

function result(state, detail, backupId) {
  return { state, ...(backupId ? { backupId } : {}), detail };
}

function normalizeScope(scope) {
  if (typeof scope?.uid !== 'string' || !scope.uid ||
    typeof scope?.generation !== 'string' || !scope.generation ||
    (typeof scope?.epoch !== 'string' && typeof scope?.epoch !== 'number') ||
    String(scope.epoch) === '') return null;
  return { uid: scope.uid, generation: scope.generation, epoch: scope.epoch };
}

function scopeKey(scope) {
  return JSON.stringify([scope.uid, scope.generation, String(scope.epoch)]);
}

function snapshotSignature(projection, recovery) {
  try {
    return sha256Utf8(JSON.stringify({
      projection: projection ?? null,
      recovery: recovery ?? null,
    }));
  } catch {
    return `unhashed-${Date.now()}-${Math.random()}`;
  }
}

function statusOf(value) {
  const status = Number(value?.status ?? value?.statusCode ?? value?.code);
  return Number.isFinite(status) ? status : null;
}

function isHttpFailure(value) {
  const status = statusOf(value);
  return status !== null && status >= 400;
}

function failureResult(error, accepted, backupId) {
  const status = statusOf(error);
  if (status === 401 || status === 403) {
    const detail = accepted
      ? 'O envio foi aceito, mas a autenticação da leitura foi recusada; o backup não foi verificado.'
      : 'A autenticação do backup foi recusada. Revise a configuração local.';
    return result('error', detail, backupId);
  }
  if (status === 429) {
    const detail = accepted
      ? `O envio foi aceito, mas a leitura foi limitada; o backup não foi verificado. Tente novamente mais tarde.${LOCAL_BACKUP_HINT}`
      : `O serviço limitou o backup. Tente novamente mais tarde.${LOCAL_BACKUP_HINT}`;
    return result('blocked', detail, backupId);
  }
  if (accepted) {
    return result('uploaded_unverified', 'O envio foi aceito, mas a verificação remota não foi concluída.', backupId);
  }
  if (error?.name === 'AbortError' || error?.kind === 'timeout') {
    return result('error', 'O tempo de espera do backup terminou. Nenhuma repetição automática foi feita.');
  }
  return result('error', 'Não foi possível confirmar a operação de backup. Nenhuma repetição automática foi feita.');
}

function snapshotValidation(snapshot, scope, backupId) {
  if (!isBackupEnvelope(snapshot)) {
    return { ok: false, reason: 'invalid-snapshot' };
  }
  const validation = validateBackupEnvelope(snapshot, { expectedScope: scope });
  if (!validation.ok || validation.completeness?.complete !== true ||
    snapshot.backupId !== backupId || snapshot.scope?.epoch !== scope.epoch) {
    return { ok: false, reason: validation.reason || 'snapshot-mismatch' };
  }
  return { ok: true };
}

function callTransport(transport, method, args, { signal, deadline }) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(Object.assign(new Error('timeout'), { kind: 'timeout' }));
  if (signal?.aborted) return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));

  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = new globalThis.AbortController();
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      callback(value);
    };
    const onAbort = () => {
      controller.abort();
      finish(reject, Object.assign(new Error('aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      controller.abort();
      finish(reject, Object.assign(new Error('timeout'), { kind: 'timeout' }));
    }, remaining);
    signal?.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(() => transport[method](...args, { signal: controller.signal }))
      .then(value => finish(resolve, value), error => finish(reject, error));
  });
}

async function uploadSnapshot({ scope, projection, recovery, transport, signal, timeoutMs, fromProjection }) {
  const snapshotScope = normalizeScope(scope);
  if (!snapshotScope || projection?.scope?.uid !== snapshotScope.uid ||
    projection?.scope?.generation !== snapshotScope.generation) {
    return result('blocked', `A conta ou a geração do snapshot não está pronta.${LOCAL_BACKUP_HINT}`);
  }
  if (transport?.capabilities?.immutableSnapshots !== true ||
    typeof transport.putSnapshot !== 'function' || typeof transport.getSnapshot !== 'function') {
    return result('blocked', `O transporte não comprova snapshots imutáveis.${LOCAL_BACKUP_HINT}`);
  }

  let envelope;
  try {
    envelope = await buildBackupEnvelope({ projection, recovery, scope: snapshotScope, fromProjection });
  } catch (error) {
    const detail = error?.message === 'Cannot build a complete backup: projection completeness is unproven.'
      ? 'A cópia completa não foi comprovada; cache parcial ou desconhecido foi recusado.'
      : 'Os dados confirmados não puderam ser convertidos em uma cópia completa.';
    return result('blocked', `${detail}${LOCAL_BACKUP_HINT}`);
  }
  const envelopeValidation = validateBackupEnvelope(envelope, { expectedScope: snapshotScope });
  if (!envelopeValidation.ok || envelopeValidation.completeness?.complete !== true) {
    return result('blocked', `A cópia completa não passou na validação.${LOCAL_BACKUP_HINT}`);
  }

  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  let accepted = false;
  try {
    const previous = await callTransport(transport, 'getSnapshot', [envelope.backupId], {
      signal, deadline,
    });
    if (isHttpFailure(previous)) return failureResult(previous, false);
    if (previous !== null && previous !== undefined) {
      const previousValidation = snapshotValidation(previous, snapshotScope, envelope.backupId);
      if (!previousValidation.ok) {
        return result('blocked', `O ID do snapshot já aponta para conteúdo divergente ou inválido; o remoto foi preservado.${LOCAL_BACKUP_HINT}`);
      }
      if (previous.contentHash !== envelope.contentHash) {
        return result('blocked', `O ID do snapshot já existe com outro hash; o remoto foi preservado.${LOCAL_BACKUP_HINT}`);
      }
      return result('verified', 'Este snapshot imutável já existe e sua integridade foi confirmada.', envelope.backupId);
    }

    const write = await callTransport(transport, 'putSnapshot', [envelope], {
      signal, deadline,
    });
    if (write?.accepted !== true || write.backupId !== envelope.backupId ||
      write.contentHash !== envelope.contentHash) {
      const status = statusOf(write);
      if (status === 409) {
        return result('blocked', `O serviço preservou um snapshot existente com conteúdo divergente.${LOCAL_BACKUP_HINT}`);
      }
      return failureResult(write, false);
    }
    accepted = true;

    const remote = await callTransport(transport, 'getSnapshot', [envelope.backupId], {
      signal, deadline,
    });
    if (isHttpFailure(remote)) return failureResult(remote, true, envelope.backupId);
    if (remote === null || remote === undefined) {
      return result('uploaded_unverified', 'O envio foi aceito; a leitura ainda não confirmou o novo snapshot.', envelope.backupId);
    }
    const remoteValidation = snapshotValidation(remote, snapshotScope, envelope.backupId);
    if (!remoteValidation.ok || remote.contentHash !== envelope.contentHash) {
      return result('uploaded_unverified', 'O envio foi aceito, mas a leitura divergiu ou falhou na integridade; o remoto foi preservado.', envelope.backupId);
    }
    return result('verified', 'Backup independente enviado e verificado por leitura.', envelope.backupId);
  } catch (error) {
    return failureResult(error, accepted, accepted ? envelope.backupId : undefined);
  }
}

/** Upload only a complete T09 envelope through a transport that promises immutable snapshots. */
export function syncCloudflareNow({ scope, projection, recovery, transport, signal, timeoutMs = 15_000,
  fromProjection = false } = {}) {
  const normalized = normalizeScope(scope);
  if (!normalized) return Promise.resolve(result('blocked', `Sessão sem escopo válido.${LOCAL_BACKUP_HINT}`));
  const scopeId = scopeKey(normalized);
  const key = `${scopeId}\u0000${fromProjection}\u0000${snapshotSignature(projection, recovery)}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const previous = tails.get(scopeId) || Promise.resolve();
  const promise = previous.catch(() => {}).then(() =>
    uploadSnapshot({ scope: normalized, projection, recovery, transport, signal, timeoutMs, fromProjection }))
    .catch(error => failureResult(error, false))
  ;
  inFlight.set(key, promise);
  tails.set(scopeId, promise);
  const cleanup = () => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
      if (tails.get(scopeId) === promise) tails.delete(scopeId);
  };
  promise.then(cleanup, cleanup);
  return promise;
}

/** Creates an explicitly installed manual adapter for the isolated simple runtime. */
export function createSimpleManualCloudflareAdapter(context = {}) {
  if (context.session?.mode !== 'simple') throw new TypeError('Simple runtime session is required.');
  const readProjection = typeof context.projection === 'function'
    ? context.projection
    : () => context.projection?.current || context.projection;
  const readRecovery = typeof context.recovery === 'function' ? context.recovery : () => context.recovery;
  const readScope = () => {
    const source = context.session.scope;
    return normalizeScope({
      uid: source?.uid,
      generation: source?.generation ?? source?.generationId,
      epoch: source?.epoch,
    });
  };
  const adapter = options => {
    const scope = readScope();
    let projection;
    let recovery;
    try {
      projection = readProjection();
      recovery = readRecovery();
    } catch {
      return Promise.resolve(result('blocked', `O snapshot local não está pronto.${LOCAL_BACKUP_HINT}`));
    }
    return syncCloudflareNow({ ...context, ...options, scope, projection, recovery });
  };
  adapter.isReady = () => {
    const scope = readScope();
    const projection = readProjection();
    return Boolean(scope && projection?.scope?.uid === scope.uid &&
      projection?.scope?.generation === scope.generation);
  };
  adapter.readLatestBackup = async ({ signal, timeoutMs = 15_000 } = {}) => {
    const scope = readScope();
    const { transport } = context;
    if (!scope || !adapter.isReady() || transport?.capabilities?.immutableSnapshots !== true) {
      throw new Error('Cloudflare backup session is unavailable.');
    }
    const request = { signal, deadline: Date.now() + timeoutMs };
    const entries = await callTransport(transport, 'listSnapshots', [scope], request);
    const [latest] = entries.filter(entry =>
      entry?.scope?.uid === scope.uid && entry.scope.generation === scope.generation &&
      typeof entry.backupId === 'string' && /^[a-f0-9]{64}$/.test(entry.backupId) &&
      typeof entry.createdAt === 'string' && Number.isFinite(Date.parse(entry.createdAt)))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    if (!latest) return null;

    const envelope = await callTransport(transport, 'getSnapshot', [latest.backupId], request);
    const currentScope = readScope();
    if (!currentScope || scopeKey(currentScope) !== scopeKey(scope)) {
      throw new Error('Cloudflare backup session has changed.');
    }
    const expectedScope = { ...scope, epoch: latest.scope.epoch };
    if (!snapshotValidation(envelope, expectedScope, latest.backupId).ok ||
        envelope.contentHash !== latest.contentHash || envelope.createdAt !== latest.createdAt) {
      throw new Error('Cloudflare backup integrity verification failed.');
    }
    return envelope;
  };
  return adapter;
}
