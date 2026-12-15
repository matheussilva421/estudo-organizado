import { reconcileRetaFinalAgenda } from '../../logic/reta-final-agenda.js';
import { todayStr, uid } from '../../utils.js?v=8.37';

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const DOMAIN_KINDS = new Set(['editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones']);

function cloneRecords(records) {
  return Object.fromEntries(Object.entries(records).map(([id, data]) => [
    id,
    structuredClone(data),
  ]));
}

function cloneData(data, expectedKinds) {
  return Object.fromEntries(expectedKinds.map(kind => [
    kind,
    cloneRecords(data?.[kind] || {}),
  ]));
}

function stableValue(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
}

function sameValue(first, second) {
  return stableValue(first) === stableValue(second);
}

function sameRecords(first, second) {
  const firstIds = Object.keys(first).sort();
  const secondIds = Object.keys(second).sort();
  return sameValue(firstIds, secondIds) && firstIds.every(id =>
    sameValue(first[id], second[id]));
}

function makeCompleteness(projection) {
  const expectedKinds = projection.expectedKinds;
  const pendingKinds = expectedKinds.filter(kind => projection.pendingByKind[kind]);
  const errorKinds = expectedKinds.filter(kind => projection.errorsByKind[kind]);
  const serverKinds = expectedKinds.filter(kind => projection.serverSeen[kind]);
  const missingKinds = expectedKinds.filter(kind => !projection.serverSeen[kind]);
  const serverComplete = missingKinds.length === 0 && pendingKinds.length === 0 && errorKinds.length === 0;
  const baselineComplete = projection.baselineProof && expectedKinds.every(kind =>
    sameRecords(projection.data[kind], projection.baselineData[kind])) &&
    pendingKinds.length === 0 && errorKinds.length === 0;

  return {
    complete: serverComplete || baselineComplete,
    source: serverComplete ? 'server' : baselineComplete ? 'offline-baseline' : 'unknown',
    completeKinds: serverComplete ? [...expectedKinds] : baselineComplete ? [...expectedKinds] : serverKinds,
    missingKinds: serverComplete || baselineComplete ? [] : missingKinds,
    pendingKinds,
    errorKinds,
  };
}

/**
 * Construct an isolated projection for one UID and generation. `baseline` is
 * trusted local evidence only when it explicitly declares `complete: true` and
 * contains a record map for every expected kind. It is copied on entry.
 */
export function createProjection({ scope, expectedKinds, baseline = null } = {}) {
  if (typeof scope?.uid !== 'string' || !scope.uid ||
    typeof scope?.generation !== 'string' || !scope.generation) {
    throw new TypeError('Projection requires a UID and generation scope.');
  }
  if (!Array.isArray(expectedKinds) || expectedKinds.length === 0 ||
    expectedKinds.some(kind => typeof kind !== 'string' || !kind) ||
    new Set(expectedKinds).size !== expectedKinds.length) {
    throw new TypeError('Projection requires unique expected kinds.');
  }
  if (expectedKinds.some(kind => !DOMAIN_KINDS.has(kind))) {
    throw new TypeError('Projection expectedKinds contains a kind that is not a projected domain kind.');
  }

  const hasCompleteBaseline = baseline?.complete === true &&
    (!baseline.scope || (baseline.scope.uid === scope.uid &&
      baseline.scope.generation === scope.generation)) &&
    expectedKinds.every(kind => baseline.data?.[kind] &&
      typeof baseline.data[kind] === 'object' && !Array.isArray(baseline.data[kind]));
  const baselineData = hasCompleteBaseline ? cloneData(baseline.data, expectedKinds) : null;

  return {
    scope: { uid: scope.uid, generation: scope.generation },
    expectedKinds: [...expectedKinds],
    data: baselineData ? cloneData(baselineData, expectedKinds) :
      Object.fromEntries(expectedKinds.map(kind => [kind, {}])),
    baselineData,
    baselineAvailable: Boolean(baselineData),
    baselineProof: false,
    cacheBaselineChecked: Object.fromEntries(expectedKinds.map(kind => [kind, false])),
    cacheBaselineMatches: Object.fromEntries(expectedKinds.map(kind => [kind, false])),
    serverSeen: Object.fromEntries(expectedKinds.map(kind => [kind, false])),
    pendingByKind: Object.fromEntries(expectedKinds.map(kind => [kind, false])),
    errorsByKind: Object.fromEntries(expectedKinds.map(kind => [kind, false])),
  };
}

