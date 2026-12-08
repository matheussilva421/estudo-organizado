import { describe, expect, it } from 'vitest';
import { assetCachePolicy, canActivateUpdate } from '../../src/js/sw-update-policy.js';

describe('canActivateUpdate', () => {
  it('permite atualização quando recuperação está segura e não há trabalho ativo', () => {
    expect(canActivateUpdate({
      timerActive: false,
      dirtyForm: false,
      localCommitInProgress: false,
      importInProgress: false,
      recoverySafe: true,
    })).toBe(true);
  });

  it.each([
    ['timer', { timerActive: true }],
    ['formulário alterado', { dirtyForm: true }],
    ['commit local', { localCommitInProgress: true }],
    ['importação', { importInProgress: true }],
    ['recuperação não confirmada', { recoverySafe: false }],
  ])('adia durante %s', (_name, unsafeState) => {
    expect(canActivateUpdate({
      timerActive: false,
      dirtyForm: false,
      localCommitInProgress: false,
      importInProgress: false,
      recoverySafe: true,
      ...unsafeState,
    })).toBe(false);
  });

  it('trata estado incompleto como inseguro', () => {
    expect(canActivateUpdate({})).toBe(false);
  });
});

describe('assetCachePolicy', () => {
  const manifest = {
    version: '10.46',
    assets: ['/js/app.js?v=10.46'],
    immutableAssets: ['/assets/logo.abc123.js'],
    contentIdentity: { '/assets/hashed.js': 'sha256-release-content' },
  };

  it('uses the shell strategy for navigation', () => {
    expect(assetCachePolicy({ url: 'http://localhost/index.html', mode: 'navigate' }, manifest))
      .toBe('navigation');
  });

  it('uses cache-first only for an asset listed with the current release version', () => {
    expect(assetCachePolicy('http://127.0.0.1/js/app.js?v=10.46', manifest)).toBe('immutable');
  });

  it('accepts an explicit current content identity from the release manifest', () => {
    expect(assetCachePolicy('http://127.0.0.1/assets/hashed.js', manifest)).toBe('immutable');
  });

  it('accepts an explicitly immutable release asset', () => {
    expect(assetCachePolicy('http://127.0.0.1/assets/logo.abc123.js', manifest)).toBe('immutable');
  });

  it('does not treat a legacy query suffix as proof of immutability', () => {
    expect(assetCachePolicy('http://127.0.0.1/js/app.js?v=8.37', manifest)).toBe('revalidate');
  });

  it('revalidates unknown JavaScript and CSS and passes through other resources', () => {
    expect(assetCachePolicy('http://127.0.0.1/js/new-module.js', manifest)).toBe('revalidate');
    expect(assetCachePolicy('http://127.0.0.1/css/new-view.css', manifest)).toBe('revalidate');
    expect(assetCachePolicy('http://127.0.0.1/api/data', manifest)).toBe('passthrough');
  });
});
