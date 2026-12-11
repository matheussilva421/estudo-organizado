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
});
