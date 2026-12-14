import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('ui/actions/config.js', () => {
  let registerAction;
  let configView;
  let storeModule;
  let appModule;
  let componentsModule;
  let cloudSync;
  let firestoreSync;
  let syncCoordinator;
  let driveSync;
  let notificationsModule;

  beforeEach(async () => {
    vi.resetModules();
    registerAction = vi.fn();
    configView = {
      updateConfig: vi.fn(),
      toggleConfig: vi.fn(),
      updateFrequencia: vi.fn(),
      toggleCfSync: vi.fn(),
      archiveOldEvents: vi.fn(),
      clearAllData: vi.fn(),
      setTheme: vi.fn(),
      exportData: vi.fn(),
      importData: vi.fn(),
      restoreBackupFromSelectedSource: vi.fn(),
      openDriveModal: vi.fn(),
      driveDisconnect: vi.fn(),
    };
    storeModule = { scheduleSave: vi.fn(), state: { config: {} } };
    appModule = { showToast: vi.fn(), openModal: vi.fn(), showConfirm: vi.fn() };
    componentsModule = { renderCurrentView: vi.fn() };
    cloudSync = {
      forceCloudflareSync: vi.fn(),
      pullFromCloudflare: vi.fn(),
      pushToCloudflare: vi.fn(),
      mergeFromCloudflare: vi.fn(),
    };
    firestoreSync = {
      firestoreSignIn: vi.fn(),
      firestoreSignOut: vi.fn(),
      enableFirestoreSync: vi.fn(),
      disableFirestoreSync: vi.fn(),
      syncFirestoreNow: vi.fn(),
      pullFromFirestore: vi.fn(),
      mergeFromFirestore: vi.fn(),
      forcePushFirestore: vi.fn(),
      getFirestoreSyncStatus: vi.fn(() => ({ configured: true, signedIn: true, enabled: true })),
    };
    syncCoordinator = { flushPrimarySyncNow: vi.fn(() => Promise.resolve(true)) };
    notificationsModule = { adoptNotificationPermission: vi.fn() };
    driveSync = {
      syncWithDrive: vi.fn(() => Promise.resolve()),
      pullFromDrive: vi.fn(),
      mergeFromDrive: vi.fn(),
      driveAction: vi.fn(),
    };

    vi.doMock('../../src/js/ui/actions/dispatcher.js', () => ({ registerAction }));
    vi.doMock('../../src/js/views/config-view.js?v=8.37', () => configView);
    vi.doMock('../../src/js/store.js?v=8.37', () => storeModule);
    vi.doMock('../../src/js/app.js?v=8.37', () => appModule);
    vi.doMock('../../src/js/components.js?v=8.37', () => componentsModule);
    vi.doMock('../../src/js/cloud-sync.js?v=8.37', () => cloudSync);
    vi.doMock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => firestoreSync);
    vi.doMock('../../src/js/sync/sync-coordinator.js?v=8.37', () => syncCoordinator);
    vi.doMock('../../src/js/drive-sync.js?v=8.37', () => driveSync);
    vi.doMock('../../src/js/notifications.js?v=8.37', () => notificationsModule);

    await import('../../src/js/ui/actions/config.js');
  });

  it('request-notification-permission sincroniza o engine após conceder', async () => {
    const requestPermission = vi.fn(() => Promise.resolve('granted'));
    window.Notification = { permission: 'default', requestPermission };
    const handler = registerAction.mock.calls.find(
      (c) => c[0] === 'request-notification-permission'
    )[1];

    handler();
    await vi.waitFor(() => expect(componentsModule.renderCurrentView).toHaveBeenCalled());

    expect(requestPermission).toHaveBeenCalled();
    expect(notificationsModule.adoptNotificationPermission).toHaveBeenCalled();
    delete window.Notification;
  });

  it('registers config actions', () => {
    const calls = registerAction.mock.calls.map((c) => c[0]);
    expect(calls).toContain('update-config');
    expect(calls).toContain('toggle-config');
    expect(calls).toContain('update-frequencia');
    expect(calls).toContain('toggle-password-visibility');
    expect(calls).toContain('toggle-cf-sync');
    expect(calls).toContain('archive-old-events');
    expect(calls).toContain('clear-all-data');
    expect(calls).toContain('set-theme');
    expect(calls).toContain('export-data');
    expect(calls).toContain('restore-backup');
    expect(calls).toContain('open-drive-modal');
    expect(calls).toContain('drive-disconnect');
    expect(calls).toContain('disconnect-drive');
    expect(calls).toContain('request-notification-permission');
    expect(calls).toContain('test-notification');
    expect(calls).toContain('force-cloudflare-sync');
    expect(calls).toContain('cloud-conflict-export-local');
    expect(calls).toContain('cloud-conflict-pull-remote');
    expect(calls).toContain('cloud-conflict-force-push');
    expect(calls).toContain('firestore-sign-in');
    expect(calls).toContain('firestore-sign-out');
    expect(calls).toContain('firestore-enable-primary');
    expect(calls).toContain('firestore-enable-shadow');
    expect(calls).toContain('firestore-disable-sync');
    expect(calls).toContain('firestore-sync-now');
    expect(calls).toContain('firestore-pull-remote');
    expect(calls).toContain('firestore-merge-remote');
    expect(calls).toContain('firestore-force-push');
    expect(calls).toContain('firestore-export-local');
    expect(calls).toContain('cloud-merge-remote');
    expect(calls).toContain('drive-sync-now');
    expect(calls).toContain('pull-from-drive');
    expect(calls).toContain('merge-from-drive');
    expect(calls).toContain('drive-action');
    expect(calls).toContain('sync-center-smart-sync');
    expect(calls).toContain('toggle-global-sync');
    expect(calls).toContain('manual-sync-all');
    expect(calls).toContain('sync-center-export-local');
    expect(calls).toContain('sync-center-import-local');
    expect(calls).toContain('force-sw-cache-clear');
  });

  it('update-config handler parses number values', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({ dataset: { configKey: 'revisoesIntervalo', valueType: 'number' }, value: '7' });
    expect(configView.updateConfig).toHaveBeenCalledWith('revisoesIntervalo', 7);
  });

  it('update-config ignora campo numérico limpo/inválido (NaN não vai para o estado)', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({ dataset: { configKey: 'silentModeStart', valueType: 'number' }, value: '' });
    handler({ dataset: { configKey: 'silentModeStart', valueType: 'number' }, value: 'abc' });
    expect(configView.updateConfig).not.toHaveBeenCalled();
  });

  it('update-config aceita 0 como valor numérico válido', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({ dataset: { configKey: 'silentModeStart', valueType: 'number' }, value: '0' });
    expect(configView.updateConfig).toHaveBeenCalledWith('silentModeStart', 0);
  });

  it('update-config handler trims URL values', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({
      dataset: { configKey: 'apiUrl', valueTransform: 'trim-url' },
      value: 'https://api.test/',
    });
    expect(configView.updateConfig).toHaveBeenCalledWith('apiUrl', 'https://api.test');
  });

  it('update-config handler trims plain text values', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({ dataset: { configKey: 'nome', valueTransform: 'trim' }, value: '  test  ' });
    expect(configView.updateConfig).toHaveBeenCalledWith('nome', 'test');
  });

  it('update-config handler skips when no key', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-config')[1];
    handler({ dataset: {}, value: 'test' });
    expect(configView.updateConfig).not.toHaveBeenCalled();
  });

  it('toggle-config handler updates aria-pressed', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'toggle-config')[1];
    const el = {
      dataset: { configKey: 'darkMode' },
      classList: { contains: () => true },
      setAttribute: vi.fn(),
    };
    handler(el);
    expect(configView.toggleConfig).toHaveBeenCalledWith('darkMode', el);
    expect(el.setAttribute).toHaveBeenCalledWith('aria-pressed', 'true');
  });

  it('update-frequencia handler passes value', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'update-frequencia')[1];
    handler({ value: '15' });
    expect(configView.updateFrequencia).toHaveBeenCalledWith('15');
  });

  it('toggle-password-visibility toggles input type', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'toggle-password-visibility')[1];
    const input = { type: 'password' };
    vi.spyOn(document, 'getElementById').mockReturnValue(input);
    handler({ dataset: { targetId: 'pwd-input' } });
    expect(input.type).toBe('text');
  });

  it('toggle-cf-sync handler passes checked state', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'toggle-cf-sync')[1];
    handler({ checked: true });
    expect(configView.toggleCfSync).toHaveBeenCalledWith(true);
  });

  it('archive-old-events handler parses days', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'archive-old-events')[1];
    handler({ dataset: { days: '30' } });
    expect(configView.archiveOldEvents).toHaveBeenCalledWith(30);
  });

  it('archive-old-events handler uses default 90 days', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'archive-old-events')[1];
    handler({ dataset: {} });
    expect(configView.archiveOldEvents).toHaveBeenCalledWith(90);
  });

  it('set-theme handler passes value', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'set-theme')[1];
    handler({ value: 'dark' });
    expect(configView.setTheme).toHaveBeenCalledWith('dark');
  });

  it('cloud-conflict-pull-remote shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'cloud-conflict-pull-remote')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('cloud-conflict-force-push shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'cloud-conflict-force-push')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('firestore-enable-primary calls enableFirestoreSync with primary', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'firestore-enable-primary')[1];
    handler({});
    expect(firestoreSync.enableFirestoreSync).toHaveBeenCalledWith('primary');
  });

  it('firestore-enable-shadow calls enableFirestoreSync with shadow', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'firestore-enable-shadow')[1];
    handler({});
    expect(firestoreSync.enableFirestoreSync).toHaveBeenCalledWith('shadow');
  });

  it('blocks manual legacy writers before opening confirmations under V1', async () => {
    window.__ESTUDO_V1_SYNC_TEST__ = { enabled: true };
    try {
      for (const action of ['manual-sync-all', 'firestore-force-sync', 'firestore-pull-remote',
        'firestore-force-push', 'firestore-merge-remote', 'firestore-enable-primary']) {
        await registerAction.mock.calls.find(([name]) => name === action)[1]();
      }
      expect(appModule.showConfirm).not.toHaveBeenCalled();
      expect(firestoreSync.syncFirestoreNow).not.toHaveBeenCalled();
      expect(firestoreSync.enableFirestoreSync).not.toHaveBeenCalled();
    } finally {
      delete window.__ESTUDO_V1_SYNC_TEST__;
    }
  });

  it('routes the header sync button to the simple Firestore adapter under V1', async () => {
    window.__ESTUDO_V1_SYNC_TEST__ = { enabled: true };
    const manual = await import('../../src/js/sync/manual-sync.js?v=8.37');
    const result = { state: 'confirmed', detail: 'Dados atualizados na nuvem' };
    const sync = vi.spyOn(manual, 'syncFirestoreManually').mockResolvedValue(result);
    try {
      const handler = registerAction.mock.calls.find(([name]) => name === 'sync-now')[1];
      expect(await handler()).toEqual(result);
      expect(sync).toHaveBeenCalledOnce();
      expect(firestoreSync.syncFirestoreNow).not.toHaveBeenCalled();
    } finally {
      sync.mockRestore();
      delete window.__ESTUDO_V1_SYNC_TEST__;
    }
  });

  it('explains why Cloudflare cannot be activated with empty fields', async () => {
    document.body.innerHTML = '<input id="config-cf-url"><input id="config-cf-token">';
    const handler = registerAction.mock.calls.find(([name]) => name === 'reload-app')[1];
    expect(await handler()).toBe(false);
    expect(appModule.showToast).toHaveBeenCalledWith(expect.stringMatching(/URL.*token/i), 'error');
    document.body.innerHTML = '';
  });

  it('saves Cloudflare for the active account and reports a failed local write', async () => {
    document.body.innerHTML = '<input id="config-cf-url" value="https://worker.example/"><input id="config-cf-token" value="demo-token">';
    window.EstudoApp = { simpleRuntime: { session: { scope: { uid: 'test-user' } } } };
    const credentials = await import('../../src/js/credentials.js?v=8.37');
    const save = vi.spyOn(credentials, 'setCredential').mockRejectedValue(new Error('local failure'));
    try {
      const handler = registerAction.mock.calls.find(([name]) => name === 'reload-app')[1];
      expect(await handler()).toBe(false);
      expect(save).toHaveBeenCalledWith('simple-cloudflare:test-user', {
        baseUrl: 'https://worker.example/', token: 'demo-token',
      });
      expect(appModule.showToast).toHaveBeenCalledWith(expect.stringMatching(/salvar.*Cloudflare/i), 'error');
    } finally {
      save.mockRestore();
      delete window.EstudoApp;
      document.body.innerHTML = '';
    }
  });

  it('firestore-pull-remote shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'firestore-pull-remote')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('firestore-merge-remote shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'firestore-merge-remote')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('firestore-force-push shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'firestore-force-push')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('sync-center-smart-sync shows success when configured', async () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'sync-center-smart-sync')[1];
    await handler({});
    expect(appModule.showToast).toHaveBeenCalledWith('Firestore primário sincronizado.', 'success');
  });

  it('toggle-global-sync pauses remote sync and persists the preference', () => {
    const dispatchSpy = vi.spyOn(document, 'dispatchEvent');
    const handler = registerAction.mock.calls.find((c) => c[0] === 'toggle-global-sync')[1];

    handler({});

    expect(storeModule.state.config.globalSyncPaused).toBe(true);
    expect(storeModule.scheduleSave).toHaveBeenCalled();
    expect(appModule.showToast).toHaveBeenCalledWith(
      'Sync global pausado. O salvamento local continua ativo.',
      'info'
    );
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'app:globalSyncPauseChanged',
        detail: expect.objectContaining({ paused: true }),
      })
    );
  });

  it('sync-center-smart-sync warns on conflict', async () => {
    firestoreSync.getFirestoreSyncStatus.mockReturnValue({ conflict: true });
    const handler = registerAction.mock.calls.find((c) => c[0] === 'sync-center-smart-sync')[1];
    await handler({});
    expect(appModule.showToast).toHaveBeenCalledWith(
      'Firebase tem conflito. Use Mesclar, Baixar ou Enviar local.',
      'info'
    );
  });

  it('sync-center-smart-sync prompts to activate Firestore', async () => {
    firestoreSync.getFirestoreSyncStatus.mockReturnValue({ configured: false });
    const handler = registerAction.mock.calls.find((c) => c[0] === 'sync-center-smart-sync')[1];
    await handler({});
    expect(appModule.showToast).toHaveBeenCalledWith(
      'Ative o Firestore primário para sincronizar entre dispositivos. Cloudflare e Drive ficam como backups manuais.',
      'info'
    );
  });

  it('sync-center-import-local calls importData', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'sync-center-import-local')[1];
    handler({});
    expect(configView.importData).toHaveBeenCalled();
  });

  it('drive-sync-now shows success toast', async () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'drive-sync-now')[1];
    await handler({});
    expect(appModule.showToast).toHaveBeenCalledWith('Sincronizado!', 'success');
  });

  it('drive-sync-now shows error toast on failure', async () => {
    let rejectFn;
    driveSync.syncWithDrive.mockImplementation(() => {
      return new Promise((_, reject) => {
        rejectFn = reject;
      });
    });
    const handler = registerAction.mock.calls.find((c) => c[0] === 'drive-sync-now')[1];
    handler({});
    rejectFn(new Error('fail'));
    await vi.waitFor(() => {
      expect(appModule.showToast).toHaveBeenCalledWith('Erro ao sincronizar', 'error');
    });
  });

  it('merge-from-drive shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'merge-from-drive')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });

  it('cloud-merge-remote shows confirmation', () => {
    const handler = registerAction.mock.calls.find((c) => c[0] === 'cloud-merge-remote')[1];
    handler({});
    expect(appModule.showConfirm).toHaveBeenCalled();
  });
});
