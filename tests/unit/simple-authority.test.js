import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyAuthority } from '../../src/js/sync/simple/session.js';

const scope = { uid: 'uid-a', generation: 'gen-a' };
const control = state => ({ schemaVersion: 1, generationId: 'gen-a', state });

describe('simple cutover authority classification', () => {
  it('keeps the legacy authority when no cutover control exists', () => {
    expect(classifyAuthority(null, 1, scope)).toBe('legacy');
  });

  it('blocks when the server control could not be read', () => {
    expect(classifyAuthority(undefined, 1, scope)).toBe('blocked');
  });

  it('classifies a matching maintenance generation without promoting the client', () => {
    expect(classifyAuthority(control('maintenance'), 1, {
      ...scope,
      requestedMode: 'simple',
    })).toBe('maintenance');
  });

  it('classifies simple only from the server control for the matching generation', () => {
    expect(classifyAuthority(control('simple'), 1, scope)).toBe('simple');
  });

  it('blocks a client whose protocol version does not match the control schema', () => {
    expect(classifyAuthority(control('simple'), 2, scope)).toBe('blocked');
  });

  it('blocks a stale or cross-generation scope', () => {
    expect(classifyAuthority(control('simple'), 1, {
      ...scope,
      generation: 'gen-old',
    })).toBe('blocked');
  });

  it('blocks malformed controls and incomplete scopes', () => {
    expect(classifyAuthority({ ...control('simple'), generationId: '' }, 1, scope)).toBe('blocked');
    expect(classifyAuthority({ ...control('simple'), schemaVersion: '1' }, 1, scope)).toBe('blocked');
    expect(classifyAuthority(control('simple'), 1, { generation: 'gen-a' })).toBe('blocked');
  });

  it('resolves the server control before the app can start the legacy writer', () => {
    const source = readFileSync(join(process.cwd(), 'src/js/app.js'), 'utf8');
    const readAt = source.indexOf('v1Authority = await inspectCutoverAuthority({');
    const completeAt = source.indexOf('return completeInitialization({', readAt);

    expect(source).toContain('getDocFromServer');
    expect(source).toContain('createFirestoreCutoverReader');
    expect(source).toContain('V1_BOOTSTRAP_TEST_CONFIG');
    expect(source).toContain("testConfig?.enabled === true");
    expect(source).toContain('isSyntheticRuntime()');
    expect(readAt).toBeGreaterThan(-1);
    expect(completeAt).toBeGreaterThan(readAt);
    expect(source).toMatch(/if \(authority === 'legacy'\) \{\s*void startV1Sync\(/);
    expect(source).not.toContain("authority === 'simple' && isSyntheticRuntime()");
    expect(source).toContain("else if (authority === 'simple')");
  });
});
