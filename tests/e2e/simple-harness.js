import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { doc, setDoc } from 'firebase/firestore';
import { MAX_RETA_FINAL_BLOCKS } from '../../src/js/logic/reta-final-core.js';
import { createBaseState } from '../helpers/state-builders.js';
import { convertBackupV12 } from '../../src/js/sync/v1-next/backup-codec.js';
import { encodeRecordData } from '../../src/js/sync/v1-next/contracts.js';
import { createV1T11Harness } from './v1-next-t11-harness.js';

const DEFAULT_PROJECT_ID = 'demo-estudo-v1-simple-harness';
const DEFAULT_AUTH_HOST = '127.0.0.1:9099';
const DEFAULT_FIRESTORE_HOST = '127.0.0.1:8085';
const DEFAULT_BACKUP_URL = 'http://127.0.0.1:8787/backup';
const UID_A = 'simple_user_a';
const UID_B = 'simple_user_b';
const GENERATION_A = 'simple_generation_a';
const GENERATION_B = 'simple_generation_b';

function endpointUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value)
      ? value
      : `http://${value}`);
  } catch {
    return null;
  }
}

function isLoopbackHostname(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized === 'localhost' || normalized === '::1') return true;
  return isIP(normalized) === 4 && normalized.startsWith('127.');
}

function isLoopbackWebSocketEndpoint(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'ws:' || url.protocol === 'wss:') &&
      !url.username && !url.password && isLoopbackHostname(url.hostname);
  } catch {
    return false;
  }
}

function isLoopbackHttpEndpoint(value, { allowPath = false } = {}) {
  const url = endpointUrl(value);
  return Boolean(url && url.protocol === 'http:' && !url.username && !url.password &&
    !url.search && !url.hash && (allowPath || url.pathname === '/') &&
    isLoopbackHostname(url.hostname));
}

/** Refuse any target that can reach a real Firebase or backup service. */
export function assertIsolatedEnvironment({ projectId, authHost, firestoreHost, backupUrl } = {}) {
  if (typeof projectId !== 'string' || !/^demo-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(projectId) ||
    !isLoopbackHttpEndpoint(authHost) || !isLoopbackHttpEndpoint(firestoreHost) ||
    (backupUrl != null && backupUrl !== '' &&
      !isLoopbackHttpEndpoint(backupUrl, { allowPath: true }))) {
    throw new TypeError(
      'Harness simplificado exige projeto demo-* e endpoints HTTP de loopback.',
    );
  }
}

function makeBlock(scenario, index, day) {
  return {
    id: `rf_${scenario}_${index}`,
    discId: `disc_${scenario}`,
    minutos: 30,
    topicos: [{ assId: `ass_${scenario}` }],
    ordem: index,
    dataPlanejada: day,
    data: day,
    notas: index === 0 ? `fixture sintética ${scenario}` : '',
  };
}

function makeState(scenario, blockCount) {
  const day = '2026-12-07';
  const blocks = Array.from({ length: blockCount }, (_, index) =>
    makeBlock(scenario, index, day));
  const eventId = `evento_${scenario}`;
  const state = createBaseState({
    schemaVersion: 12,
    ciclo: { ativo: true, ciclosCompletos: 2, disciplinas: [`disc_${scenario}`] },
    planejamento: {
      ativo: true,
      tipo: 'reta_final',
      planId: `plan_${scenario}`,
      revision: 1,
      schemaVersionRetaFinal: 2,
      disciplinas: [`disc_${scenario}`],
      relevancia: {},
      horarios: {},
      sequencia: [],
      ciclosCompletos: 0,
      dataInicioCicloAtual: day,
      retaFinal: { dataFinal: '2027-01-31', blocos },
    },
    planejamentoArquivado: null,
    editais: [{
      id: `edital_${scenario}`,
      nome: `Edital sintético ${scenario}`,
      cor: '#0f766e',
      disciplinas: [{
        id: `disc_${scenario}`,
        nome: `Disciplina sintética ${scenario}`,
        icone: '📚',
        cor: '#0f766e',
        assuntos: [{
          id: `ass_${scenario}`,
          nome: `Assunto sintético ${scenario}`,
          concluido: false,
          dataConclusao: null,
          revisoesFetas: [{ data: day, intervalo: 1 }],
          adiamentos: 0,
          linkedAulaIds: [`aula_${scenario}`],
        }],
        aulas: [{ id: `aula_${scenario}`, nome: `Aula sintética ${scenario}` }],
      }],
    }],
    eventos: [{
      id: eventId,
      titulo: `Sessão sintética ${scenario}`,
      data: day,
      status: 'concluido',
      tempoAcumulado: 1800,
      discId: `disc_${scenario}`,
      assId: `ass_${scenario}`,
      aulaId: `aula_${scenario}`,
      rfBlocoId: blocks[0]?.id ?? null,
      criadoEm: `${day}T12:00:00.000Z`,
    }],
    arquivo: [{
      id: `arquivo_${scenario}`,
      titulo: `Sessão arquivada ${scenario}`,
      data: day,
      status: 'concluido',
      tempoAcumulado: 600,
      discId: `disc_${scenario}`,
      assId: `ass_${scenario}`,
    }],
    habitos: {
      questoes: [{ id: `habito_${scenario}`, data: day, quantidade: 12 }],
      revisao: [], discursiva: [], simulado: [], leitura: [], informativo: [],
      sumula: [], videoaula: [], paginas: [],
    },
    revisoes: [{ id: `revisao_${scenario}`, assId: `ass_${scenario}`, data: day }],
    config: {
      visualizacao: 'mes',
      primeirodiaSemana: 1,
      mostrarNumeroSemana: false,
      agruparEventos: true,
      frequenciaRevisao: [1, 7, 30, 90],
      materiasPorDia: 3,
      metas: { horasSemana: 10, questoesSemana: 50 },
      entityTombstones: { [`eventos:apagado_${scenario}`]: 'delete-confirmed' },
    },
    syncTombstones: [{ collection: 'eventos', id: `apagado_${scenario}` }],
    cronoLivre: { _timerStart: null, tempoAcumulado: 900 },
    bancaRelevance: { hotTopics: [`ass_${scenario}`], userMappings: {}, lessonMappings: {} },
    driveFileId: `synthetic-drive-${scenario}`,
    lastSync: `${day}T12:00:00.000Z`,
  });
  return state;
}

