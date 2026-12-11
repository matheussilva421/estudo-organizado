import { beforeEach, describe, expect, it } from 'vitest';

let indexeddb;

beforeEach(async () => {
  global.document = { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
  global.window = { addEventListener: () => {}, removeEventListener: () => {} };
  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
  global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
  indexeddb = await import('../../src/js/store/indexeddb.js');
});

describe('simple authority local persistence', () => {
  it('selects the non-V1 local envelope when simple authority is active', () => {
    const context = { uid: 'synthetic-user', generationId: 'synthetic-generation' };
    expect(indexeddb.selectLocalCommitContext(context, false)).toBe(context);
    expect(indexeddb.selectLocalCommitContext(context, true)).toBeNull();
  });

  it('keeps the simple flag explicit and reversible', () => {
    indexeddb.setSimpleAuthorityActive(true);
    expect(indexeddb.isSimpleAuthorityActive()).toBe(true);
    indexeddb.setSimpleAuthorityActive(false);
    expect(indexeddb.isSimpleAuthorityActive()).toBe(false);
  });
});
