import { beforeEach, describe, expect, it } from 'vitest';
import { deriveSimpleStatus } from '../../src/js/sync/simple/status.js';

describe('simple sync status', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('server_confirmed_no_pending_is_synced', () => {
    expect(deriveSimpleStatus({
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      conflicts: [],
      serverConfirmed: true,
    })).toEqual({
      state: 'synced',
      label: 'Tudo sincronizado',
      detail: 'Dados atualizados na nuvem',
    });
  });

  it('has_pending_false_cache_only_not_synced', () => {
    const result = deriveSimpleStatus({
      completeness: { complete: false, source: 'cache' },
      localDurable: true,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      conflicts: [],
      serverConfirmed: false,
    });

    expect(result).toEqual({
      state: 'local',
      label: 'Salvo neste dispositivo',
      detail: 'Aguardando conexão ou disponibilidade',
    });
    expect(result.state).not.toBe('synced');
  });

  it('unknown_or_storage_failure_not_saved', () => {
    expect(deriveSimpleStatus({
      completeness: null,
      localDurable: false,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      conflicts: [],
      serverConfirmed: false,
    })).toEqual({
      state: 'attention',
      label: 'Atenção necessária',
      detail: 'Aguardando confirmação do estado da sincronização.',
    });

    expect(deriveSimpleStatus({
      completeness: null,
      localDurable: false,
      pendingWrites: false,
      activeWork: false,
      blockingError: { type: 'storage', message: 'IndexedDB indisponível' },
      conflicts: [],
      serverConfirmed: false,
    })).toMatchObject({
      state: 'attention',
      label: 'Atenção necessária',
      detail: 'Não foi possível salvar neste dispositivo. Libere espaço e tente novamente.',
    });

    expect(deriveSimpleStatus({
      localDurable: false,
      blockingError: { name: 'QuotaExceededError' },
    }).detail).toBe('Não foi possível salvar neste dispositivo. Libere espaço e tente novamente.');

    expect(deriveSimpleStatus({
      localDurable: false,
      blockingError: { message: 'Falha de rede' },
    }).detail).toBe('Não foi possível concluir a operação. Revise e tente novamente.');
  });

  it('durable_offline_is_local', () => {
    expect(deriveSimpleStatus({
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: true,
      activeWork: false,
      blockingError: null,
      conflicts: [],
      serverConfirmed: false,
    })).toEqual({
      state: 'local',
      label: 'Salvo neste dispositivo',
      detail: 'Aguardando conexão ou disponibilidade',
    });
  });

  it('real_active_work_is_syncing', () => {
    expect(deriveSimpleStatus({
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: true,
      activeWork: true,
      blockingError: null,
      conflicts: [],
      serverConfirmed: false,
    })).toEqual({
      state: 'syncing',
      label: 'Sincronizando',
      detail: 'Continue utilizando normalmente',
    });
  });

  it('rejected_write_is_attention', () => {
    const result = deriveSimpleStatus({
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: true,
      activeWork: true,
      blockingError: { type: 'rejected-write', message: 'permission-denied' },
      conflicts: [],
      serverConfirmed: false,
    });
    expect(result).toEqual({
      state: 'attention',
      label: 'Atenção necessária',
      detail: 'Uma alteração foi rejeitada. Revise o item e tente novamente.',
    });
    expect(deriveSimpleStatus({
      blockingError: { code: 'permission-denied' },
    }).detail).toBe('Uma alteração foi rejeitada. Revise o item e tente novamente.');
    expect(deriveSimpleStatus({
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      conflicts: [{ status: 'open' }],
      serverConfirmed: true,
    }).state).toBe('attention');
  });

  it('empty_conflict_metadata_is_not_an_open_conflict', () => {
    const base = {
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      serverConfirmed: true,
    };

    for (const conflicts of [{}, { count: 0 }, { unresolved: false }]) {
      expect(deriveSimpleStatus({ ...base, conflicts }).state).toBe('synced');
    }

    for (const conflicts of [{ count: 1 }, { unresolved: true }, { status: 'open' }]) {
      expect(deriveSimpleStatus({ ...base, conflicts }).state).toBe('attention');
    }
  });

  it('legacy_conflict_records_without_status_require_attention', () => {
    const base = {
      completeness: { complete: true },
      localDurable: true,
      pendingWrites: false,
      activeWork: false,
      blockingError: null,
      serverConfirmed: true,
    };
    const legacyRecords = [
      { conflictId: 'conflict-1', base: { title: 'base' }, local: { title: 'local' }, remote: { title: 'remote' } },
      { entityKey: 'eventos:event-1' },
      { kind: 'eventos', opId: 'op-1' },
    ];

    expect(deriveSimpleStatus({ ...base, conflicts: { count: 0 } }).state).toBe('synced');
    for (const conflict of legacyRecords) {
      expect(deriveSimpleStatus({ ...base, conflicts: [conflict] }).state).toBe('attention');
    }
    expect(deriveSimpleStatus({
      ...base,
      conflicts: [{ ...legacyRecords[0], status: 'resolved' }],
    }).state).toBe('synced');
  });

  it('status_only_keeps_content_and_focus', async () => {
    document.body.innerHTML = `
      <header>
        <button id="sync-pill" type="button" aria-expanded="false">
          <span id="sync-pill-label">Aguardando sync</span>
        </button>
      </header>
      <main id="main-content"><label>Nota<input id="active-edit" value="rascunho"></label></main>
    `;
    const main = document.getElementById('main-content');
    const mainMarkup = main.innerHTML;
    const input = document.getElementById('active-edit');
    input.focus();

    const { renderSyncIndicator } = await import('../../src/js/sync/sync-status-ui.js?simple-status-test');
    renderSyncIndicator({
      state: 'syncing',
      label: 'Sincronizando',
      detail: 'Continue utilizando normalmente',
    });

    expect(document.getElementById('sync-pill-label').textContent).toBe('Sincronizando');
    expect(document.getElementById('sync-pill-label').getAttribute('aria-live')).toBe('polite');
    expect(document.getElementById('sync-pill').getAttribute('aria-label'))
      .toBe('Sincronizando. Continue utilizando normalmente');
    expect(main.innerHTML).toBe(mainMarkup);
    expect(document.activeElement).toBe(input);
  });
});
