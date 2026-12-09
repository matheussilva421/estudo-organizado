import { expect, test } from '@playwright/test';

test('simple backup contract distinguishes complete, partial and legacy restore', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ buildBackupEnvelope, validateBackupEnvelope, previewRestore }, projection, domain] =
      await Promise.all([
        import('/js/sync/simple/backup.js'),
        import('/js/sync/simple/projection.js'),
        import('/js/sync/simple/domain-commands.js'),
      ]);
    const scope = { uid: 'backup-user', generation: 'backup-generation' };
    const kinds = ['editais', 'disciplinas', 'eventos', 'habitos',
      'retaFinalBlocos', 'meta', 'tombstones'];
    const state = {
      schemaVersion: 12,
      editais: [{ id: 'ed_1', nome: 'Edital', cor: '#0f766e', disciplinas: [] }],
      eventos: [{ id: 'ev_1', titulo: 'Evento', data: '2026-12-09', status: 'agendado', tempoAcumulado: 0 }],
      arquivo: [], revisoes: [], habitos: { questoes: [], revisao: [] },
      config: { visualizacao: 'mes' },
    };
    const records = domain.normalizeStateRecords(state);
    let complete = projection.createProjection({ scope, expectedKinds: kinds });
    for (const kind of kinds) {
      complete = projection.applyDelta(complete, {
        uid: scope.uid, generation: scope.generation, kind,
        changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
        metadata: { fromCache: false, hasPendingWrites: false },
      }).projection;
    }
    const envelope = await buildBackupEnvelope({ projection: complete, recovery: state, scope });
    const partial = projection.createProjection({ scope, expectedKinds: kinds });
    let partialRejected = false;
    try { await buildBackupEnvelope({ projection: partial, recovery: state, scope }); }
    catch { partialRejected = true; }
    const legacyValidation = validateBackupEnvelope({ ...state });
    const preview = previewRestore(envelope, { ...state, eventos: [] });
    return {
      envelopeValid: validateBackupEnvelope(envelope).ok,
      partialRejected,
      legacyValid: legacyValidation.ok,
      previewChanges: preview.changes?.collections?.eventos?.added,
      credentialLeak: JSON.stringify(envelope).includes('cfToken'),
    };
  });
  expect(result).toMatchObject({
    envelopeValid: true,
    partialRejected: true,
    legacyValid: true,
      previewChanges: 1,
    credentialLeak: false,
  });
});