/** Apply one T03 repository Delta without I/O or mutation. */
export function applyDelta(projection, delta) {
  if (!projection || !delta || delta.uid !== projection.scope.uid ||
    delta.generation !== projection.scope.generation) {
    throw new Error('Delta scope does not match its projection.');
  }
  if (!projection.expectedKinds.includes(delta.kind)) {
    throw new TypeError(`Unexpected projection kind: ${delta.kind}`);
  }

  const kind = delta.kind;
  const changes = Array.isArray(delta.changes) ? delta.changes : [];
  const documents = Array.isArray(delta.documents) ? delta.documents : null;
  const canApplyChanges = !delta.error &&
    (delta.metadata?.fromCache === true || delta.metadata?.fromCache === false);
  const dataForKind = projection.data[kind];
  let nextKindData = dataForKind;
  let kindChanged = false;
  const changedKinds = [];

  // A listener's first cache snapshot describes its complete cached view.
  // Compare that exact ID/content set with the trusted baseline before treating
  // the baseline as usable offline evidence. Unknown metadata is not evidence.
  let cacheBaselineChecked = projection.cacheBaselineChecked;
  let cacheBaselineMatches = projection.cacheBaselineMatches;
  let baselineAvailable = projection.baselineAvailable;
  let baselineProof = projection.baselineProof;
  if (canApplyChanges && delta.metadata?.fromCache === true && baselineAvailable &&
    !cacheBaselineChecked[kind]) {
    const observed = {};
    if (documents) {
      for (const doc of documents) {
        if (typeof doc?.id === 'string' && doc.data &&
          typeof doc.data === 'object' && !Array.isArray(doc.data)) {
          observed[doc.id] = doc.data;
        }
      }
    } else {
      for (const change of changes) {
        if (change.type !== 'removed' && typeof change.id === 'string' && change.data &&
          typeof change.data === 'object' && !Array.isArray(change.data)) {
          observed[change.id] = change.data;
        }
      }
    }
    const matches = sameRecords(observed, projection.baselineData[kind]);
    cacheBaselineChecked = { ...cacheBaselineChecked, [kind]: true };
    cacheBaselineMatches = { ...cacheBaselineMatches, [kind]: matches };
    if (!matches) baselineAvailable = false;
    baselineProof = baselineAvailable && projection.expectedKinds.every(expectedKind =>
      cacheBaselineChecked[expectedKind] && cacheBaselineMatches[expectedKind]);
  }

  if (canApplyChanges && documents) {
    // A snapshot is the complete set for this kind. Replacing it (instead of
    // applying only docChanges) reconciles stale cache entries and deletions.
    const observed = {};
    for (const doc of documents) {
      if (typeof doc?.id === 'string' && doc.data &&
        typeof doc.data === 'object' && !Array.isArray(doc.data)) {
        observed[doc.id] = structuredClone(doc.data);
      }
    }
    if (!sameRecords(observed, nextKindData)) {
      nextKindData = observed;
      kindChanged = true;
    }
  } else {
    for (const change of canApplyChanges ? changes : []) {
      if (!change || typeof change.id !== 'string' || !change.id) continue;
      if (change.type === 'removed') {
        if (hasOwn(nextKindData, change.id)) {
          if (!kindChanged) nextKindData = { ...nextKindData };
          delete nextKindData[change.id];
          kindChanged = true;
        }
      } else if ((change.type === 'added' || change.type === 'modified') &&
        change.data && typeof change.data === 'object' && !Array.isArray(change.data)) {
        if (!hasOwn(nextKindData, change.id) || !sameValue(nextKindData[change.id], change.data)) {
          if (!kindChanged) nextKindData = { ...nextKindData };
          nextKindData[change.id] = structuredClone(change.data);
          kindChanged = true;
        }
      }
    }
  }

  if (kindChanged) changedKinds.push(kind);
  if (kindChanged && baselineAvailable &&
    !sameRecords(nextKindData, projection.baselineData[kind])) {
    baselineAvailable = false;
    baselineProof = false;
  }

  const serverSeen = projection.serverSeen;
  const pendingByKind = projection.pendingByKind;
  const errorsByKind = projection.errorsByKind;
  let nextServerSeen = serverSeen;
  let nextPending = pendingByKind;
  let nextErrors = errorsByKind;
  if (delta.error) {
    nextServerSeen = Object.fromEntries(projection.expectedKinds.map(expectedKind => [
      expectedKind,
      false,
    ]));
    nextErrors = { ...errorsByKind, [kind]: true };
  } else {
    if (delta.metadata?.fromCache === false && !serverSeen[kind]) {
      nextServerSeen = { ...serverSeen, [kind]: true };
    } else if (delta.metadata?.fromCache === true && kindChanged && serverSeen[kind]) {
      nextServerSeen = { ...serverSeen, [kind]: false };
    }
    const hasPendingWrites = delta.metadata?.hasPendingWrites === true;
    if (pendingByKind[kind] !== hasPendingWrites) {
      nextPending = { ...pendingByKind, [kind]: hasPendingWrites };
    }
    const recoveredAllKinds = projection.expectedKinds.every(expectedKind =>
      nextServerSeen[expectedKind] && !nextPending[expectedKind]);
    if (recoveredAllKinds && Object.values(nextErrors).some(Boolean)) {
      nextErrors = Object.fromEntries(projection.expectedKinds.map(expectedKind => [
        expectedKind,
        false,
      ]));
    }
  }

  const changed = kindChanged || cacheBaselineChecked !== projection.cacheBaselineChecked ||
    cacheBaselineMatches !== projection.cacheBaselineMatches ||
    baselineAvailable !== projection.baselineAvailable ||
    baselineProof !== projection.baselineProof || nextServerSeen !== serverSeen ||
    nextPending !== pendingByKind || nextErrors !== errorsByKind;
  if (!changed) {
    return { projection, changedKinds, completeness: makeCompleteness(projection) };
  }

  const nextProjection = {
    ...projection,
    data: kindChanged ? { ...projection.data, [kind]: nextKindData } : projection.data,
    baselineAvailable,
    baselineProof,
    cacheBaselineChecked,
    cacheBaselineMatches,
    serverSeen: nextServerSeen,
    pendingByKind: nextPending,
    errorsByKind: nextErrors,
  };
  return {
    projection: nextProjection,
    changedKinds,
    completeness: makeCompleteness(nextProjection),
  };
}

