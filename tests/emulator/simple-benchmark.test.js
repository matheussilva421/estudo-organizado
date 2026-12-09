import { Buffer } from 'node:buffer';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, onSnapshot, setDoc, updateDoc,
  waitForPendingWrites, writeBatch,
} from 'firebase/firestore';
import { createSimpleRepository } from '../../src/js/sync/simple/repository.js';
import {
  applyDelta, createProjection, getCompleteness,
} from '../../src/js/sync/simple/projection.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const separator = emulatorHost.lastIndexOf(':');
const PROJECT_ID = 'demo-estudo-v1-simple-benchmark';
const KINDS = ['editais', 'disciplinas', 'eventos', 'habitos',
  'retaFinalBlocos', 'meta', 'tombstones'];
const METRICS_PATH = resolve('.goal-work/evidence/pre-g4-benchmark-simple.json');

let environment;

const NODE_FIRESTORE = {
  collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, waitForPendingWrites,
  writeBatch: dbRef => writeBatch(dbRef),
};

function recoveryStub() {
  const drafts = new Map();
  return {
    async saveRecoveryDraft(command) { drafts.set(command.intentId, structuredClone(command)); },
    async reconcileRecoveryDraft(intentId) { drafts.delete(intentId); return { status: 'reconciled' }; },
    async listRecoveryDrafts() { return [...drafts.values()]; },
  };
}

function buildState(blockCount) {
  const blocks = Array.from({ length: blockCount }, (_, index) => ({
    id: `block_${index}`,
    discId: 'disc',
    minutos: 30,
    topicos: [{ assId: `ass_${index % 40}` }],
    ordem: index,
    dataPlanejada: '2026-12-09',
    data: '2026-12-09',
    status: 'pendente',
  }));
  const eventos = Array.from({ length: 90 }, (_, index) => ({
    id: `event_${index}`,
    titulo: `Evento ${index}`,
    data: '2026-12-09',
    status: 'agendado',
    tempoAcumulado: 0,
    duracao: 60,
    tipo: 'conteudo',
    discId: 'disc',
    assId: `ass_${index % 40}`,
  }));
  return {
    schemaVersion: 12,
    editais: [{
      id: 'ed',
      nome: 'Benchmark',
      cor: '#0f766e',
      arquivado: false,
      disciplinas: [{
        id: 'disc',
        nome: 'Disciplina Benchmark',
        icone: '📚',
        cor: '#0f766e',
        arquivada: false,
        assuntos: Array.from({ length: 40 }, (_, index) => ({
          id: `ass_${index}`, nome: `Assunto ${index}`, concluido: false,
          revisoesFetas: [], adiamentos: 0, linkedAulaIds: [],
        })),
        aulas: [],
      }],
    }],
    eventos,
    habitos: {},
    planejamento: {
      ativo: true,
      tipo: 'reta_final',
      retaFinal: { dataFinal: '2026-12-20', blocos: blocks },
      sequencia: [],
    },
    config: { visualizacao: 'mes' },
    cronoLivre: { _timerStart: null, tempoAcumulado: 0 },
  };
}

async function seedDataset({ uid, generation, state }) {
  const records = normalizeStateRecords(state);
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    let batch = writeBatch(db);
    let count = 0;
    for (const kind of KINDS) {
      for (const [id, data] of Object.entries(records[kind] || {})) {
        batch.set(doc(db, 'users', uid, 'v1SimpleNamespaces', generation, kind, id), data);
        count += 1;
        if (count % 400 === 0) { await batch.commit(); batch = writeBatch(db); }
      }
    }
    await batch.commit();
    await setDoc(doc(db, 'users', uid, 'v1SimpleControl', 'current'), {
      schemaVersion: 1, generationId: generation, state: 'simple',
    });
    await setDoc(doc(db, 'users', uid, 'snapshots', 'main'), {
      version: 1, deviceId: 'benchmark', payloadUpdatedAt: new Date().toISOString(),
      payload: state,
    });
  });
  const documents = KINDS.reduce((sum, kind) => sum + Object.keys(records[kind] || {}).length, 0);
  return { records, documents };
}

function openProjection(db, uid, generation) {
  const repository = createSimpleRepository({
    db, scope: { uid, generation, epoch: 1 }, recovery: recoveryStub(),
    firestore: NODE_FIRESTORE,
  });
  let projection = createProjection({
    scope: { uid, generation }, expectedKinds: KINDS,
  });
  const counters = { callbacks: 0, changes: 0, errors: 0 };
  const started = performance.now();
  const unsubscribers = KINDS.map(kind => repository.subscribe(kind, delta => {
    counters.callbacks += 1;
    counters.changes += delta.changes?.length || 0;
    if (delta.error) counters.errors += 1;
    projection = applyDelta(projection, delta).projection;
  }));
  return { repository, counters, unsubscribers, get projection() { return projection; }, started };
}

async function waitComplete(session, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const completeness = getCompleteness(session.projection);
    if (completeness.complete && completeness.source === 'server') {
      return { latencyMs: Number((performance.now() - session.started).toFixed(3)), completeness };
    }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 25));
  }
  throw new Error('Benchmark projection did not become complete.');
}

