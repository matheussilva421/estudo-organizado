import { beforeEach, describe, expect, it } from 'vitest';
import { getSimpleStatusSnapshot, setSimpleStatusSnapshot } from '../../src/js/sync/simple/status-snapshot.js';

describe('simple status snapshot', () => {
  beforeEach(() => setSimpleStatusSnapshot({ state: 'attention', label: 'Atenção necessária', detail: 'reset' }));

  it('maps simple states to the status contract used by the sync center', () => {
    setSimpleStatusSnapshot({ state: 'synced', label: 'Tudo sincronizado', detail: 'Dados atualizados na nuvem' });
    expect(getSimpleStatusSnapshot()).toMatchObject({
      state: 'sincronizado',
      label: 'Tudo sincronizado',
      message: 'Dados atualizados na nuvem',
      pendingCount: 0,
      conflictCount: 0,
    });
  });

  it('keeps attention status assertive without inheriting legacy queue counts', () => {
    setSimpleStatusSnapshot({ state: 'attention', label: 'Atenção necessária', detail: 'Revise o item' });
    expect(getSimpleStatusSnapshot()).toMatchObject({
      state: 'atencao-necessaria', ariaLive: 'assertive', pendingCount: 0, conflictCount: 0,
    });
  });

  it('surfaces unresolved recovery drafts without copying academic values', () => {
    setSimpleStatusSnapshot({
      state: 'attention', label: 'Atenção necessária', detail: 'Há alterações em conflito.',
      conflicts: { count: 1 },
      recoveryDrafts: [{
        intentId: 'simple_1', action: 'toggle-aula-estudada', createdAt: '2026-12-15T12:00:00.000Z',
        conflicts: [{ kind: 'disciplinas', docId: 'disc_1', path: 'aulas', reason: 'same-field-edit', local: 'PRIVATE' }],
        command: { private: 'PRIVATE' },
      }],
    });
    const snapshot = getSimpleStatusSnapshot();
    expect(snapshot).toMatchObject({
      state: 'atencao-necessaria', conflictCount: 1,
      recoveryDrafts: [{
        intentId: 'simple_1', action: 'toggle-aula-estudada',
        conflicts: [{ kind: 'disciplinas', docId: 'disc_1', path: 'aulas', reason: 'same-field-edit' }],
      }],
    });
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE');
  });
});
