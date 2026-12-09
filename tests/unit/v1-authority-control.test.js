import { describe, expect, it, vi } from 'vitest';
import {
  createFirestoreCutoverReader,
  inspectCutoverAuthority,
  resolveCutoverAuthority,
} from '../../src/js/sync/v1-next/bootstrap.js';

const scope = { uid: 'uid-a', generationId: 'gen-a' };
const control = state => ({ schemaVersion: 1, generationId: 'gen-a', state });

describe('V1 cutover authority bootstrap', () => {
  it('keeps legacy only after the server confirms the control is absent', async () => {
    await expect(resolveCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => null),
    })).resolves.toBe('legacy');
  });

  it('blocks when the authority cannot be read', async () => {
    await expect(resolveCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => { throw new Error('offline'); }),
    })).resolves.toBe('blocked');
    await expect(resolveCutoverAuthority(scope)).resolves.toBe('blocked');
  });

  it('keeps an unavailable server read distinct from malformed authority', async () => {
    await expect(inspectCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => { throw new Error('offline'); }),
    })).resolves.toEqual({
      authority: 'blocked', reason: 'V1_AUTHORITY_UNAVAILABLE',
    });
    await expect(inspectCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => ({ ...control('simple'), generationId: 'other' })),
    })).resolves.toEqual({
      authority: 'blocked', reason: 'V1_AUTHORITY_INVALID',
    });
  });

  it('times out a hanging control read without promoting authority', async () => {
    await expect(inspectCutoverAuthority({
      ...scope,
      readControl: vi.fn(() => new Promise(() => {})),
      timeoutMs: 20,
    })).resolves.toEqual({
      authority: 'blocked', reason: 'V1_AUTHORITY_UNAVAILABLE',
    });
  });

  it('uses the server state and rejects stale generations', async () => {
    await expect(resolveCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => control('maintenance')),
    })).resolves.toBe('maintenance');
    await expect(resolveCutoverAuthority({
      ...scope,
      readControl: vi.fn(async () => control('simple')),
    })).resolves.toBe('simple');
    await expect(resolveCutoverAuthority({
      ...scope,
      generationId: 'gen-old',
      readControl: vi.fn(async () => control('simple')),
    })).resolves.toBe('blocked');
  });

  it('reads the control from the server, never from cache', async () => {
    const snapshot = { exists: () => true, data: () => control('legacy') };
    const firestore = {
      doc: vi.fn((_db, ...path) => ({ path })),
      getDocFromServer: vi.fn(async () => snapshot),
    };
    const readControl = createFirestoreCutoverReader({ db: { name: 'db' }, firestore });

    await expect(readControl('uid-a')).resolves.toEqual(control('legacy'));
    expect(firestore.doc).toHaveBeenCalledWith(
      { name: 'db' }, 'users', 'uid-a', 'v1SimpleControl', 'current',
    );
    expect(firestore.getDocFromServer).toHaveBeenCalledWith({
      path: ['users', 'uid-a', 'v1SimpleControl', 'current'],
    });
  });

  it('distinguishes an absent control from an unavailable server read', async () => {
    const firestore = {
      doc: vi.fn(() => ({})),
      getDocFromServer: vi.fn(async () => ({ exists: () => false })),
    };
    const readControl = createFirestoreCutoverReader({ db: {}, firestore });
    await expect(readControl('uid-a')).resolves.toBeNull();

    firestore.getDocFromServer.mockRejectedValueOnce(new Error('offline'));
    await expect(readControl('uid-a')).rejects.toThrow('offline');
  });
});
