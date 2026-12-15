import { describe, expect, it, vi } from 'vitest';

describe('live simple status panel', () => {
  it('updates recovery drafts in the open settings card without replacing form fields', async () => {
    vi.resetModules();
    vi.doMock('../../src/js/store.js?v=8.37', () => ({
      state: { config: {} },
    }));
    vi.doMock('../../src/js/utils.js?v=8.37', () => ({
      esc: value => String(value ?? ''),
    }));
    vi.doMock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => ({
      getFirestoreSyncStatus: () => ({}),
    }));
    vi.doMock('../../src/js/sync/sync-center.js?v=8.37', () => ({
      buildSyncCenterModel: () => ({ health: { status: 'idle' }, sources: [] }),
    }));
    vi.doMock('../../src/js/sync/manual-sync.js?v=8.37', () => ({
      isSimpleManualFirestoreInstalled: () => false,
      isSimpleManualCloudflareInstalled: () => false,
    }));
    vi.doMock('../../src/js/sync/v1-next/bootstrap.js?v=8.37', () => ({
      isLegacySyncBlocked: () => false,
    }));
    vi.doMock('../../src/js/views/config/backup-settings.js?v=8.37', () => ({
      formatBackupDateTime: () => '—',
    }));
    vi.doMock('../../src/js/views/reta-final-conflicts.js?v=8.37', () => ({
      renderRetaFinalConflictReview: () => '',
    }));

    document.body.innerHTML = `
      <header>
        <button id="sync-pill" type="button" aria-expanded="false">
          <span class="sync-pill-icon"><i class="fa fa-circle"></i></span>
          <span id="sync-pill-label">Aguardando sync</span>
        </button>
        <div id="sync-popover" hidden>
          <span id="sync-popover-local"></span>
          <span id="sync-popover-remote"></span>
          <span id="sync-popover-last"></span>
        </div>
      </header>
      <main id="main-content">
        <div data-testid="sync-center">
          <div data-testid="simple-sync-status-slot"></div>
          <div data-testid="simple-recovery-drafts-slot"></div>
          <label>Anotação ativa<input id="active-edit" value="texto preservado"></label>
        </div>
      </main>
    `;
    const input = document.getElementById('active-edit');
    input.focus();
    const { setSimpleStatusSnapshot } = await import(
      '../../src/js/sync/simple/status-snapshot.js?v=8.37'
    );
    const { initSyncStatusUI, destroySyncStatusUI } = await import(
      '../../src/js/sync/sync-status-ui.js?simple-panel-live-test'
    );
    initSyncStatusUI();
    try {
      setSimpleStatusSnapshot({
        state: 'attention',
        label: 'Atenção necessária',
        detail: 'Existe uma alteração local preservada.',
        recoveryDrafts: [{
          intentId: 'intent-live',
          action: 'save-disc-manager',
          conflicts: [{ kind: 'disciplinas', docId: 'disc-1', path: 'nome', reason: 'same-field-edit' }],
        }],
      });
      document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
        detail: { status: 'error', reason: 'simple-runtime-status' },
      }));
      await new Promise(resolve => setTimeout(resolve, 60));

      const statusSlot = document.querySelector('[data-testid="simple-sync-status-slot"]');
      const draftsSlot = document.querySelector('[data-testid="simple-recovery-drafts-slot"]');
      expect(statusSlot.textContent).toContain('Atenção necessária');
      expect(draftsSlot.querySelector('[data-testid="simple-recovery-conflicts"]')).not.toBeNull();
      expect(draftsSlot.textContent).toContain('Edição de disciplina');
      expect(draftsSlot.querySelector('[data-action="simple-discard-recovery"]')
        ?.getAttribute('data-intent-id')).toBe('intent-live');
      expect(input.value).toBe('texto preservado');
      expect(document.activeElement).toBe(input);

      setSimpleStatusSnapshot({
        state: 'synced', label: 'Tudo sincronizado', detail: 'Dados confirmados no Firestore.',
      });
      document.dispatchEvent(new CustomEvent('app:primarySyncStatus', {
        detail: { status: 'synced', reason: 'simple-runtime-status' },
      }));
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(statusSlot.textContent).toContain('Tudo sincronizado');
      expect(draftsSlot.querySelector('[data-testid="simple-recovery-conflicts"]')).toBeNull();
      expect(input.value).toBe('texto preservado');
      expect(document.activeElement).toBe(input);
    } finally {
      destroySyncStatusUI();
      vi.doUnmock('../../src/js/store.js?v=8.37');
      vi.doUnmock('../../src/js/utils.js?v=8.37');
      vi.doUnmock('../../src/js/sync/firestore-sync-engine.js?v=8.37');
      vi.doUnmock('../../src/js/sync/sync-center.js?v=8.37');
      vi.doUnmock('../../src/js/sync/manual-sync.js?v=8.37');
      vi.doUnmock('../../src/js/sync/v1-next/bootstrap.js?v=8.37');
      vi.doUnmock('../../src/js/views/config/backup-settings.js?v=8.37');
      vi.doUnmock('../../src/js/views/reta-final-conflicts.js?v=8.37');
    }
  });

  it('preserves the legacy V1 status while the simple snapshot is absent', async () => {
    vi.resetModules();
    vi.doMock('../../src/js/store.js?v=8.37', () => ({ state: { config: {} } }));
    vi.doMock('../../src/js/utils.js?v=8.37', () => ({ esc: value => String(value ?? '') }));
    vi.doMock('../../src/js/sync/firestore-sync-engine.js?v=8.37', () => ({
      getFirestoreSyncStatus: () => ({}),
    }));
    vi.doMock('../../src/js/sync/sync-center.js?v=8.37', () => ({
      buildSyncCenterModel: () => ({ health: { status: 'idle' }, sources: [] }),
    }));
    vi.doMock('../../src/js/sync/manual-sync.js?v=8.37', () => ({
      isSimpleManualFirestoreInstalled: () => false,
      isSimpleManualCloudflareInstalled: () => false,
    }));
    vi.doMock('../../src/js/sync/v1-next/bootstrap.js?v=8.37', () => ({ isLegacySyncBlocked: () => false }));
    vi.doMock('../../src/js/views/config/backup-settings.js?v=8.37', () => ({ formatBackupDateTime: () => '—' }));
    vi.doMock('../../src/js/views/reta-final-conflicts.js?v=8.37', () => ({
      renderRetaFinalConflictReview: () => '',
    }));
    document.body.innerHTML = `
      <div data-testid="sync-center">
        <div data-testid="simple-sync-status-slot"></div>
        <div data-testid="simple-recovery-drafts-slot"></div>
      </div>`;
    const { refreshSimpleStatusPanel } = await import(
      '../../src/js/views/config/sync-center.js?legacy-status-test'
    );
    const root = document.querySelector('[data-testid="sync-center"]');
    refreshSimpleStatusPanel(root, {
      state: 'atencao-necessaria', label: 'Entre com Google',
      message: 'Conecte sua conta para sincronizar.', ariaLive: 'assertive',
    });
    const status = root.querySelector('[data-testid="v1-sync-status"]');
    expect(status?.getAttribute('data-state')).toBe('atencao-necessaria');
    expect(status?.textContent).toContain('Entre com Google');
    expect(root.querySelector('[data-testid="simple-recovery-conflicts"]')).toBeNull();
  });
});
