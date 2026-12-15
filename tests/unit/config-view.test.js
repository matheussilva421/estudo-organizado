import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('views/config-view.js', () => {
  let appModule;
  let storeModule;
  let logicModule;
  let componentsModule;
  let syncCenter;
  let firestoreSync;
  let cloudSync;
  let driveSync;
  let manualSyncModule;
  let simpleBackup;
  let simpleAdapter;
  let adapterCurrentFingerprint;
  let adapterRestoreMutated;
  let installedSimpleAdapter;
  let configView;

  beforeEach(async () => {
    vi.resetModules();
    appModule = {
      THEME_OPTIONS: [
        { value: 'dark', label: 'Grafite' },
        { value: 'light', label: 'Claro' },
        { value: 'auto', label: 'Automático' },
      ],
      applyTheme: vi.fn(),
      normalizeTheme: vi.fn((t) => t || 'dark'),
      showConfirm: vi.fn((msg, cb) => cb()),
      showToast: vi.fn(),
      openModal: vi.fn(),
      getLastSaveStatus: vi.fn(() => null),
      currentView: 'config',
    };
    storeModule = {
      scheduleSave: vi.fn(),
      state: {
        config: {
          darkMode: true,
          tema: 'dark',
          revisoesIntervalo: 7,
          metas: { horasSemana: 20 },
        },
        eventos: [],
        arquivo: [],
        editais: [],
        disciplinas: [],
        revisoes: [],
        planejamento: { ativo: false },
      },
      setState: vi.fn(),
      runMigrations: vi.fn(),
      createExportableState: vi.fn(() => ({ config: {}, eventos: [] })),
      clearData: vi.fn(() => Promise.resolve()),
    };
    logicModule = {
      syncCicloToEventos: vi.fn(),
      invalidateDiscCache: vi.fn(),
      invalidateDashCaches: vi.fn(),
      invalidateRevCache: vi.fn(),
    };
    componentsModule = { renderCurrentView: vi.fn() };
    syncCenter = {
      buildSyncCenterModel: vi.fn(() => ({
        health: { status: 'synced', metrics: {} },
        quiet: {
          title: 'Tudo salvo automaticamente',
          detail: 'Suas alterações ficam salvas neste dispositivo.',
          tone: 'ok',
          primaryAction: null,
        },
        performanceMetrics: [],
        sources: [],
      })),
    };
    firestoreSync = {
      getFirestoreSyncStatus: vi.fn(() => ({ configured: false })),
      previewFirestoreRestore: vi.fn(() => Promise.resolve({ eventos: [{ id: 'fs_remote' }], config: {} })),
      pullFromFirestore: vi.fn(),
    };
    cloudSync = {
      setSyncCreds: vi.fn(() => Promise.resolve()),
      forceCloudflareSync: vi.fn(() => Promise.resolve()),
      pushToCloudflare: vi.fn(() => Promise.resolve(true)),
      mergeFromCloudflare: vi.fn(() => Promise.resolve(true)),
      previewCloudflareRestore: vi.fn(() => Promise.resolve({ eventos: [{ id: 'cf_remote' }], config: {} })),
      pullFromCloudflare: vi.fn(),
    };
    driveSync = {
      disconnectDrive: vi.fn(),
      previewDriveRestore: vi.fn(() => Promise.resolve({ eventos: [{ id: 'drive_remote' }], config: {} })),
      pullFromDrive: vi.fn(),
    };
    manualSyncModule = {
      isSimpleManualFirestoreInstalled: vi.fn(() => false),
      isSimpleManualCloudflareInstalled: vi.fn(() => false),
      readLatestSimpleCloudflareBackup: vi.fn(),
    };
    simpleAdapter = {
      readSnapshot: vi.fn(() => ({
        projection: {},
        recovery: { schemaVersion: 12, eventos: [], config: {} },
        scope: { uid: 'synthetic-user', generation: 'synthetic-generation' },
      })),
      createPreRestoreBackup: vi.fn(async () => ({ format: 'verified-envelope', backupId: 'pre-restore' })),
      persistPreRestoreBackup: vi.fn(async () => true),
      getStateFingerprint: vi.fn(async () => 'synthetic-fingerprint'),
      restore: vi.fn(async (_envelope, { expectedFingerprint } = {}) => {
        if (expectedFingerprint !== adapterCurrentFingerprint) throw new Error('atomic fingerprint mismatch');
        adapterRestoreMutated = true;
      }),
    };
    adapterCurrentFingerprint = 'synthetic-fingerprint';
    adapterRestoreMutated = false;
    installedSimpleAdapter = null;
    simpleBackup = {
      buildBackupEnvelope: vi.fn(async () => ({ format: 'verified-envelope' })),
      buildInstalledBackupEnvelope: vi.fn(async () => {
        const snapshot = await installedSimpleAdapter.readSnapshot();
        return simpleBackup.buildBackupEnvelope(snapshot);
      }),
      createVerifiedPreRestoreBackup: vi.fn(async () => ({
        envelope: await simpleAdapter.createPreRestoreBackup(),
        persisted: true,
        fingerprint: await simpleAdapter.getStateFingerprint(),
      })),
      getSimpleBackupAdapter: vi.fn(() => installedSimpleAdapter),
      isBackupEnvelope: vi.fn(value => value?.format === 'verified-envelope'),
      previewRestore: vi.fn(() => ({ changes: { totals: {} }, conflicts: [], complete: true })),
      validateBackupEnvelope: vi.fn(() => ({ ok: true, completeness: { complete: true, label: 'complete' } })),
      registerSimpleBackupAdapter: vi.fn(adapter => {
        installedSimpleAdapter = adapter;
        return () => { installedSimpleAdapter = null; };
      }),
      restoreWithExpectedFingerprint: vi.fn((adapter, envelope, expectedFingerprint) =>
        adapter.restore(envelope, { expectedFingerprint })),
    };
    vi.doMock('../../src/js/backup-restore.js?v=8.37', () => ({
      previewRestoreImpact: vi.fn(() => ({
        totals: { added: 2, removed: 1, changed: 1, preserved: 3 },
        byCollection: {
          eventos: { added: 1, removed: 1, changed: 0, preserved: 2 },
          habitos: { added: 1, removed: 0, changed: 1, preserved: 1 },
        },
        risks: ['remove-data'],
      })),
      validateBackupPayload: vi.fn(() => ({ ok: true, issues: [] })),
    }));

    vi.doMock('../../src/js/app.js?v=8.37', () => appModule);
    vi.doMock('../../src/js/utils.js?v=8.37', () => ({
      cutoffDateStr: vi.fn((d) => {
        const dt = new Date();
        dt.setDate(dt.getDate() - d);
        return dt.toISOString().slice(0, 10);
      }),
      esc: vi.fn((s) => s || ''),
      todayStr: vi.fn(() => '2026-04-29'),
      invalidateTodayCache: vi.fn(),
      addCleanupListener: vi.fn(),
    }));
    vi.doMock('../../src/js/store.js?v=8.37', () => storeModule);
    vi.doMock('../../src/js/logic.js?v=8.37', () => logicModule);
    vi.doMock('../../src/js/components.js?v=8.37', () => componentsModule);
    vi.doMock('../../src/js/sync/sync-center.js?v=8.37', () => syncCenter);
    vi.doMock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => firestoreSync);
    vi.doMock('../../src/js/sync/manual-sync.js?v=8.37', () => manualSyncModule);
    vi.doMock('../../src/js/cloud-sync.js?v=8.37', () => cloudSync);
    vi.doMock('../../src/js/drive-sync.js?v=8.37', () => driveSync);
    vi.doMock('../../src/js/sync/simple/backup.js?v=8.37', () => simpleBackup);

    configView = await import('../../src/js/views/config-view.js?v=8.37');
  });

  describe('setTheme()', () => {
    it('updates theme state and applies it', () => {
      configView.setTheme('dark');
      expect(storeModule.state.config.tema).toBe('dark');
      expect(storeModule.state.config.darkMode).toBe(true);
      expect(appModule.applyTheme).toHaveBeenCalled();
      expect(storeModule.scheduleSave).toHaveBeenCalled();
      expect(componentsModule.renderCurrentView).toHaveBeenCalled();
    });
  });

  describe('updateConfig()', () => {
    it('sets config key for regular keys', () => {
      configView.updateConfig('revisoesIntervalo', 14);
      expect(storeModule.state.config.revisoesIntervalo).toBe(14);
      expect(storeModule.scheduleSave).toHaveBeenCalled();
      // renderCurrentView removed to prevent input focus loss (fix: Cloudflare credentials)
    });

    it('calls syncCicloToEventos for materiasPorDia', () => {
      configView.updateConfig('materiasPorDia', 5);
      expect(logicModule.syncCicloToEventos).toHaveBeenCalled();
    });

    it('re-renders the current view for materiasPorDia so the forecast recalculates', () => {
      const handler = vi.fn();
      document.addEventListener('app:renderCurrentView', handler);
      configView.updateConfig('materiasPorDia', 4);
      document.removeEventListener('app:renderCurrentView', handler);
      expect(handler).toHaveBeenCalled();
    });

    it('stores cfToken directly in state.config', () => {
      configView.updateConfig('cfToken', 'new-token');
      expect(storeModule.state.config.cfToken).toBe('new-token');
      expect(storeModule.scheduleSave).toHaveBeenCalled();
    });
  });

  describe('toggleConfig()', () => {
    it('toggles boolean config value', () => {
      storeModule.state.config.darkMode = true;
      const el = { classList: { toggle: vi.fn() } };
      configView.toggleConfig('darkMode', el);
      expect(storeModule.state.config.darkMode).toBe(false);
      expect(el.classList.toggle).toHaveBeenCalledWith('on', false);
      expect(storeModule.scheduleSave).toHaveBeenCalled();
    });

    it('turns on when was off', () => {
      storeModule.state.config.darkMode = false;
      const el = { classList: { toggle: vi.fn() } };
      configView.toggleConfig('darkMode', el);
      expect(storeModule.state.config.darkMode).toBe(true);
      expect(el.classList.toggle).toHaveBeenCalledWith('on', true);
    });
  });

  describe('updateFrequencia()', () => {
    it('parses comma-separated numbers', () => {
      configView.updateFrequencia('1, 3, 7, 14');
      expect(storeModule.state.config.frequenciaRevisao).toEqual([1, 3, 7, 14]);
      expect(storeModule.scheduleSave).toHaveBeenCalled();
    });

    it('filters out invalid numbers', () => {
      configView.updateFrequencia('1, abc, 0, -5, 7');
      expect(storeModule.state.config.frequenciaRevisao).toEqual([1, 7]);
    });

    it('does nothing for empty input', () => {
      configView.updateFrequencia('');
      expect(storeModule.scheduleSave).not.toHaveBeenCalled();
    });
  });

  describe('openDriveModal()', () => {
    it('opens the drive modal', () => {
      configView.openDriveModal();
      expect(appModule.openModal).toHaveBeenCalledWith('modal-drive');
    });
  });

  describe('driveDisconnect()', () => {
    it('calls disconnectDrive', () => {
      configView.driveDisconnect();
      expect(driveSync.disconnectDrive).toHaveBeenCalled();
    });
  });

  describe('archiveOldEvents()', () => {
    it('shows info toast when no events to archive', () => {
      storeModule.state.eventos = [];
      configView.archiveOldEvents(90);
      expect(appModule.showToast).toHaveBeenCalledWith('Nenhum evento para arquivar.', 'info');
    });

    it('archives old completed events', () => {
      const oldDate = '2025-01-01';
      storeModule.state.eventos = [
        { id: 'e1', status: 'estudei', data: oldDate },
        { id: 'e2', status: 'pendente', data: oldDate },
        { id: 'e3', status: 'estudei', data: '2026-04-28' },
      ];
      configView.archiveOldEvents(90);
      expect(appModule.showConfirm).toHaveBeenCalled();
    });
  });

  describe('exportData()', () => {
    it('creates downloadable JSON blob', () => {
      const mockCreateObjectURL = vi.fn(() => 'blob:url');
      const mockRevokeObjectURL = vi.fn();
      vi.stubGlobal('URL', { createObjectURL: mockCreateObjectURL, revokeObjectURL: mockRevokeObjectURL });
      const mockClick = vi.fn();
      const anchor = document.createElement('a');
      mockClick.mockImplementation(() => expect(anchor.isConnected).toBe(true));
      vi.spyOn(anchor, 'click').mockImplementation(mockClick);
      vi.spyOn(document, 'createElement').mockReturnValue(anchor);

      configView.exportData();
      expect(storeModule.createExportableState).toHaveBeenCalled();
      expect(mockCreateObjectURL).toHaveBeenCalled();
      expect(mockClick).toHaveBeenCalled();
      expect(anchor.isConnected).toBe(false);
      expect(appModule.showToast).toHaveBeenCalledWith('Download do JSON solicitado.', 'info');
    });

    it('uses a verified envelope only when the simple adapter is installed', async () => {
      const mockCreateObjectURL = vi.fn(() => 'blob:verified');
      vi.stubGlobal('URL', { createObjectURL: mockCreateObjectURL, revokeObjectURL: vi.fn() });
      const click = vi.fn();
      const anchor = document.createElement('a');
      vi.spyOn(anchor, 'click').mockImplementation(click);
      vi.spyOn(document, 'createElement').mockReturnValue(anchor);
      configView.setSimpleBackupAdapter(simpleAdapter);

      await configView.exportData();

      expect(simpleBackup.buildBackupEnvelope).toHaveBeenCalledWith(await simpleAdapter.readSnapshot());
      expect(mockCreateObjectURL).toHaveBeenCalled();
      expect(storeModule.createExportableState).not.toHaveBeenCalled();
      expect(click).toHaveBeenCalled();
    });
  });

  describe('verified backup restore adapter', () => {
    it('validates and previews an envelope before invoking restore callback', async () => {
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      const file = { name: 'verified.json' };
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' }, file);

      expect(simpleBackup.validateBackupEnvelope).toHaveBeenCalledWith(
        { format: 'verified-envelope' }, { expectedScope: { uid: 'synthetic-user', generation: 'synthetic-generation' } },
      );
      expect(simpleBackup.previewRestore).toHaveBeenCalledWith(
        { format: 'verified-envelope' }, { schemaVersion: 12, eventos: [], config: {} },
      );
      expect(simpleAdapter.restore).not.toHaveBeenCalled();
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');
      document.getElementById('modal-prompt-save').click();
      await vi.waitFor(() => expect(simpleBackup.createVerifiedPreRestoreBackup).toHaveBeenCalled());
      await vi.waitFor(() => expect(simpleAdapter.restore).toHaveBeenCalledWith(
        { format: 'verified-envelope' }, { expectedFingerprint: 'synthetic-fingerprint' },
      ));
      expect(adapterRestoreMutated).toBe(true);
      expect(simpleBackup.createVerifiedPreRestoreBackup.mock.invocationCallOrder[0])
        .toBeLessThan(simpleAdapter.restore.mock.invocationCallOrder[0]);
    });

    it('keeps partial verified backups in preview without allowing restore', async () => {
      simpleBackup.validateBackupEnvelope.mockReturnValue({
        ok: true,
        completeness: { complete: false, label: 'partial' },
      });
      simpleBackup.previewRestore.mockReturnValue({
        changes: { totals: {} },
        conflicts: [{ reason: 'partial-backup' }],
        complete: false,
      });
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });

      expect(document.getElementById('modal-prompt-save').disabled).toBe(true);
      expect([...document.querySelectorAll('.restore-preview-warning')]
        .some(node => node.textContent.includes('parcial'))).toBe(true);
      expect(simpleAdapter.restore).not.toHaveBeenCalled();
    });

    it('blocks complete backup conflicts until resolved', async () => {
      simpleBackup.previewRestore.mockReturnValue({
        changes: { totals: {} },
        conflicts: [{ reason: 'existing-record-changed', collection: 'eventos', count: 1 }],
        blockingReasons: ['existing-record-changed'],
        complete: true,
      });
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });

      expect(document.getElementById('modal-prompt-save').disabled).toBe(true);
      expect([...document.querySelectorAll('.restore-preview-warning')]
        .some(node => node.textContent.includes('registros existentes'))).toBe(true);
      expect(simpleBackup.createVerifiedPreRestoreBackup).not.toHaveBeenCalled();
      expect(simpleAdapter.restore).not.toHaveBeenCalled();
    });

    it('aborts restore when pre-restore copy is missing or invalid', async () => {
      simpleBackup.createVerifiedPreRestoreBackup.mockRejectedValueOnce(new Error('no verified copy'));
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });
      document.getElementById('modal-prompt-save').click();
      await vi.waitFor(() => expect(simpleBackup.createVerifiedPreRestoreBackup).toHaveBeenCalled());

      expect(simpleAdapter.restore).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(appModule.showToast).toHaveBeenCalledWith(
        'Não foi possível criar um backup local verificável; a restauração foi cancelada.', 'error'));
    });

    it('aborts restore when state fingerprint changes after persisted pre-restore backup', async () => {
      simpleAdapter.getStateFingerprint
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('changed-fingerprint');
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });
      document.getElementById('modal-prompt-save').click();
      await vi.waitFor(() => expect(simpleAdapter.getStateFingerprint).toHaveBeenCalledTimes(4));

      expect(simpleAdapter.restore).not.toHaveBeenCalled();
      expect(appModule.showToast).toHaveBeenCalledWith(
        'O estado ou os conflitos mudaram após a prévia; revise o backup novamente antes de restaurar.', 'error');
    });

    it('adapter rejects a fingerprint race atomically before mutation', async () => {
      simpleAdapter.getStateFingerprint
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('preview-fingerprint')
        .mockResolvedValueOnce('preview-fingerprint');
      simpleAdapter.restore.mockImplementationOnce(async (_envelope, { expectedFingerprint }) => {
        adapterCurrentFingerprint = 'changed-at-restore-boundary';
        if (expectedFingerprint !== adapterCurrentFingerprint) throw new Error('atomic fingerprint mismatch');
        adapterRestoreMutated = true;
      });
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });
      document.getElementById('modal-prompt-save').click();
      await vi.waitFor(() => expect(simpleAdapter.restore).toHaveBeenCalled());

      expect(simpleAdapter.restore).toHaveBeenCalledWith(
        { format: 'verified-envelope' }, { expectedFingerprint: 'preview-fingerprint' },
      );
      expect(adapterRestoreMutated).toBe(false);
    });

    it('aborts restore when conflicts appear after persisted pre-restore backup', async () => {
      simpleBackup.previewRestore
        .mockReturnValueOnce({ changes: { totals: {} }, conflicts: [], blockingReasons: [], complete: true })
        .mockReturnValueOnce({ changes: { totals: {} }, conflicts: [], blockingReasons: [], complete: true })
        .mockReturnValueOnce({
          changes: { totals: {} },
          conflicts: [{ reason: 'existing-record-changed' }],
          blockingReasons: ['existing-record-changed'],
          complete: true,
        });
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });
      document.getElementById('modal-prompt-save').click();
      await vi.waitFor(() => expect(simpleBackup.previewRestore).toHaveBeenCalledTimes(3));

      expect(simpleAdapter.restore).not.toHaveBeenCalled();
    });

    it('reports a confirmed partial restore without claiming full success', async () => {
      simpleBackup.restoreWithExpectedFingerprint.mockRejectedValueOnce(Object.assign(
        new Error('later batch failed'),
        { partialRestore: { completedBatches: 2, totalBatches: 7, confirmedWrites: 128, totalWrites: 420 } },
      ));
      document.body.innerHTML = `
        <div id="modal-prompt"><span id="modal-prompt-title"></span>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      configView.setSimpleBackupAdapter(simpleAdapter);
      await configView.previewVerifiedBackupRestore({ format: 'verified-envelope' });
      document.getElementById('modal-prompt-save').click();

      await vi.waitFor(() => expect(appModule.showToast).toHaveBeenCalledWith(
        'Restauração interrompida após 128 de 420 registros confirmados. Os dados já gravados foram preservados; revise uma nova prévia para continuar.',
        'error',
      ));
      expect(appModule.showToast).not.toHaveBeenCalledWith(
        'Backup restaurado e confirmado no Firestore.', 'success',
      );
    });
  });

  describe('clearAllData()', () => {
    it('calls clearData and resets state', async () => {
      await configView.clearAllData();
      expect(storeModule.clearData).toHaveBeenCalled();
    });
  });

  describe('toggleCfSync()', () => {
    it('shows error when URL is missing', async () => {
      const el = { value: '' };
      vi.spyOn(document, 'getElementById').mockReturnValue(el);
      storeModule.state.config.cfTokenSaved = false;
      await configView.toggleCfSync(true);
      expect(appModule.showToast).toHaveBeenCalledWith(
        'Preencha a URL do Worker e o Token antes de ativar.',
        'error'
      );
    });

    it('disables sync without validation', async () => {
      await configView.toggleCfSync(false);
      expect(storeModule.state.config.cfSyncEnabled).toBe(false);
      expect(storeModule.scheduleSave).toHaveBeenCalled();
      expect(componentsModule.renderCurrentView).toHaveBeenCalled();
    });
  });

  describe('restoreBackupFromSelectedSource()', () => {
    it('calls importData for local source', () => {
      vi.spyOn(document, 'getElementById').mockReturnValue({ value: 'local' });
      configView.restoreBackupFromSelectedSource();
      expect(appModule.openModal).not.toHaveBeenCalled();
    });

    it('shows error when Firestore not enabled', () => {
      vi.spyOn(document, 'getElementById').mockReturnValue({ value: 'firestore' });
      storeModule.state.config.firestoreSync = { enabled: false };
      configView.restoreBackupFromSelectedSource();
      expect(appModule.showToast).toHaveBeenCalledWith(
        'Ative o Firestore e entre com Google antes de restaurar por ele.',
        'error'
      );
    });

    it('shows error when Cloudflare not configured', () => {
      vi.spyOn(document, 'getElementById').mockReturnValue({ value: 'cloudflare' });
      storeModule.state.config.cfSyncEnabled = false;
      configView.restoreBackupFromSelectedSource();
      expect(appModule.showToast).toHaveBeenCalledWith(
        'Configure a sincronização Cloudflare antes de restaurar por ela.',
        'error'
      );
    });

    it('shows error when Drive not connected', () => {
      vi.spyOn(document, 'getElementById').mockReturnValue({ value: 'drive' });
      storeModule.state.driveFileId = null;
      configView.restoreBackupFromSelectedSource();
      expect(appModule.showToast).toHaveBeenCalledWith(
        'Conecte o Google Drive antes de restaurar por ele.',
        'error'
      );
    });

    it('previews Firestore remote data before pulling it', async () => {
      document.body.innerHTML = `
        <div id="modal-prompt">
          <h2 id="modal-prompt-title"></h2>
          <div id="modal-prompt-body"></div>
          <button id="modal-prompt-save"></button>
        </div>
      `;
      vi.spyOn(document, 'getElementById').mockImplementation((id) => {
        if (id === 'backup-restore-source') return { value: 'firestore' };
        return document.querySelector(`#${id}`);
      });
      storeModule.state.config.firestoreSync = { enabled: true };

      await configView.restoreBackupFromSelectedSource();

      expect(firestoreSync.previewFirestoreRestore).toHaveBeenCalled();
      expect(firestoreSync.pullFromFirestore).not.toHaveBeenCalled();
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');

      document.getElementById('modal-prompt-save').onclick();
      expect(firestoreSync.pullFromFirestore).toHaveBeenCalledWith(true, {
        discardPending: true,
      });
    });

    it('previews Cloudflare remote data before pulling it', async () => {
      document.body.innerHTML = `
        <div id="modal-prompt">
          <h2 id="modal-prompt-title"></h2>
          <div id="modal-prompt-body"></div>
          <button id="modal-prompt-save"></button>
        </div>
      `;
      vi.spyOn(document, 'getElementById').mockImplementation((id) => {
        if (id === 'backup-restore-source') return { value: 'cloudflare' };
        return document.querySelector(`#${id}`);
      });
      storeModule.state.config.cfSyncEnabled = true;
      storeModule.state.config.cfUrl = 'https://worker.example';
      storeModule.state.config.cfToken = 'saved-token';

      await configView.restoreBackupFromSelectedSource();

      expect(cloudSync.previewCloudflareRestore).toHaveBeenCalled();
      expect(cloudSync.pullFromCloudflare).not.toHaveBeenCalled();
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');
    });

    it('opens the simple Cloudflare preview with a download action and no restore write', async () => {
      document.body.innerHTML = `
        <select id="backup-restore-source"><option value="cloudflare">Cloudflare</option></select>
        <div id="modal-prompt"><h2 id="modal-prompt-title"></h2>
          <div id="modal-prompt-body"></div><button id="modal-prompt-save"></button></div>`;
      const envelope = { format: 'verified-envelope', data: { schemaVersion: 12, eventos: [] } };
      manualSyncModule.isSimpleManualCloudflareInstalled.mockReturnValue(true);
      manualSyncModule.readLatestSimpleCloudflareBackup.mockResolvedValue(envelope);

      await configView.restoreBackupFromSelectedSource();

      expect(manualSyncModule.readLatestSimpleCloudflareBackup).toHaveBeenCalledOnce();
      expect(document.getElementById('modal-prompt-title').textContent).toBe('Prévia do backup Cloudflare');
      expect(document.getElementById('modal-prompt-save').textContent).toBe('Baixar JSON verificado');
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');
      expect(cloudSync.previewCloudflareRestore).not.toHaveBeenCalled();
      expect(cloudSync.pullFromCloudflare).not.toHaveBeenCalled();
    });

    it('previews Drive remote data before pulling it', async () => {
      document.body.innerHTML = `
        <div id="modal-prompt">
          <h2 id="modal-prompt-title"></h2>
          <div id="modal-prompt-body"></div>
          <button id="modal-prompt-save"></button>
        </div>
      `;
      vi.spyOn(document, 'getElementById').mockImplementation((id) => {
        if (id === 'backup-restore-source') return { value: 'drive' };
        return document.querySelector(`#${id}`);
      });
      storeModule.state.driveFileId = 'drive-file';

      await configView.restoreBackupFromSelectedSource();

      expect(driveSync.previewDriveRestore).toHaveBeenCalled();
      expect(driveSync.pullFromDrive).not.toHaveBeenCalled();
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');
    });
  });

  describe('renderConfig()', () => {
    it('renders sync labels with Portuguese accents', () => {
      const el = document.createElement('div');

      configView.renderConfig(el);

      expect(el.innerHTML).toContain('Central de Sincronização');
      expect(el.innerHTML).toContain('Sincronizar agora');
      expect(el.innerHTML).not.toContain('Sincronizacao');
    });

    it('renders the manual-sync button in the Sync Center', () => {
      syncCenter.buildSyncCenterModel.mockReturnValue({
        health: { status: 'idle', metrics: {} },
        quiet: { title: '', detail: '', tone: 'idle', primaryAction: null },
        performanceMetrics: [],
        sources: [
          { id: 'firebase', title: 'Firebase', enabled: false, configured: false, conflict: null },
          { id: 'cloudflare', title: 'Cloudflare', enabled: false, configured: false, conflict: null },
          { id: 'drive', title: 'Google Drive', enabled: false, configured: false, conflict: null },
        ],
        manualSyncEnabled: true,
      });
      const el = document.createElement('div');

      configView.renderConfig(el);

      expect(el.innerHTML).toContain('Sincronizar agora');
      expect(el.innerHTML).toContain('data-action="manual-sync-all"');
    });

    it('shows the independent Cloudflare action only when its simple adapter is installed', () => {
      manualSyncModule.isSimpleManualCloudflareInstalled.mockReturnValue(true);
      const el = document.createElement('div');

      configView.renderConfig(el);

      expect(el.innerHTML).toContain('data-action="simple-cloudflare-backup"');
      expect(el.innerHTML).toContain('Sincronizar Cloudflare');
      expect(el.innerHTML).toContain('Backup independente');
    });

    it('shows manual-mode labels in the Data card', () => {
      storeModule.state.config.localBackupAt = '2026-04-30T10:00:00.000Z';
      storeModule.state.config.lastManualSyncAt = '2026-04-30T10:15:00.000Z';
      syncCenter.buildSyncCenterModel.mockReturnValue({
        health: { status: 'idle', metrics: {} },
        quiet: { title: '', detail: '', tone: 'idle', primaryAction: null },
        performanceMetrics: [],
        sources: [],
        manualSyncEnabled: true,
      });
      const el = document.createElement('div');

      configView.renderConfig(el);

      expect(el.innerHTML).toContain('Último salvamento local:');
      expect(el.innerHTML).toContain('Última sincronização manual:');
    });
  });

  describe('renderConfig()', () => {
    it('renders a unified Backup & Restauração card with source history and safe restore actions', () => {
      storeModule.state.config.localBackupAt = '2026-04-30T10:00:00.000Z';
      storeModule.state.config.firestoreSync = { remoteUpdatedAt: '2026-04-30T10:05:00.000Z' };
      storeModule.state.config.cfLastSyncAt = '2026-04-30T10:10:00.000Z';
      storeModule.state.lastSync = '2026-04-30T10:15:00.000Z';
      const el = document.createElement('div');

      configView.renderConfig(el);

      expect(el.innerHTML).toContain('Backup &amp; Restauração');
      expect(el.innerHTML).toContain('data-testid="backup-center"');
      expect(el.innerHTML).toContain('data-testid="sync-center"');
      expect(el.innerHTML).toContain('Sincronizar agora');
      expect(el.innerHTML).toContain('data-action="manual-sync-all"');
      expect(el.innerHTML).toContain('data-action="open-restore-preview"');
      expect(el.innerHTML).toContain('Exportar antes de restaurar');
    });

    it('renders the Avançado collapsed section with destructive actions', () => {
      const el = document.createElement('div');
      configView.renderConfig(el);
      expect(el.innerHTML).toContain('data-testid="advanced-settings"');
      expect(el.innerHTML).toContain('data-action="archive-old-events"');
      expect(el.innerHTML).toContain('data-action="force-sw-cache-clear"');
      expect(el.innerHTML).toContain('data-action="clear-all-data"');
    });

    it('does not render the Sobre card', () => {
      const el = document.createElement('div');
      configView.renderConfig(el);
      expect(el.innerHTML).not.toContain('Estudo Organizado é um app');
      expect(el.innerHTML).not.toContain('fa-circle-info');
    });

    it('renders the daily study goal field (metaDiariaMin) used by the MED sticky header', () => {
      storeModule.state.config.metaDiariaMin = 120;
      const el = document.createElement('div');
      configView.renderConfig(el);
      expect(el.innerHTML).toContain('data-config-key="metaDiariaMin"');
      expect(el.innerHTML).toContain('Meta diária de estudo');
      expect(el.innerHTML).toMatch(/data-config-key="metaDiariaMin"[^>]*value="120"|value="120"[^>]*data-config-key="metaDiariaMin"/);
    });

    it('merges Calendário and Planejamento Diário into a single card', () => {
      const el = document.createElement('div');
      configView.renderConfig(el);
      expect(el.innerHTML).toContain('Calendário &amp; Estudos');
      expect(el.innerHTML).toContain('Matérias por dia no Ciclo');
      // Standalone "Planejamento Diário" header should be gone
      expect(el.innerHTML).not.toContain('>📚 Planejamento Diário<');
    });
  });

  describe('openRestorePreviewModal()', () => {
    it('opens a restore preview modal with impact totals and export-before-restore action', () => {
      document.body.innerHTML = `
        <div id="modal-prompt">
          <h2 id="modal-prompt-title"></h2>
          <div id="modal-prompt-body"></div>
          <button id="modal-prompt-save"></button>
        </div>
      `;
      const onConfirm = vi.fn();

      configView.openRestorePreviewModal({ eventos: [{ id: 'novo' }], config: {} }, {
        sourceLabel: 'JSON local',
        onConfirm,
      });

      expect(document.getElementById('modal-prompt-title').textContent).toBe('Prévia de restauração');
      expect(document.getElementById('modal-prompt-body').innerHTML).toContain('2 adicionados');
      expect(document.getElementById('modal-prompt-body').innerHTML).toContain('Exportar antes de restaurar');
      expect(appModule.openModal).toHaveBeenCalledWith('modal-prompt');
    });
  });
});