function stableIdCompare(left, right) {
  // Total key is (ID type, canonical value): numbers sort numerically before strings.
  const leftType = typeof left;
  const rightType = typeof right;
  const typeOrder = type => type === 'number' ? 0 : type === 'string' ? 1 : 2;
  const leftTypeOrder = typeOrder(leftType);
  const rightTypeOrder = typeOrder(rightType);
  if (leftTypeOrder !== rightTypeOrder) return leftTypeOrder - rightTypeOrder;
  if (leftType !== rightType) return leftType < rightType ? -1 : 1;
  if (leftType === 'number') return left < right ? -1 : left > right ? 1 : 0;
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Flatten a V12 backup or codec result into stable, codec-owned business records. */
export function canonicalBusinessState(snapshot) {
  const source = snapshot?.payload || snapshot;
  const records = source?.records && !Array.isArray(source.records)
    ? source.records
    : convertBackupV12(source).records;
  return Object.values(records).flat().map(record => structuredClone(record)).sort((left, right) => {
    const typeOrder = left.entityType < right.entityType ? -1 :
      left.entityType > right.entityType ? 1 : 0;
    return typeOrder || stableIdCompare(left.entityId, right.entityId);
  });
}

function buildPendingFixture(state, uid, generationId) {
  const item = canonicalBusinessState(state).find(record => record.entityType === 'evento');
  const data = { ...item, data: { ...item.data, titulo: `${item.data.titulo} pendente` } };
  const dataText = encodeRecordData(data);
  const opId = `pending_${uid}`;
  return {
    uid,
    generationId,
    opId,
    entityKey: item.key,
    entityType: item.entityType,
    entityId: item.entityId,
    collection: 'eventos',
    path: item.path,
    baseRevision: 1,
    revision: 2,
    action: 'upsert',
    data: data.data,
    dataText,
    opDigest: createHash('sha256').update(dataText).digest('hex'),
    status: 'pending',
  };
}

function legacyEnvelope(state, scenario) {
  const payload = structuredClone(state);
  delete payload.driveFileId;
  delete payload.lastSync;
  return {
    version: 1,
    schemaVersion: 12,
    deviceId: `simple-harness-${scenario}`,
    payloadUpdatedAt: '2026-12-07T12:00:00.000Z',
    sentAt: '2026-12-07T12:00:00.000Z',
    payload,
  };
}

export function createSimpleFixtures() {
  const stateA = makeState('a', 128);
  const stateB = makeState('b', 128);
  const stateAtCapacity = makeState('capacity', MAX_RETA_FINAL_BLOCKS);
  const legacyState = legacyEnvelope(stateA, 'a');
  const userA = { uid: UID_A, generationId: GENERATION_A, state: stateA };
  const userB = { uid: UID_B, generationId: GENERATION_B, state: stateB };
  return {
    users: { A: userA, B: userB },
    stateA,
    stateB,
    stateAtCapacity,
    legacy: {
      snapshot: legacyState,
      entities: [
        { collection: 'editais', id: `edital_a`, data: stateA.editais[0] },
        { collection: 'eventos', id: `evento_a`, data: stateA.eventos[0] },
      ],
    },
    pending: buildPendingFixture(stateA, UID_A, GENERATION_A),
    conflict: {
      id: 'synthetic_conflict_evento_a',
      entityKey: 'evento:evento_a',
      kind: 'same-field',
      localValue: 'alteração local sintética',
      remoteValue: 'alteração remota sintética',
      resolved: false,
    },
    recordsA: canonicalBusinessState(stateA),
    recordsB: canonicalBusinessState(stateB),
  };
}

export async function installNetworkGuard(pageOrContext, blockedRequests, guardedContexts) {
  const context = typeof pageOrContext.context === 'function'
    ? pageOrContext.context()
    : pageOrContext;
  if (!context || typeof context.route !== 'function' ||
    typeof context.routeWebSocket !== 'function') {
    throw new TypeError(
      'O harness exige Page ou BrowserContext Playwright com route e routeWebSocket.',
    );
  }
  if (guardedContexts.has(context)) return;
  const handler = async route => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') &&
      isLoopbackHostname(url.hostname)) {
      await route.continue();
      return;
    }
    blockedRequests.push(`${url.origin}${url.pathname}`);
    await route.abort('blockedbyclient');
  };
  await context.route('**/*', handler);
  const webSocketRouteState = { active: true };
  const webSocketMatcher = () => webSocketRouteState.active;
  const webSocketHandler = async webSocket => {
    const value = webSocket.url();
    if (isLoopbackWebSocketEndpoint(value)) {
      webSocket.connectToServer();
      return;
    }
    try {
      const url = new URL(value);
      blockedRequests.push(`${url.protocol}//${url.host}${url.pathname}`);
    } catch {
      blockedRequests.push('[invalid-websocket-url]');
    }
    await webSocket.close({ code: 1008, reason: 'Non-loopback WebSocket blocked by simple harness' });
  };
  await context.routeWebSocket(webSocketMatcher, webSocketHandler);
  guardedContexts.set(context, {
    handler,
    webSocketHandler,
    webSocketMatcher,
    webSocketRouteState,
  });
}

