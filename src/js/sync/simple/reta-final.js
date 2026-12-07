import { normalizeStateRecords } from './domain-commands.js';
import { MAX_RETA_FINAL_BLOCKS, validateRetaFinalPayload } from '../../logic/reta-final-core.js';
import { validateRetaFinalPortable } from '../../logic/reta-final-portable.js';
import { sha256Utf8 } from '../v1-next/sha256.js';

const MAX_BATCH_WRITES = 500;
const MAX_BATCH_BYTES = 9 * 1024 * 1024;
const MAX_STAGE_BYTES = 512 * 1024;
const MAX_STAGE_BLOCKS = 128;
const clone = value => value === undefined ? undefined : structuredClone(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function digest(value) { return sha256Utf8(canonical(value)); }
function stableId(prefix, value) { return `${prefix}_${digest(value)}`; }
function sameValue(left, right) { return canonical(left) === canonical(right); }

function normalizedPlanRecords(plan) {
  return normalizeStateRecords(plan ? { planejamento: plan } : {});
}

function rejected(reason, intentId = null) {
  return { kind: 'domainRejection', status: 'rejected', intentId, reason, writes: [] };
}

function validLimit(value) {
  return Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, MAX_RETA_FINAL_BLOCKS)
    : 0;
}

function validateV2References(payload) {
  const blockIds = new Set();
  for (const block of payload.blocos) {
    if (!isRecord(block) || typeof block.id !== 'string' || !block.id.trim() || blockIds.has(block.id)) {
      return 'IDs dos blocos ausentes ou duplicados.';
    }
    blockIds.add(block.id);
    if (typeof block.discId !== 'string' || !block.discId.trim() || !Array.isArray(block.topicos)) {
      return 'Referências de disciplina ou tópicos inválidas.';
    }
    const references = new Set();
    for (const topic of block.topicos) {
      if (!isRecord(topic)) return 'Referência de tópico inválida.';
      const hasAssunto = typeof topic.assId === 'string' && Boolean(topic.assId.trim());
      const hasAula = typeof topic.aulaId === 'string' && Boolean(topic.aulaId.trim());
      if (hasAssunto === hasAula) return 'Referência de tópico deve apontar para assunto ou aula.';
      const reference = hasAssunto ? `ass:${topic.assId}` : `aula:${topic.aulaId}`;
      if (references.has(reference)) return 'Referência repetida no bloco.';
      references.add(reference);
    }
  }
  return null;
}

