import immutable from './cloudflare-worker-immutable.js';
import legacy from './cloudflare-worker.js';

/**
 * Keeps the deployed backup endpoint stable while adding content-addressed
 * snapshots. `/backup` and `/backups` belong to the immutable API; every other
 * path keeps the legacy single-snapshot contract and its existing KV keys.
 */
export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
    if (path === '/backup' || path === '/backups' || path.startsWith('/backup/')) {
      return immutable.fetch(request, env, ctx);
    }
    return legacy.fetch(request, env, ctx);
  },
};
