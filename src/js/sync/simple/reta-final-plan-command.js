import { normalizeStateRecords } from './domain-commands.js';
import { getCompleteness } from './projection.js?v=8.37';

const ACTIONS = new Set(['import', 'delete', 'replace']);
const MAX_BATCH_WRITES = 500;

const clone = value => value === undefined ? undefined : structuredClone(value);

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function same(first, second) {
  return stable(first) === stable(second);
}

function currentRuntime(runtime) {
  return runtime || globalThis.window?.EstudoApp?.simpleRuntime || null;
}

function currentProjection(runtime) {
  if (!runtime) return null;
  return typeof runtime.projection === 'function'
    ? runtime.projection()
    : runtime.projection || null;
}

function intentFor(action) {
  const value = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  return `rfplan_${action}_${String(value).replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

/**
 * Write the locally activated Reta Final to the simple namespace, or remove the
 * active remote plan. The local plan is the source of truth for IDs so the
 * server never receives synthetic references that do not exist in the catalog.
 */
export async function submitSimpleRetaFinalPlan({ action, plan = null, state = null,
  runtime, intentId } = {}) {
  if (!ACTIONS.has(action)) {
    return { status: 'rejected', reason: 'Ação de Reta Final inválida.' };
  }
  const activeRuntime = currentRuntime(runtime);
  const repository = activeRuntime?.repository;
  const projection = currentProjection(activeRuntime);
  const scope = repository?.scope;
  if (!repository || typeof repository.submit !== 'function' ||
    !scope?.uid || !scope?.generation || !projection) {
    return { status: 'unavailable', reason: 'Sincronização simple não está pronta.' };
  }

  let completeness;
  try {
    completeness = getCompleteness(projection);
  } catch {
    return { status: 'unavailable', reason: 'A projeção simple não está disponível.' };
  }
  if (completeness.complete !== true || completeness.source !== 'server') {
    return {
      status: 'unavailable',
      reason: 'A projeção simple ainda não foi confirmada pelo servidor.',
    };
  }

  const remote = projection.data || {};
  const writes = [];
  if (action === 'delete') {
    for (const docId of Object.keys(remote.retaFinalBlocos || {})) {
      writes.push({ action: 'delete', kind: 'retaFinalBlocos', docId });
    }
    if (remote.meta?.planejamento !== undefined) {
      writes.push({ action: 'delete', kind: 'meta', docId: 'planejamento' });
    }
  } else {
    if (!plan?.ativo || plan.tipo !== 'reta_final' || !plan.retaFinal) {
      return { status: 'rejected', reason: 'A Reta Final local não está ativa.' };
    }
    const source = state ? { ...state, planejamento: plan } : { planejamento: plan };
    const records = normalizeStateRecords(source);
    const nextPlan = records.meta?.planejamento;
    const nextBlocks = records.retaFinalBlocos || {};
    if (!nextPlan) return { status: 'rejected', reason: 'O plano local não pôde ser serializado.' };

    for (const [docId, data] of Object.entries(nextBlocks)) {
      if (!same(remote.retaFinalBlocos?.[docId], data)) {
        writes.push({ action: 'create', kind: 'retaFinalBlocos', docId, data: clone(data) });
      }
    }
    for (const docId of Object.keys(remote.retaFinalBlocos || {})) {
      if (!Object.hasOwn(nextBlocks, docId)) {
        writes.push({ action: 'delete', kind: 'retaFinalBlocos', docId });
      }
    }
    if (!same(remote.meta?.planejamento, nextPlan)) {
      writes.push({ action: 'create', kind: 'meta', docId: 'planejamento', data: clone(nextPlan) });
    }
    for (const kind of ['editais', 'disciplinas']) {
      for (const [docId, data] of Object.entries(records[kind] || {})) {
        if (!same(remote[kind]?.[docId], data)) {
          writes.push({ action: 'create', kind, docId, data: clone(data) });
        }
      }
    }
  }

  if (!writes.length) return { status: 'noop' };
  if (writes.length > MAX_BATCH_WRITES) {
    return { status: 'unsupported', reason: 'A Reta Final excede o limite de uma escrita atômica.' };
  }
  const command = {
    uid: scope.uid,
    generation: scope.generation,
    intentId: intentId || intentFor(action),
    action: `${action}-reta-final`,
    writes,
  };
  const result = await repository.submit(command);
  return { ...result, status: result?.status || result?.state || 'unknown' };
}