async function benchmarkDataset(name, blockCount) {
  const uid = `bench_${name}`;
  const generation = `gen_bench_${name}`;
  const state = buildState(blockCount);
  const seeded = await seedDataset({ uid, generation, state });
  const db = environment.authenticatedContext(uid).firestore();

  const cold = openProjection(db, uid, generation);
  const coldResult = await waitComplete(cold);
  const coldCounters = { ...cold.counters };
  cold.unsubscribers.forEach(stop => stop());

  const warm = openProjection(db, uid, generation);
  const warmResult = await waitComplete(warm);
  const warmCounters = { ...warm.counters };

  const peer = openProjection(db, uid, generation);
  await waitComplete(peer);
  const writeSession = warm;
  const eventId = 'event_0';
  const writeStarted = performance.now();
  const write = await writeSession.repository.submit({
    intentId: `bench_edit_${name}_${Date.now()}`,
    action: 'patch', kind: 'eventos', docId: eventId,
    changes: { titulo: `Editado ${name}`, tempoAcumulado: 120 },
  });
  const writeLatency = Number((performance.now() - writeStarted).toFixed(3));
  const propagationStarted = performance.now();
  const propagationDeadline = Date.now() + 10_000;
  while (Date.now() < propagationDeadline) {
    if ((peer.projection.data.eventos?.[eventId]?.tempoAcumulado) === 120) break;
    await new Promise(resolvePromise => setTimeout(resolvePromise, 25));
  }
  const propagationMs = Number((performance.now() - propagationStarted).toFixed(3));
  const propagated = peer.projection.data.eventos?.[eventId]?.tempoAcumulado === 120;
  peer.unsubscribers.forEach(stop => stop());

  // The simple cutover fence intentionally blocks this legacy write for the
  // active simple generation. Bypass rules only to measure the 10.21 path.
  const legacyStarted = performance.now();
  let legacyPayload;
  await environment.withSecurityRulesDisabled(async context => {
    const legacyDb = context.firestore();
    const legacySnapshot = await getDoc(doc(legacyDb, 'users', uid, 'snapshots', 'main'));
    const payload = structuredClone(legacySnapshot.data());
    payload.payload.eventos[0].titulo = `Legacy ${name}`;
    payload.payloadUpdatedAt = new Date().toISOString();
    await setDoc(doc(legacyDb, 'users', uid, 'snapshots', 'main'), payload);
    legacyPayload = payload;
  });
  const legacyLatency = Number((performance.now() - legacyStarted).toFixed(3));
  const legacyBytes = Buffer.byteLength(JSON.stringify(legacyPayload), 'utf8');
  const singleEventBytes = Buffer.byteLength(JSON.stringify(
    writeSession.projection.data.eventos[eventId]), 'utf8');
  warm.unsubscribers.forEach(stop => stop());

  await environment.clearFirestore();
  return {
    dataset: name,
    blocks: blockCount,
    documents: seeded.documents,
    coldStart: { latencyMs: coldResult.latencyMs, ...coldCounters },
    secondSession: { latencyMs: warmResult.latencyMs, ...warmCounters },
    incrementalWrite: {
      status: write.status,
      latencyMsToAck: writeLatency,
      writes: 1,
      eventJsonBytes: singleEventBytes,
      propagationMs,
      propagated,
    },
    legacySnapshotWrite: {
      latencyMsToAck: legacyLatency,
      writes: 1,
      reads: 1,
      snapshotJsonBytes: legacyBytes,
      fullBaselineRewrite: true,
    },
  };
}

beforeAll(async () => {
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: emulatorHost.slice(0, separator),
      port: Number(emulatorHost.slice(separator + 1)),
      rules: await readFile('firestore.rules', 'utf8'),
    },
  });
  await environment.clearFirestore();
});

afterAll(async () => { await environment?.cleanup(); });

it('records comparable 128/256-block metrics for simple and legacy snapshot protocols', async () => {
  const small = await benchmarkDataset('b128', 128);
  const large = await benchmarkDataset('b256', 256);
  const metrics = {
    generatedAt: new Date().toISOString(),
    environment: {
      backend: `Firestore Emulator ${emulatorHost}`,
      projectId: PROJECT_ID,
      data: 'synthetic benchmark fixture',
      caveat: 'Emulator locality is not production latency, billing or device performance.',
    },
    baseline: 'Legacy 10.21 snapshots/main full-document write path, unchanged in this tree',
    candidate: '10.71 simple per-entity repository and projection',
    datasets: [small, large],
    methodology: {
      coldStart: 'Time from opening seven listeners until all kinds are server-confirmed',
      secondSession: 'A second repository/projection over the same emulator and user',
      incrementalWrite: 'One patch to one event document and propagation to a peer listener',
      legacyWrite: 'One read plus one full snapshots/main rewrite of the same state',
      bytes: 'UTF-8 JSON bytes before SDK wire encoding',
    },
  };
  await mkdir(dirname(METRICS_PATH), { recursive: true });
  await writeFile(METRICS_PATH, `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');
  expect(small.documents).toBeGreaterThan(200);
  expect(large.documents).toBeGreaterThan(small.documents);
  expect(small.incrementalWrite.propagated).toBe(true);
  expect(large.incrementalWrite.propagated).toBe(true);
  expect(large.legacySnapshotWrite.snapshotJsonBytes)
    .toBeGreaterThan(large.incrementalWrite.eventJsonBytes * 10);
  expect(small.incrementalWrite.status).toBe('confirmed');
});