function legacyPlan(payload, limit) {
  const result = validateRetaFinalPayload(payload);
  if (!result.valid) return { reason: result.errors[0] || 'JSON de Reta Final inválido.' };
  const count = payload.dias.reduce((total, day) => total + day.blocos.length, 0);
  if (count > limit) return { reason: `Reta Final excede o limite de ${limit} blocos.` };
  const planId = stableId('rfplan', payload);
  const blocks = [];
  const days = [...payload.dias].sort((left, right) => left.data.localeCompare(right.data));
  for (const day of days) {
    for (const source of day.blocos) {
      const discipline = source.disciplina.trim();
      const discId = stableId('rfdisc', discipline.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
      const topics = (Array.isArray(source.topicos) ? source.topicos : [])
        .filter(topic => typeof topic === 'string' && topic.trim())
        .map(topic => ({
          assId: stableId('rfass', [discId, topic.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()]),
          aulaId: null,
        }));
      if (typeof source.aula === 'string' && source.aula.trim()) {
        topics.push({
          assId: null,
          aulaId: stableId('rfaula', [discId, source.aula.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()]),
        });
      }
      const identity = { planId, date: day.data, ordinal: blocks.length, discId, topics };
      blocks.push({
        id: stableId('rf', identity), discId, topicos: topics,
        minutos: source.minutos || payload.minutosPadrao || 60,
        ordem: blocks.length, data: day.data, dataOriginal: day.data,
        dataPlanejada: day.data, status: 'pendente', rolagens: 0,
        ...(typeof source.notas === 'string' ? { notas: source.notas } : {}),
      });
    }
  }
  return { plan: {
    ativo: true, tipo: 'reta_final', planId, schemaVersionRetaFinal: 2,
    revision: 1, updatedAt: null,
    retaFinal: {
      nome: payload.nome || 'Reta Final', dataFinal: payload.dataFinal,
      minutosPadrao: payload.minutosPadrao || 60, blocos: blocks,
    },
  } };
}

/** Validate a legacy V1 or portable V2 import without changing application state. */
export function validatePlanImport(payload, baselineLimit = MAX_RETA_FINAL_BLOCKS) {
  const limit = validLimit(baselineLimit);
  if (!isRecord(payload)) return { ok: false, reason: 'O arquivo não contém um objeto JSON válido.' };
  if (payload.versao === 1) {
    const legacy = legacyPlan(payload, limit);
    return legacy.reason ? { ok: false, reason: legacy.reason } : { ok: true, plan: legacy.plan };
  }
  const validation = validateRetaFinalPortable(payload);
  if (!validation.valid) return { ok: false, reason: validation.errors[0] || 'JSON de Reta Final inválido.' };
  if (payload.blocos.length > limit) return { ok: false, reason: `Reta Final excede o limite de ${limit} blocos.` };
  const referenceError = validateV2References(payload);
  if (referenceError) return { ok: false, reason: referenceError };
  return { ok: true, plan: {
    ativo: true,
    tipo: 'reta_final',
    planId: payload.planId,
    schemaVersionRetaFinal: 2,
    revision: Math.max(1, payload.exportRevision + 1),
    updatedAt: null,
    ...(payload.provenance ? { provenance: clone(payload.provenance) } : {}),
    retaFinal: {
      nome: payload.nome,
      dataFinal: payload.dataFinal,
      minutosPadrao: payload.minutosPadrao,
      ...(payload.capacidade ? { capacidade: clone(payload.capacidade) } : {}),
      blocos: payload.blocos.map((block, index) => ({
        ...clone(block), ordem: index, data: block.dataPlanejada,
        status: 'pendente', rolagens: 0,
      })),
    },
  } };
}

function makeCommand(scope, generation, intentId, action, writes) {
  return { uid: scope.uid, generation, intentId, action, writes };
}

function writeBytes(writes) { return new TextEncoder().encode(canonical(writes)).length; }

function buildPublication({ scope, generation, intentId, action, currentPlan, nextPlan, writes }) {
  const publicationId = stableId('rfpub', { uid: scope.uid, generation, intentId, action, plan: nextPlan });
  const allBlocks = nextPlan?.retaFinal?.blocos || [];
  const chunks = [];
  let chunk = [];
  for (const block of allBlocks) {
    const next = [...chunk, block];
    if (chunk.length && (chunk.length >= MAX_STAGE_BLOCKS ||
      writeBytes([{ action: 'create', kind: 'meta', docId: 'stage', data: { blocks: next } }]) > MAX_STAGE_BYTES)) {
      chunks.push(chunk);
      chunk = [block];
    } else chunk = next;
  }
  if (chunk.length) chunks.push(chunk);
  const stages = chunks.map((blocks, index) => {
    const docId = `retaFinalPublication:${publicationId}:stage:${index}`;
    const data = {
      contract: 'simple.reta-final-publication-stage.v1', publicationId,
      planId: nextPlan.planId, revision: nextPlan.revision, index,
      blockIds: blocks.map(block => block.id), blocks: clone(blocks), digest: digest(blocks),
    };
    return {
      docId, digest: data.digest, count: blocks.length,
      command: makeCommand(scope, generation, stableId('rfstage', { publicationId, index, data }),
        `${action}-stage`, [{ action: 'create', kind: 'meta', docId, data }]),
    };
  });
  const manifestId = `retaFinalPublication:${publicationId}:manifest`;
  const manifest = {
    contract: 'simple.reta-final-publication.v1', publicationId,
    planId: nextPlan?.planId || currentPlan?.planId || stableId('rfplan', intentId),
    revision: Number(nextPlan?.revision) || Number(currentPlan?.revision || 0) + 1,
    intentId,
    stages: stages.map(({ docId, digest: stageDigest, count }) => ({ docId, digest: stageDigest, count })),
    blockCount: allBlocks.length, blockIds: allBlocks.map(block => block.id), blockDigest: digest(allBlocks),
  };
  const stageManifest = makeCommand(scope, generation, stableId('rfmanifest', manifest), `${action}-stage-manifest`, [
    { action: 'create', kind: 'meta', docId: manifestId, data: manifest },
  ]);

  // Keep activation under one atomic batch: stage documents are only preparation;
  // normal block documents and the plan pointer become visible together.
  const nextRecords = normalizedPlanRecords(nextPlan);
  const oldRecords = normalizedPlanRecords(currentPlan);
  const blockWrites = Object.entries(nextRecords.retaFinalBlocos).map(([docId, data]) => ({
    action: 'create', kind: 'retaFinalBlocos', docId, data: clone(data),
  }));
  const pointerWrite = writes.find(write => write.kind === 'meta' && write.docId === 'planejamento');
  const superseded = Object.keys(oldRecords.retaFinalBlocos)
    .filter(id => !Object.hasOwn(nextRecords.retaFinalBlocos, id));
  const activationWrites = [
    ...blockWrites,
    ...(pointerWrite ? [pointerWrite] : []),
    { action: 'delete', kind: 'meta', docId: manifestId },
    ...stages.map(stage => ({ action: 'delete', kind: 'meta', docId: stage.docId })),
  ];
  const activate = makeCommand(scope, generation, stableId('rfactivate', manifest), `${action}-activate`, activationWrites);
  const abort = makeCommand(scope, generation, stableId('rfabort', manifest), `${action}-abort`, [
    { action: 'delete', kind: 'meta', docId: manifestId },
    ...stages.map(stage => ({ action: 'delete', kind: 'meta', docId: stage.docId })),
  ]);
  const cleanup = superseded.length
    ? makeCommand(scope, generation, stableId('rfcleanup', { publicationId, superseded }), `${action}-cleanup`,
      superseded.map(docId => ({ action: 'delete', kind: 'retaFinalBlocos', docId })))
    : null;
  const confirmationRequirements = [
    { intentId: stageManifest.intentId, digest: digest(manifest) },
    ...stages.map(stage => ({ intentId: stage.command.intentId, digest: stage.digest })),
  ];
  return {
    kind: 'domainPublication', publicationId, planId: manifest.planId, revision: manifest.revision,
    hash: digest(manifest), manifest,
    stage: stages.map(item => item.command),
    stageManifest,
    activationRequires: confirmationRequirements.map(item => item.intentId),
    activate: {
      semantic: 'atomic-plan-pointer-and-block-write-after-all-stages-confirmed',
      requires: confirmationRequirements,
      afterStagesConfirmed(receipts) {
        const confirmed = new Map((Array.isArray(receipts) ? receipts : []).map(receipt => [receipt?.intentId, receipt]));
        const allConfirmed = confirmationRequirements.every(requirement => {
          const receipt = confirmed.get(requirement.intentId);
          return receipt?.status === 'confirmed' && receipt.digest === requirement.digest;
        });
        return allConfirmed ? clone(activate) : rejected('A publicação ainda não tem confirmação de todos os estágios.', intentId);
      },
    },
    abort: { semantic: 'discard-staging-only; active-plan-is-unchanged', command: abort },
    cleanup: cleanup ? { semantic: 'delete-superseded-owned-blocks-after-activation', command: cleanup } : null,
  };
}

/** Build an atomic plan command, or a domain publication when the batch is too large. */
export function buildPlanCommand({ scope, intentId, action, currentPlan = null, payload, projection } = {}) {
  if (!['import', 'delete', 'replace'].includes(action)) return null;
  const generation = scope?.generation ?? scope?.generationId;
  if (!scope?.uid || !generation || !intentId) return null;
  const stableIntent = String(intentId);
  let nextPlan = null;
  if (action !== 'delete') {
    const validation = validatePlanImport(payload, MAX_RETA_FINAL_BLOCKS);
    if (!validation.ok) return rejected(validation.reason, stableIntent);
    nextPlan = validation.plan;
  }
  if (action === 'import' && currentPlan?.ativo && currentPlan.tipo === 'reta_final') {
    return rejected('Já existe uma Reta Final ativa; use replace para substituí-la.', stableIntent);
  }
  if (action === 'delete' && (!currentPlan || currentPlan.tipo !== 'reta_final')) return null;
  if (action === 'replace' && (!currentPlan || currentPlan.tipo !== 'reta_final')) {
    return rejected('Não há uma Reta Final ativa para substituir.', stableIntent);
  }
  if (nextPlan && currentPlan?.planId === nextPlan.planId &&
    sameValue(currentPlan.retaFinal, nextPlan.retaFinal)) return null;

  if (projection?.completeness?.complete !== true && projection?.complete !== true) {
    return {
      uid: scope.uid, generation, intentId: stableIntent,
      action: `${action}-reta-final`, writes: [], conflicts: [{ reason: 'projection-incomplete' }],
    };
  }

  const before = normalizedPlanRecords(currentPlan);
  const after = normalizedPlanRecords(nextPlan);
  const remote = projection.data || {};
  const writes = [];
  const blockIds = new Set([...Object.keys(before.retaFinalBlocos), ...Object.keys(after.retaFinalBlocos)]);
  for (const docId of blockIds) {
    const previous = before.retaFinalBlocos[docId];
    const next = after.retaFinalBlocos[docId];
    if (sameValue(previous, next)) continue;
    if (next === undefined) {
      if (remote.retaFinalBlocos?.[docId] !== undefined) writes.push({ action: 'delete', kind: 'retaFinalBlocos', docId });
    } else writes.push({ action: 'create', kind: 'retaFinalBlocos', docId, data: clone(next) });
  }
  const previousPlan = before.meta.planejamento;
  const nextPlanRecord = after.meta.planejamento;
  if (!sameValue(previousPlan, nextPlanRecord)) {
    if (nextPlanRecord === undefined) {
      if (remote.meta?.planejamento !== undefined) writes.push({ action: 'delete', kind: 'meta', docId: 'planejamento' });
    } else writes.push({ action: 'create', kind: 'meta', docId: 'planejamento', data: clone(nextPlanRecord) });
  }
  if (!writes.length) return null;
  const domainAction = `${action}-reta-final`;
  if (writes.length <= MAX_BATCH_WRITES && writeBytes(writes) <= MAX_BATCH_BYTES) {
    return makeCommand(scope, generation, stableIntent, domainAction, writes);
  }
  return buildPublication({ scope, generation, intentId: stableIntent, action: domainAction,
    currentPlan, nextPlan, writes });
}
