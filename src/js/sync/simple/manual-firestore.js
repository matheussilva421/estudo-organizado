import { getCompleteness } from './projection.js';
import { deriveSimpleStatus } from './status.js';

const inFlight = new Map();

function currentScope(session) {
  const scope = session?.scope;
  const generation = scope?.generation ?? scope?.generationId;
  if (session?.mode !== 'simple' || !scope?.uid || !generation || scope.disposed) return null;
  return { uid: scope.uid, generation: String(generation), epoch: scope.epoch,
    online: scope.online === false ? false : globalThis.navigator?.onLine !== false };
}

function errorDetail(error) {
  const code = String(error?.code || error?.message || '').toLowerCase();
  if (code.includes('permission-denied') || code.includes('unauthenticated')) {
    return 'Uma alteração foi rejeitada. Revise a sessão e as permissões.';
  }
  if (code.includes('resource-exhausted') || code.includes('quota') || code.includes('429')) {
    return 'O Firestore limitou temporariamente as solicitações. As alterações continuam pendentes.';
  }
  return 'Não foi possível confirmar as alterações no Firestore.';
}

/** Confirma a barreira SDK atual; clique manual nunca cria ou reenvia writes. */
export function syncFirestoreNow({ session, repository, projection, timeoutMs = 15_000,
  signal, clock = globalThis } = {}) {
  const readProjection = typeof projection === 'function'
    ? projection
    : () => projection?.current || projection;
  let initialProjection;
  try { initialProjection = readProjection(); }
  catch (error) {
    return Promise.resolve({ state: 'attention', detail: errorDetail(error) });
  }
  const scope = currentScope(session);
  if (!scope || typeof repository?.confirmPending !== 'function' || !initialProjection) {
    return Promise.resolve({ state: 'attention', detail: 'A sessão Firestore simples não está pronta.' });
  }
  const repositoryScope = repository.scope;
  if ((repositoryScope?.uid && repositoryScope.uid !== scope.uid) ||
    (repositoryScope?.generation && repositoryScope.generation !== scope.generation) ||
    initialProjection.scope?.uid !== scope.uid || initialProjection.scope?.generation !== scope.generation) {
    return Promise.resolve({ state: 'attention', detail: 'A sessão Firestore mudou. Confira a conta ativa.' });
  }

  const key = `${scope.uid}\u0000${scope.generation}\u0000${scope.epoch ?? ''}`;
  if (inFlight.has(key)) return inFlight.get(key);

  const writeRevision = repository.getWriteRevision?.();
  let wait;
  try {
    wait = Promise.resolve().then(async () => {
      const online = scope.online !== false && globalThis.navigator?.onLine !== false;
      if (online && typeof repository.reapplyRecoveryDrafts === 'function') {
        try { await repository.reapplyRecoveryDrafts(); } catch { /* drafts stay recoverable */ }
      }
      return repository.confirmPending();
    });
  } catch (error) {
    wait = Promise.reject(error);
  }
  const barrierOutcome = wait.then(
    result => ({ result }),
    error => ({ error }),
  );
  const promise = runAttempt({ session, repository, readProjection, scope, timeoutMs,
    signal, clock, barrierOutcome, writeRevision })
    .catch(error => ({ state: 'attention', detail: errorDetail(error) }));
  inFlight.set(key, promise);
  let barrierSettled = false;
  let displaySettled = false;
  const cleanup = () => {
    if (barrierSettled && displaySettled && inFlight.get(key) === promise) inFlight.delete(key);
  };
  barrierOutcome.then(() => { barrierSettled = true; cleanup(); });
  promise.then(() => { displaySettled = true; cleanup(); });
  return promise;
}

