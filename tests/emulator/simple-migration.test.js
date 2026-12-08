import { describe, expect, it, vi } from 'vitest';
import { createBaseState } from '../helpers/state-builders.js';
import { convertLegacy } from '../../src/js/sync/simple/migration.js';

describe('simple migration isolation', () => {
  it('does not perform network I/O during deterministic conversion', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('network forbidden');
    });
    const state = createBaseState({ schemaVersion: 12 });
    try {
      const result = convertLegacy({ scope: { uid: 'demo-user', generation: 'demo-generation' },
        localSnapshots: [{ state, complete: true }] });
      expect(result.manifest.complete).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

