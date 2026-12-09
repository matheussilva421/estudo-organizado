const MAX_BODY_SIZE = 5 * 1024 * 1024;
const PREFIX = 'immutable-snapshot-v1:';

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
    !/^[0-9a-f]{64}$/i.test(envelope.backupId)) {
    return 'invalid-backup-id';
  }
  const scope = envelope.scope;
  if (!scope || typeof scope.uid !== 'string' || !scope.uid ||
    typeof scope.generation !== 'string' || !scope.generation) return 'invalid-scope';
  if (envelope.completeness?.complete !== true) return 'incomplete-snapshot';
  if (typeof envelope.contentHash !== 'string' || !/^[0-9a-f]{64}$/i.test(envelope.contentHash)) {
    return 'invalid-content-hash';
  }
  const { contentHash: _ignored, backupId: _backupId, ...unsigned } = envelope;
  const expected = await sha256(canonical(unsigned));
  if (expected.toLowerCase() !== envelope.backupId.toLowerCase()) return 'invalid-backup-id';
  const { contentHash: _content, ...contentUnsigned } = envelope;
  const contentExpected = await sha256(canonical(contentUnsigned));
  return contentExpected.toLowerCase() === envelope.contentHash.toLowerCase() ? null : 'content-hash-mismatch';
}

function pathFor(id) {
  return `${PREFIX}${id}`;
}

async function listBackups(env, uid, generation, headers) {
  if (typeof env.ESTUDO_KV.list !== 'function') {
    return json({ error: 'KV listing unavailable' }, 503, headers);
  }
  const backups = [];
  const seenCursors = new Set();
  let cursor;
  while (true) {
    const page = await env.ESTUDO_KV.list({
      prefix: PREFIX,
      ...(cursor ? { cursor } : {}),
    });
    if (!page || !Array.isArray(page.keys)) {
      return json({ error: 'KV listing failed' }, 503, headers);
    }
    for (const entry of page.keys) {
      if (typeof entry?.name !== 'string' || !entry.name.startsWith(PREFIX)) continue;
      const raw = await env.ESTUDO_KV.get(entry.name);
      if (typeof raw !== 'string') continue;
      let snapshot;
      try { snapshot = JSON.parse(raw); } catch { continue; }
      if (snapshot?.scope?.uid !== uid || snapshot?.scope?.generation !== generation ||
        snapshot.backupId !== entry.name.slice(PREFIX.length) ||
        typeof snapshot.createdAt !== 'string' || !Number.isFinite(Date.parse(snapshot.createdAt)) ||
        await validateEnvelope(snapshot)) continue;
      const scope = { uid, generation };
      if (typeof snapshot.scope.epoch === 'string' || typeof snapshot.scope.epoch === 'number') {
        scope.epoch = snapshot.scope.epoch;
      }
      backups.push({
        backupId: snapshot.backupId,
        contentHash: snapshot.contentHash,
        createdAt: snapshot.createdAt,
        scope,
      });
    }
    if (page.list_complete === true) break;
    if (typeof page.cursor !== 'string' || !page.cursor || seenCursors.has(page.cursor)) {
      return json({ error: 'KV listing pagination failed' }, 503, headers);
    }
    seenCursors.add(page.cursor);
    cursor = page.cursor;
  }
  backups.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
    a.backupId.localeCompare(b.backupId));
  return json({ backups }, 200, headers);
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
    if (request.method === 'GET' && base === '/backups') {
      const uid = url.searchParams.get('uid');
      const generation = url.searchParams.get('generation');
      if (!uid || !generation) return json({ error: 'UID and generation are required' }, 400, cors.headers);
      return listBackups(env, uid, generation, cors.headers);
    }
    if (request.method === 'GET' && base.startsWith('/backup/')) {
      const id = decodeURIComponent(base.slice('/backup/'.length));
      if (!id || id.includes('/')) return json({ error: 'Invalid snapshot id' }, 400, cors.headers);
      const pointer = await env.ESTUDO_KV.get(pathFor(id));
      return pointer ? new Response(pointer, { status: 200, headers: cors.headers })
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
      const key = pathFor(envelope.backupId);
      const existing = await env.ESTUDO_KV.get(key);
      if (existing) {
        try {
          const old = JSON.parse(existing);
          if (old.contentHash !== envelope.contentHash) {
            return json({ error: 'snapshot-id-conflict' }, 409, cors.headers);
          }
          return json({ accepted: true, backupId: envelope.backupId,
            contentHash: envelope.contentHash, existing: true }, 200, cors.headers);
        } catch {
          return json({ error: 'snapshot-id-conflict' }, 409, cors.headers);
        }
      }
      await env.ESTUDO_KV.put(key, text);
      return json({ accepted: true, backupId: envelope.backupId,
        contentHash: envelope.contentHash }, 200, cors.headers);
    }
    return json({ error: 'Not found' }, 404, cors.headers);
  },
};
