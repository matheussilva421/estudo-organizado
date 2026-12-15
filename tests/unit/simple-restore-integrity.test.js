import { describe, expect, it } from 'vitest';
import { createBaseState, createEvento } from '../helpers/state-builders.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { applyDelta, createProjection } from '../../src/js/sync/simple/projection.js';
import {
  buildBackupEnvelope,
  previewRestore,
  validateBackupEnvelope,
} from '../../src/js/sync/simple/backup.js';

const EXPECTED_KINDS = [
  'editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones',
];
const scope = { uid: 'synthetic-user', generation: 'synthetic-generation' };

function completeProjection(state) {
  const records = normalizeStateRecords(state, { includeAutomaticEvents: true });
  let projection = createProjection({ scope, expectedKinds: EXPECTED_KINDS });
  for (const kind of EXPECTED_KINDS) {
    projection = applyDelta(projection, {
      uid: scope.uid,
      generation: scope.generation,
      kind,
      documents: Object.entries(records[kind]).map(([id, data]) => ({ id, data })),
      metadata: { fromCache: false, hasPendingWrites: false },
    }).projection;
  }
  return projection;
}

describe('simple restore integrity', () => {
  it('does not invent a changed config when previewing a real backup on an empty account', async () => {
    const empty = await buildBackupEnvelope({
      projection: completeProjection({ schemaVersion: 12 }),
      scope,
      fromProjection: true,
    });
    const incomingState = createBaseState({
      schemaVersion: 12,
      eventos: [createEvento({ id: 'ev_from_backup' })],
      config: {
        visualizacao: 'semana',
        primeirodiaSemana: 1,
        mostrarNumeroSemana: true,
        agruparEventos: false,
        frequenciaRevisao: [1, 7, 30, 90],
        materiasPorDia: 2,
        tema: 'codex',
      },
    });
    const incoming = await buildBackupEnvelope({
      projection: completeProjection(incomingState),
      scope,
      fromProjection: true,
    });

    const preview = previewRestore(incoming, empty.data);

    expect(empty.data.config).toBeUndefined();
    expect(preview.complete).toBe(true);
    expect(preview.blockingReasons).toEqual([]);
    expect(preview.changes.collections.eventos.added).toBe(1);
  });

  it('builds a verified envelope from a legacy JSON backup using the active scope', async () => {
    const env = await import('../../src/js/sync/simple/backup.js');
    expect(typeof env.buildLegacyBackupEnvelope).toBe('function');

    const legacy = createBaseState({
      schemaVersion: 12,
      eventos: [createEvento({ id: 'ev_legacy', titulo: 'Evento legado preservado' })],
    });
    const envelope = await env.buildLegacyBackupEnvelope(legacy, { scope });

    expect(validateBackupEnvelope(envelope, { expectedScope: scope })).toMatchObject({
      ok: true,
      completeness: { complete: true },
    });
    expect(envelope.data.eventos).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'ev_legacy', titulo: 'Evento legado preservado' }),
    ]));
    expect(envelope.data.config.visualizacao).toBe('mes');
    expect(envelope.data.config.firestoreSync).toBeUndefined();
  });
});