/** Summarize proven completeness; partial kinds remain explicitly incomplete. */
export function getCompleteness(projection) {
  return makeCompleteness(projection);
}

/**
 * Minimal V1 adapter: replace only same-named array collections when the
 * projection has a server-confirmed kind or a complete trusted baseline.
 * Nested domain transforms, derived events and operational fields stay owned by
 * T05 and the caller's local state.
 */
export function toViewState(projection, localUiState) {
  const { publicationStaging: _publicationStaging, ...viewState } = localUiState || {};
  for (const kind of projection.expectedKinds) {
    const baselineMatches = projection.baselineProof &&
      sameRecords(projection.data[kind], projection.baselineData[kind]);
    const known = projection.serverSeen[kind] || baselineMatches;
    if (known && Array.isArray(localUiState?.[kind])) {
      viewState[kind] = Object.values(projection.data[kind]).map(record => structuredClone(record));
    }
  }
  return viewState;
}

function knownKind(projection, kind) {
  return projection.serverSeen[kind] === true ||
    (projection.baselineProof === true && projection.baselineData?.[kind]);
}

function valuesOf(projection, kind) {
  return Object.values(projection.data[kind] || {}).map(value => structuredClone(value));
}

/** Rehydrate the nested V1 state consumed by existing views from simple records. */
export function projectionToState(projection, localState = {}, { today, forBackup = false } = {}) {
  if (!projection || !projection.scope || !projection.data) {
    throw new TypeError('Projection state adaptation requires a projection.');
  }
  const next = structuredClone(localState || {});
  const known = kind => knownKind(projection, kind);
  const agendaKnown = ['meta', 'retaFinalBlocos', 'eventos', 'editais', 'disciplinas'].every(known);

  if (known('editais') && known('disciplinas')) {
    const disciplines = known('disciplinas') ? valuesOf(projection, 'disciplinas') : [];
    const byEdital = new Map();
    const orphan = [];
    for (const disciplina of disciplines.sort((a, b) =>
      (Number(a.position) || 0) - (Number(b.position) || 0))) {
      const { editalId, position, ...business } = disciplina;
      void position;
      if (editalId) {
        if (!byEdital.has(editalId)) byEdital.set(editalId, []);
        byEdital.get(editalId).push(business);
      } else orphan.push(business);
    }
    const editais = valuesOf(projection, 'editais').map(edital => ({
      ...edital,
      disciplinas: byEdital.get(String(edital.id)) || [],
    }));
    if (orphan.length) editais.push({ id: 'simple-orphans', nome: 'Disciplinas sem edital', disciplinas: orphan });
    next.editais = editais;
  }

  if (known('eventos')) {
    const localEvents = new Map((next.eventos || []).map(event => [event.id, event]));
    const remoteEvents = valuesOf(projection, 'eventos').flatMap(event => {
      const local = localEvents.get(event.id);
      const localTimerGoal = local?._timerGoalDirty === true
        ? { duracao: local.duracao, _timerGoalDirty: true }
        : {};
      const localTempo = Number(local?.tempoAcumulado) || 0;
      const remoteTempo = Number(event.tempoAcumulado) || 0;
      // Keep the local agenda until the remote plan can validate its derived
      // events. History and events with study progress still hydrate normally.
      if (!agendaKnown && event.rfBlocoId && event.isAutoGenerated === true &&
          event.status === 'agendado' && remoteTempo <= 0 && localTempo <= 0 &&
          !event._timerStart && !local?._timerStart) return [];
      // Timer actions are local-only until the session is saved. Keep the
      // local elapsed time when it is ahead of the server echo, and keep an
      // active timer pinned to the local clock.
      if (!local?._timerStart && localTempo <= remoteTempo) return { ...event, ...localTimerGoal };
      return {
        ...event,
        ...localTimerGoal,
        _timerStart: local?._timerStart ?? null,
        tempoAcumulado: Math.max(remoteTempo, localTempo),
      };
    });
    const remoteIds = new Set(remoteEvents.map(event => event.id));
    const derivedLocal = (next.eventos || []).filter(event =>
      event?.isAutoGenerated === true && !remoteIds.has(event.id));
    next.eventos = [...remoteEvents, ...structuredClone(derivedLocal)];
  }

  if (known('habitos')) {
    const habitos = {};
    for (const item of valuesOf(projection, 'habitos')) {
      const { category, ...business } = item;
      if (!category) continue;
      (habitos[category] ||= []).push(business);
    }
    next.habitos = habitos;
  }

  if (known('meta')) {
    const meta = projection.data.meta || {};
    if (meta.config) {
      next.config = { ...(next.config || {}), ...structuredClone(meta.config) };
    }
    if (Array.isArray(next.config?.editalOrder) && Array.isArray(next.editais)) {
      const order = next.config.editalOrder.map(String);
      const positions = new Map(order.map((id, index) => [id, index]));
      next.editais.sort((first, second) => {
        const firstPos = positions.get(String(first.id));
        const secondPos = positions.get(String(second.id));
        if (firstPos === undefined && secondPos === undefined) return 0;
        if (firstPos === undefined) return 1;
        if (secondPos === undefined) return -1;
        return firstPos - secondPos;
      });
    }
    if (meta.planejamento) {
      const planning = structuredClone(meta.planejamento);
      if (known('retaFinalBlocos')) {
        const blocks = valuesOf(projection, 'retaFinalBlocos')
          .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
          .map(({ position: _position, ...block }) => block);
        if (planning.retaFinal || blocks.length) {
          planning.retaFinal ||= {};
          planning.retaFinal.blocos = blocks;
        }
      } else if (Array.isArray(next.planejamento?.retaFinal?.blocos)) {
        planning.retaFinal ||= {};
        planning.retaFinal.blocos = structuredClone(next.planejamento.retaFinal.blocos);
      }
      next.planejamento = planning;
    } else {
      next.planejamento = null;
    }
    next.planejamentoArquivado = meta.planejamentoArquivado
      ? structuredClone(meta.planejamentoArquivado) : null;
    next.ciclo = meta.ciclo ? structuredClone(meta.ciclo) : null;
    if (meta.cronoLivre) {
      next.cronoLivre = {
        ...structuredClone(meta.cronoLivre),
        _timerStart: next.cronoLivre?._timerStart ?? null,
      };
    } else {
      next.cronoLivre = { _timerStart: null, tempoAcumulado: 0 };
    }
    next.bancaRelevance = meta.bancaRelevance
      ? structuredClone(meta.bancaRelevance)
      : { hotTopics: [], userMappings: {}, lessonMappings: {} };
    const root = meta.$root;
    if (root) {
      if (Array.isArray(root.revisoes)) next.revisoes = structuredClone(root.revisoes);
      if (Array.isArray(root.arquivo)) next.arquivo = structuredClone(root.arquivo);
      if (!meta.planejamentoArquivado) {
        if (Object.hasOwn(root, 'planejamentoArquivado')) next.planejamentoArquivado = null;
        else delete next.planejamentoArquivado;
      }
    } else {
      next.revisoes = [];
      next.arquivo = [];
    }
  }

  if (known('tombstones')) {
    const tombstones = valuesOf(projection, 'tombstones');
    next.syncTombstones = tombstones;
  }
  if (forBackup) {
    const meta = projection.data.meta || {};
    for (const key of ['config', 'ciclo', 'planejamento', 'cronoLivre', 'bancaRelevance']) {
      if (!hasOwn(meta, key)) delete next[key];
      else if (meta[key] === null) next[key] = null;
    }
    for (const key of ['arquivo', 'revisoes']) {
      if (!hasOwn(meta.$root || {}, key)) delete next[key];
    }
    if (!hasOwn(meta.$root || {}, 'planejamentoArquivado') && !meta.planejamentoArquivado) {
      delete next.planejamentoArquivado;
    }
    const tombstones = next.syncTombstones || [];
    const configTombstones = tombstones.filter(item => item.source === 'config');
    if (Array.isArray(next.config?.entityTombstones)) {
      const missingSlots = Math.max(0, next.config.entityTombstones.length - configTombstones.length);
      next.config.entityTombstones = [...configTombstones, ...Array(missingSlots).fill(null)];
    } else if (next.config?.entityTombstones) {
      next.config.entityTombstones = {
        ...next.config.entityTombstones,
        ...Object.fromEntries(configTombstones.map(({ key, ...item }) => [key, item])),
      };
    }
    next.syncTombstones = tombstones.filter(item => item.source !== 'config');
  }
  // Migrated event documents may still contain automatic blocks from older
  // plans. Rebuild only once the plan, its blocks and the event history are known.
  if (!forBackup && agendaKnown && next.planejamento?.tipo === 'reta_final') {
    reconcileRetaFinalAgenda(next, { today: today ?? todayStr(), makeId: uid });
  }
  next.schemaVersion = next.schemaVersion || 12;
  return next;
}

/** Capture a detached, consistent domain copy or refuse when completeness is unproven. */
export function captureConsistentState(projection) {
  const completeness = getCompleteness(projection);
  if (!completeness.complete) {
    throw new Error('Cannot capture consistent state: completeness is unproven.');
  }
  return { data: cloneData(projection.data, projection.expectedKinds), completeness };
}