async function runAttempt({ session, repository, readProjection, scope, timeoutMs, signal,
  clock, barrierOutcome, writeRevision }) {
  const isCurrent = () => {
    const current = currentScope(session);
    return current?.uid === scope.uid && current?.generation === scope.generation &&
      current?.epoch === scope.epoch;
  };
  const pending = () => ({ state: 'pending', detail: 'Ainda há alterações aguardando confirmação do Firestore.' });
  if (scope.online === false || globalThis.navigator?.onLine === false) return pending();
  if (signal?.aborted) return pending();

  let timer;
  let abortHandler;
  const limit = new Promise(resolve => {
    timer = clock.setTimeout(() => resolve('limited'), Math.max(0, timeoutMs));
    if (signal) {
      abortHandler = () => resolve('limited');
      signal.addEventListener('abort', abortHandler, { once: true });
    }
  });
  const outcome = await Promise.race([
    barrierOutcome,
    limit,
  ]);
  if (timer !== undefined) clock.clearTimeout(timer);
  if (abortHandler) signal.removeEventListener('abort', abortHandler);
  if (!isCurrent()) return pending();
  if (outcome === 'limited') return pending();
  const submissionResult = outcome?.result;
  const submissionStatus = submissionResult?.status ?? submissionResult?.state;
  if (submissionResult?.code === 'SIMPLE_CONFIRM_TIMEOUT' ||
    submissionStatus === 'pending' || submissionStatus === 'unknown') {
    return pending();
  }
  if (submissionStatus === 'rejected') {
    return {
      state: 'attention',
      detail: errorDetail(submissionResult.error || { code: 'rejected' }),
    };
  }
  if (submissionResult && submissionStatus !== 'confirmed') return pending();
  if (outcome?.error) {
    if (outcome.error?.code === 'SIMPLE_CONFIRM_TIMEOUT') return pending();
    const code = String(outcome.error?.code || outcome.error?.message || '').toLowerCase();
    if (code.includes('unavailable') || code.includes('offline') || code.includes('network')) return pending();
    const status = deriveSimpleStatus({
      blockingError: outcome.error,
      localDurable: session.localDurable === true,
    });
    return { state: status.state === 'attention' ? 'attention' : 'pending', detail: errorDetail(outcome.error) };
  }

  const projection = readProjection();
  if (projection?.scope?.uid !== scope.uid || projection?.scope?.generation !== scope.generation) return pending();
  const completeness = getCompleteness(projection);
  const kinds = projection.expectedKinds || [];
  const hasPending = kinds.some(kind => projection.pendingByKind?.[kind] === true);
  const hasError = kinds.some(kind => projection.errorsByKind?.[kind] === true);
  const newWriteStarted = typeof writeRevision === 'number' &&
    repository.getWriteRevision?.() !== writeRevision;
  const status = deriveSimpleStatus({
    completeness,
    localDurable: session.localDurable === true,
    pendingWrites: hasPending || newWriteStarted,
    activeWork: false,
    blockingError: hasError ? { type: 'pending-sync-error' } : null,
    conflicts: null,
    serverConfirmed: completeness.source === 'server' && !hasPending && !newWriteStarted,
  });
  if (hasError && status.state === 'attention') {
    return { state: 'attention', detail: 'Há uma falha de sincronização que precisa de atenção.' };
  }
  if (!completeness.complete || hasPending || newWriteStarted || completeness.source !== 'server') return pending();
  if (typeof repository.listRecoveryDrafts === 'function') {
    try {
      const drafts = await repository.listRecoveryDrafts();
      if (drafts.length > 0) {
        return {
          state: 'attention',
          detail: `Há ${drafts.length} rascunho(s) recuperável(is) em conflito. Revise antes de continuar.`,
        };
      }
    } catch { /* confirmation remains valid; drafts are best-effort feedback */ }
  }
  return { state: 'confirmed', detail: 'Dados atualizados na nuvem.' };
}

/** Adapter point for the isolated harness; the legacy runtime is never inferred. */
export function createSimpleManualFirestoreAdapter(context) {
  if (context?.session?.mode !== 'simple') throw new TypeError('Simple runtime session is required.');
  const adapter = options => syncFirestoreNow({ ...context, ...options });
  adapter.isReady = () => {
    const scope = currentScope(context.session);
    const projection = typeof context.projection === 'function'
      ? context.projection()
      : context.projection?.current || context.projection;
    return Boolean(scope && context.repository?.confirmPending &&
      context.repository.scope?.uid === scope.uid &&
      context.repository.scope?.generation === scope.generation &&
      projection?.scope?.uid === scope.uid &&
      projection?.scope?.generation === scope.generation);
  };
  return adapter;
}
