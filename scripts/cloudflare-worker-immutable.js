const MAX_BODY_SIZE = 5 * 1024 * 1024;
const PREFIX = 'immutable-snapshot-v1:';
const CONTENT_PREFIX = 'immutable-content-v1:';

function corsHeaders(request, env) {
  const origins = String(env?.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  const origin = request.headers.get('Origin') || '';
  const allowed = origins.length === 0 || origins.includes(origin);
  return {
    allowed,
    headers: {
      'Access-Control-Allow-Origin': origins.length === 0 ? (origin || '*') : (allowed ? origin : origins[0] || ''),
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Content-Type': 'application/json',
    },
  };
}

function json(value, status, headers) {
  return new Response(JSON.stringify(value), { status, headers });
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function validateEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return 'invalid-envelope';
  if (envelope.format !== 'estudo-organizado.backup' || envelope.envelopeVersion !== 1) {
    return 'invalid-envelope';
  }
  if (typeof envelope.backupId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(envelope.backupId)) {
    return 'invalid-backup-id';
  }
  const scope = envelope.scope;
  if (!scope || typeof scope.uid !== 'string' || !scope.uid ||
    typeof scope.generation !== 'string' || !scope.generation) return 'invalid-scope';
  if (envelope.completeness?.complete !== true) return 'incomplete-snapshot';
  if (typeof envelope.contentHash !== 'string' || !/^[0-9a-f]{64}$/i.test(envelope.contentHash)) {
    return 'invalid-content-hash';
  }
  const { contentHash: _ignored, ...unsigned } = envelope;
  const expected = await sha256(canonical(unsigned));
  return expected.toLowerCase() === envelope.contentHash.toLowerCase() ? null : 'content-hash-mismatch';
}

function pathFor(id) {
  return `${PREFIX}${id}`;
}

function contentFor(hash) {
  return `${CONTENT_PREFIX}${hash}`;
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (!cors.allowed) return json({ error: 'Origin not allowed' }, 403, cors.headers);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
    if (!env?.ESTUDO_KV || typeof env.ESTUDO_KV.get !== 'function' ||
        typeof env.ESTUDO_KV.put !== 'function') {
      return json({ error: 'KV unavailable' }, 503, cors.headers);
    }
    if (typeof env.AUTH_TOKEN !== 'string' || !env.AUTH_TOKEN) {
      return json({ error: 'Auth unavailable' }, 503, cors.headers);
    }
    if (request.headers.get('Authorization') !== `Bearer ${env.AUTH_TOKEN}`) {
      return json({ error: 'Unauthorized' }, 401, cors.headers);
    }
    const url = new URL(request.url);
    const base = url.pathname.replace(/\/+$/, '') || '/';
    if (request.method === 'GET' && base.startsWith('/backup/')) {
      const id = decodeURIComponent(base.slice('/backup/'.length));
      if (!id || id.includes('/')) return json({ error: 'Invalid snapshot id' }, 400, cors.headers);
      const pointer = await env.ESTUDO_KV.get(pathFor(id));
      const raw = pointer ? await env.ESTUDO_KV.get(contentFor(pointer)) : null;
      return raw ? new Response(raw, { status: 200, headers: cors.headers })
        : new Response('null', { status: 404, headers: cors.headers });
    }
    if (request.method === 'POST' && (base === '/backup' || base === '/')) {
      const boundary = Number(request.headers.get('Content-Length') || 0);
      if (boundary > MAX_BODY_SIZE) return json({ error: 'Payload too large' }, 413, cors.headers);
      let text;
      try { text = await request.text(); } catch { return json({ error: 'Invalid body' }, 400, cors.headers); }
      if (new TextEncoder().encode(text).byteLength > MAX_BODY_SIZE) {
        return json({ error: 'Payload too large' }, 413, cors.headers);
      }
      let envelope;
      try { envelope = JSON.parse(text); } catch { return json({ error: 'Invalid JSON' }, 400, cors.headers); }
      const invalid = await validateEnvelope(envelope);
      if (invalid) return json({ error: invalid }, 400, cors.headers);
      const contentKey = contentFor(envelope.contentHash);
      const existingContent = await env.ESTUDO_KV.get(contentKey);
      if (!existingContent) {
        await env.ESTUDO_KV.put(contentKey, text);
      }
      let pointer = await env.ESTUDO_KV.get(pathFor(envelope.backupId));
      if (!pointer) {
        await env.ESTUDO_KV.put(pathFor(envelope.backupId), envelope.contentHash);
        pointer = await env.ESTUDO_KV.get(pathFor(envelope.backupId));
      }
      if (pointer !== envelope.contentHash) {
        // Both contents remain stored under content-addressed keys. The losing
        // writer gets a conflict instead of silently replacing the winner.
        return json({ error: 'snapshot-id-conflict' }, 409, cors.headers);
      }
      return json({ accepted: true, backupId: envelope.backupId,
        contentHash: envelope.contentHash,
        ...(existingContent ? { existing: true } : {}) }, 200, cors.headers);
    }
    return json({ error: 'Not found' }, 404, cors.headers);
  },
};
