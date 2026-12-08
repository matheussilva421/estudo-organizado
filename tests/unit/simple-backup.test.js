import { describe, expect, it } from 'vitest';
import { createExportableState } from '../../src/js/store/export-state.js';
import { normalizeStateRecords } from '../../src/js/sync/simple/domain-commands.js';
import { applyDelta, createProjection } from '../../src/js/sync/simple/projection.js';
import {
  buildInstalledBackupEnvelope,
  buildBackupEnvelope,
  createVerifiedPreRestoreBackup,
  getSimpleBackupAdapter,
  previewRestore,
  registerSimpleBackupAdapter,
  restoreWithExpectedFingerprint,
  validateBackupEnvelope,
} from '../../src/js/sync/simple/backup.js';
import { createBaseState, createEvento } from '../helpers/state-builders.js';
import { sha256Utf8 } from '../../src/js/sync/v1-next/sha256.js';

const EXPECTED_KINDS = [
  'editais', 'disciplinas', 'eventos', 'habitos', 'retaFinalBlocos', 'meta', 'tombstones',
];
const scope = { uid: 'synthetic-user', generation: 'synthetic-generation' };

function completeProjection({ pending = false, state = createBaseState({ schemaVersion: 12 }) } = {}) {
  const records = normalizeStateRecords(state);
  let projection = createProjection({ scope, expectedKinds: EXPECTED_KINDS });
  for (const kind of EXPECTED_KINDS) {
    projection = applyDelta(projection, {
      uid: scope.uid,
      generation: scope.generation,
      kind,
      changes: Object.entries(records[kind]).map(([id, data]) => ({ type: 'added', id, data })),
      metadata: { fromCache: false, hasPendingWrites: pending },
    }).projection;
  }
  return projection;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function rehashEnvelope(envelope) {
  const { contentHash: _contentHash, ...payload } = envelope;
  return { ...payload, contentHash: sha256Utf8(canonicalJson(payload)) };
}

describe('simple backup envelope', () => {
  it('incomplete_cache_refuses_full_backup', async () => {
    const projection = createProjection({ scope, expectedKinds: EXPECTED_KINDS });
    const state = createBaseState({ schemaVersion: 12 });
    const validBackup = await buildBackupEnvelope({
      projection: completeProjection(), recovery: state, scope,
    });
    const validBackupBefore = structuredClone(validBackup);

    await expect(buildBackupEnvelope({ projection, recovery: state, scope }))
      .rejects.toThrow(/complete|completude/i);

    const partial = await buildBackupEnvelope({
      projection, recovery: state, scope, allowPartial: true,
    });
    expect(partial.completeness).toMatchObject({ complete: false, label: 'partial' });
    expect(partial.partialLabel).toMatch(/PARCIAL/i);
    expect(validateBackupEnvelope(partial).ok).toBe(true);
    expect(validBackup).toEqual(validBackupBefore);
  });

  it('complete_pending_snapshot_labeled_unconfirmed', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const projection = completeProjection({ state });
    const envelope = await buildBackupEnvelope({
      projection,
      recovery: { state, pendingUnconfirmed: true, drafts: [{ intentId: 'pending-1' }] },
      scope,
    });

    expect(envelope.completeness).toMatchObject({ complete: true, label: 'complete' });
    expect(envelope.pendingUnconfirmed).toBe(true);
    expect(envelope.recovery.drafts).toHaveLength(1);
  });

  it('hash_roundtrip_semantic_equality', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const envelope = await buildBackupEnvelope({
      projection: completeProjection({ state }),
      recovery: state,
      scope,
    });
    const reordered = Object.fromEntries(Object.entries(envelope).reverse());

    expect(validateBackupEnvelope(reordered)).toMatchObject({ ok: true, completeness: { complete: true } });
  });

  it('old_json_import_preserves_ids', async () => {
    const legacy = createBaseState({
      schemaVersion: 12,
      editais: [{ id: 'legacy-edital', disciplinas: [{
        id: 'legacy-disciplina', aulas: [{ id: 'legacy-aula' }], assuntos: [],
      }] }],
      eventos: [createEvento({ id: 'legacy-evento', aulaId: 'legacy-aula' })],
    });
    const envelope = await buildBackupEnvelope({
      projection: completeProjection({ state: legacy }), recovery: legacy, scope,
    });
    const preview = previewRestore(envelope, createBaseState({ schemaVersion: 12 }));

    expect(envelope.data.editais[0].id).toBe('legacy-edital');
    expect(envelope.data.editais[0].disciplinas[0].aulas[0].id).toBe('legacy-aula');
    expect(envelope.data.eventos[0].id).toBe('legacy-evento');
    expect(preview.complete).toBe(true);
  });

  it('corrupt_hash_rejected', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const envelope = await buildBackupEnvelope({
      projection: completeProjection({ state }),
      recovery: state,
      scope,
    });
    const corrupt = structuredClone(envelope);
    corrupt.data.eventos.push(createEvento({ id: 'tampered-event' }));

    expect(validateBackupEnvelope(corrupt)).toMatchObject({ ok: false, reason: 'content-hash-mismatch' });
  });

  it('validate_backup_requires_nonempty_scope_and_expected_scope', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const valid = await buildBackupEnvelope({
      projection: completeProjection({ state }), recovery: state, scope,
    });
    const emptyUid = rehashEnvelope({ ...structuredClone(valid), scope: { ...scope, uid: '' } });
    const emptyGeneration = rehashEnvelope({ ...structuredClone(valid), scope: { ...scope, generation: '' } });

    expect(validateBackupEnvelope(emptyUid)).toMatchObject({ ok: false, reason: 'invalid-envelope' });
    expect(validateBackupEnvelope(emptyGeneration)).toMatchObject({ ok: false, reason: 'invalid-envelope' });
    expect(validateBackupEnvelope(valid, { expectedScope: { ...scope, uid: 'another-user' } }))
      .toMatchObject({ ok: false, reason: 'scope-mismatch' });
    expect(validateBackupEnvelope(valid, { expectedScope: { ...scope, generation: 'another-generation' } }))
      .toMatchObject({ ok: false, reason: 'scope-mismatch' });
  });

  it('no_credentials_in_export', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    state.config.cfTokenDraft = 'SYNTHETIC_SECRET';
    state.config.firestoreSync = { enabled: true, accessToken: 'SYNTHETIC_ACCESS' };
    state.config.extension = { clientSecret: 'SYNTHETIC_CLIENT_SECRET' };
    state.driveFileId = 'SYNTHETIC_DRIVE_ID';
    state.cache = { lastSnapshot: { value: 'SYNTHETIC_CACHE' } };
    const projectionState = createBaseState({ schemaVersion: 12 });
    projectionState.config.extension = {};
    const envelope = await buildBackupEnvelope({
      projection: completeProjection({ state: projectionState }), recovery: state, scope,
    });

    const legacyExport = createExportableState(state);
    expect(envelope.data).toMatchObject({
      schemaVersion: legacyExport.schemaVersion,
      editais: legacyExport.editais,
      eventos: legacyExport.eventos,
    });
    expect(envelope.data.config).not.toHaveProperty('cfTokenDraft');
    expect(envelope.data.config).not.toHaveProperty('firestoreSync');
    expect(envelope.data.config.extension).toEqual({});
    expect(envelope.data).not.toHaveProperty('cache');
    expect(JSON.stringify(envelope)).not.toMatch(/SYNTHETIC_SECRET|SYNTHETIC_ACCESS|SYNTHETIC_CLIENT_SECRET|SYNTHETIC_DRIVE_ID|SYNTHETIC_CACHE/);
  });

  it('restore_preview_no_mutation', async () => {
    const incoming = createBaseState({
      schemaVersion: 12, eventos: [createEvento({ id: 'incoming' })],
    });
    const envelope = deepFreeze(await buildBackupEnvelope({
      projection: completeProjection({ state: incoming }),
      recovery: incoming,
      scope,
    }));
    const current = deepFreeze(createBaseState({
      schemaVersion: 12, eventos: [createEvento({ id: 'current' })],
    }));
    const beforeEnvelope = structuredClone(envelope);
    const beforeCurrent = structuredClone(current);

    const preview = previewRestore(envelope, current);

    expect(preview.complete).toBe(true);
    expect(preview.changes.collections.eventos).toMatchObject({ added: 1, removed: 1 });
    expect(envelope).toEqual(beforeEnvelope);
    expect(current).toEqual(beforeCurrent);
  });

  it('complete_backup_rejects_projection_state_mismatch', async () => {
    const projectionState = createBaseState({
      schemaVersion: 12, eventos: [createEvento({ id: 'projection-event' })],
    });
    const recoveryState = createBaseState({
      schemaVersion: 12, eventos: [createEvento({ id: 'different-event' })],
    });

    await expect(buildBackupEnvelope({
      projection: completeProjection({ state: projectionState }),
      recovery: recoveryState,
      scope,
    })).rejects.toThrow(/projection|snapshot|consistent/i);
  });

  it('nested_pending_envelope_is_preserved_as_unconfirmed', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const pendingEnvelope = { pendingOperations: [{ opId: 'nested-pending' }] };
    const envelope = await buildBackupEnvelope({
      projection: completeProjection({ state }),
      recovery: { state, recoveryEnvelope: { envelope: pendingEnvelope } },
      scope,
    });

    expect(envelope.pendingUnconfirmed).toBe(true);
    expect(envelope.recovery).toEqual({ envelope: pendingEnvelope });
    const preview = previewRestore(envelope, state);
    expect(preview.blockingReasons).toContain('pending-unconfirmed');
  });

  it('backup_scope_requires_matching_uid_and_generation', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const projection = completeProjection({ state });

    await expect(buildBackupEnvelope({ projection, recovery: state }))
      .rejects.toThrow(/scope/i);
    await expect(buildBackupEnvelope({ projection, recovery: state, scope: { uid: scope.uid } }))
      .rejects.toThrow(/scope/i);
    await expect(buildBackupEnvelope({
      projection, recovery: state, scope: { uid: 'other-user', generation: scope.generation },
    })).rejects.toThrow(/scope/i);
    await expect(buildBackupEnvelope({
      projection, recovery: state, scope: { uid: scope.uid, generation: 'other-generation' },
    })).rejects.toThrow(/scope/i);
  });

  it('simple_backup_adapter_is_opt_in_and_removable', async () => {
    expect(getSimpleBackupAdapter()).toBeNull();
    const state = createBaseState({ schemaVersion: 12 });
    const adapter = {
      readSnapshot: vi.fn(() => ({ projection: completeProjection({ state }), recovery: state, scope })),
      createPreRestoreBackup: vi.fn(async () => buildBackupEnvelope({
        projection: completeProjection({ state }), recovery: state, scope,
      })),
      persistPreRestoreBackup: vi.fn(async () => true),
      getStateFingerprint: vi.fn(async () => 'synthetic-fingerprint'),
      restore: vi.fn(),
    };
    const uninstall = registerSimpleBackupAdapter(adapter);
    try {
      const envelope = await buildInstalledBackupEnvelope();
      expect(adapter.readSnapshot).toHaveBeenCalledOnce();
      expect(validateBackupEnvelope(envelope).ok).toBe(true);
    } finally {
      uninstall();
    }
    expect(getSimpleBackupAdapter()).toBeNull();
  });

  it('restore_adapter_requires_verified_pre_restore_backup', async () => {
    expect(() => registerSimpleBackupAdapter({ readSnapshot: vi.fn(), restore: vi.fn() }))
      .toThrow(/createPreRestoreBackup/i);
    const state = createBaseState({ schemaVersion: 12 });
    const adapter = {
      readSnapshot: vi.fn(),
      createPreRestoreBackup: vi.fn(async () => buildBackupEnvelope({
        projection: completeProjection({ state }), recovery: state, scope,
      })),
      persistPreRestoreBackup: vi.fn(async () => true),
      getStateFingerprint: vi.fn(async () => 'synthetic-fingerprint'),
      restore: vi.fn(),
    };
    const uninstall = registerSimpleBackupAdapter(adapter);
    try {
      const backup = await createVerifiedPreRestoreBackup();
      expect(validateBackupEnvelope(backup.envelope)).toMatchObject({ ok: true, completeness: { complete: true } });
      expect(backup).toMatchObject({ persisted: true, fingerprint: 'synthetic-fingerprint' });
    } finally {
      uninstall();
    }
  });

  it('pre_restore_backup_rejects_null_or_invalid_copy', async () => {
    const adapter = {
      readSnapshot: vi.fn(),
      createPreRestoreBackup: vi.fn(async () => ({ envelope: null, persisted: false })),
      persistPreRestoreBackup: vi.fn(async () => true),
      getStateFingerprint: vi.fn(async () => 'synthetic-fingerprint'),
      restore: vi.fn(),
    };
    const uninstall = registerSimpleBackupAdapter(adapter);
    try {
      await expect(createVerifiedPreRestoreBackup()).rejects.toThrow(/pre-restore backup/i);
      adapter.createPreRestoreBackup.mockResolvedValue({
        envelope: { schemaVersion: 12, eventos: [] }, persisted: true,
      });
      await expect(createVerifiedPreRestoreBackup()).rejects.toThrow(/pre-restore backup/i);
    } finally {
      uninstall();
    }
  });

  it('pre_restore_backup_requires_persistence_confirmation_and_stable_fingerprint', async () => {
    const state = createBaseState({ schemaVersion: 12 });
    const adapter = {
      readSnapshot: vi.fn(() => ({ scope })),
      createPreRestoreBackup: vi.fn(async () => buildBackupEnvelope({
        projection: completeProjection({ state }), recovery: state, scope,
      })),
      persistPreRestoreBackup: vi.fn(async () => false),
      getStateFingerprint: vi.fn(async () => 'synthetic-fingerprint'),
      restore: vi.fn(),
    };
    const uninstall = registerSimpleBackupAdapter(adapter);
    try {
      await expect(createVerifiedPreRestoreBackup()).rejects.toThrow(/persisted/i);
      expect(adapter.persistPreRestoreBackup).toHaveBeenCalledOnce();
      adapter.persistPreRestoreBackup.mockResolvedValue(true);
      adapter.getStateFingerprint.mockResolvedValueOnce('before').mockResolvedValueOnce('after');
      await expect(createVerifiedPreRestoreBackup()).rejects.toThrow(/state changed/i);
    } finally {
      uninstall();
    }
  });

  it('restore_aborts_atomically_when_expected_fingerprint_is_stale', async () => {
    let currentFingerprint = 'changed-before-atomic-restore';
    let mutated = false;
    const adapter = {
      restore: vi.fn(async (_envelope, { expectedFingerprint }) => {
        if (currentFingerprint !== expectedFingerprint) throw new Error('state fingerprint mismatch');
        mutated = true;
      }),
    };

    await expect(restoreWithExpectedFingerprint(adapter, { format: 'verified-envelope' }, 'preview-fingerprint'))
      .rejects.toThrow(/fingerprint mismatch/i);

    expect(adapter.restore).toHaveBeenCalledWith(
      { format: 'verified-envelope' }, { expectedFingerprint: 'preview-fingerprint' },
    );
    expect(mutated).toBe(false);
  });

  it('drive_is_not_automatic_writer', async () => {
    const source = await import('node:fs/promises');
    const text = await source.readFile('src/js/drive-sync.js', 'utf8');
    const callbackStart = text.indexOf('callback: (resp) => {');
    const callbackEnd = text.indexOf('\n      },', callbackStart);

    expect(callbackStart).toBeGreaterThanOrEqual(0);
    expect(text.slice(callbackStart, callbackEnd)).not.toMatch(/syncWithDrive/);
  });
});