export async function removeNetworkGuard(context, guardedContexts) {
  const handlers = guardedContexts.get(context);
  if (!handlers) return;

  await context.unroute('**/*', handlers.handler).catch(() => {});
  handlers.webSocketRouteState.active = false;
  // Playwright releases without unrouteWebSocket stop matching through this predicate.
  if (typeof context.unrouteWebSocket === 'function') {
    await context.unrouteWebSocket(
      handlers.webSocketMatcher,
      handlers.webSocketHandler,
    ).catch(() => {});
  }
  guardedContexts.delete(context);
}

async function seedLegacy(environment, user, envelope, entities) {
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', user.uid, 'snapshots', 'main'), envelope);
    for (const entity of entities) {
      await setDoc(doc(db, 'users', user.uid, 'entities', entity.collection, entity.id), entity.data);
    }
  });
}

/** Create synthetic V1 fixtures on a demo Firestore Emulator project only. */
export async function createSimpleHarness(options = {}) {
  const projectId = options.projectId || DEFAULT_PROJECT_ID;
  const authHost = options.authHost || process.env.AUTH_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST || DEFAULT_AUTH_HOST;
  const firestoreHost = options.firestoreHost ||
    process.env.FIRESTORE_EMULATOR_HOST || DEFAULT_FIRESTORE_HOST;
  const backupUrl = options.backupUrl ?? DEFAULT_BACKUP_URL;
  assertIsolatedEnvironment({ projectId, authHost, firestoreHost, backupUrl });

  const { environment, hub } = options.environment && options.hub
    ? { environment: options.environment, hub: options.hub }
    : await createV1T11Harness({ projectId, firestoreHost });
  const fixture = createSimpleFixtures();
  const blockedRequests = [];
  const guardedContexts = new Map();
  await hub.reset();
  for (const user of Object.values(fixture.users)) {
    await hub.seedUser(user);
  }
  await seedLegacy(environment, fixture.users.A, fixture.legacy.snapshot, fixture.legacy.entities);

  const controllers = {
    hub,
    blockedRequests,
    fixtures: fixture,
    async installPage(page, { uid = UID_A } = {}) {
      await installNetworkGuard(page, blockedRequests, guardedContexts);
      await hub.installPage(page, { uid });
    },
    authenticate(uid = UID_A) {
      if (![UID_A, UID_B].includes(uid)) {
        throw new TypeError('UID fora do conjunto sintético do harness.');
      }
      return environment.authenticatedContext(uid);
    },
    async seedScenario({ user = 'A', state, generationId } = {}) {
      const profile = fixture.users[user];
      if (!profile) throw new TypeError('Perfil sintético desconhecido.');
      await hub.reset();
      await hub.seedUser({ ...profile, state: state || profile.state,
        generationId: generationId || profile.generationId });
      if (user === 'A') {
        await seedLegacy(environment, profile, fixture.legacy.snapshot, fixture.legacy.entities);
      }
    },
    async cleanup() {
      for (const context of guardedContexts.keys()) {
        await removeNetworkGuard(context, guardedContexts);
      }
      await environment.cleanup();
    },
  };

  return { fixture, controllers };
}
