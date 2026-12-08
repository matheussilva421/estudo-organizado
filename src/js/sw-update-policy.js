const DEFAULT_ASSET_ORIGIN = 'http://localhost';

function toUrl(value) {
  if (value instanceof URL) return value;
  if (typeof Request !== 'undefined' && value instanceof Request) {
    return new URL(value.url);
  }
  return new URL(String(value), DEFAULT_ASSET_ORIGIN);
}

export function canActivateUpdate({
  timerActive,
  dirtyForm,
  localCommitInProgress,
  importInProgress,
  recoverySafe,
} = {}) {
  return timerActive === false &&
    dirtyForm === false &&
    localCommitInProgress === false &&
    importInProgress === false &&
    recoverySafe === true;
}

export function assetCachePolicy(url, releaseManifest = {}) {
  if (url?.mode === 'navigate') {
    return 'navigation';
  }

  const parsed = toUrl(url?.url ?? url);

  const isCurrentVersionedAsset = Array.isArray(releaseManifest.assets) && releaseManifest.assets.some((asset) => {
    const listed = toUrl(asset);
    return listed.pathname === parsed.pathname && listed.search === parsed.search &&
      listed.searchParams.get('v') === releaseManifest.version;
  });
  if (isCurrentVersionedAsset) return 'immutable';

  const explicitImmutable = Array.isArray(releaseManifest.immutableAssets) &&
    releaseManifest.immutableAssets.some((asset) => toUrl(asset).pathname === parsed.pathname);
  const hasContentIdentity = typeof releaseManifest.contentIdentity?.[parsed.pathname] === 'string' &&
    releaseManifest.contentIdentity[parsed.pathname].length > 0;
  if (explicitImmutable || hasContentIdentity) return 'immutable';

  if (/\.(?:m?js|css)$/i.test(parsed.pathname)) return 'revalidate';
  return 'passthrough';
}
