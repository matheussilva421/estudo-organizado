import { describe, expect, it } from 'vitest';
import worker from '../../scripts/cloudflare-worker-immutable.js';

function kv() {
  const values = new Map();
  return {
    values,
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { values.set(key, value); },
  };
}

async function envelope(overrides = {}) {
  const body = {
    format: 'estudo-organizado.backup',
    envelopeVersion: 1,
    backupId: '123e4567-e89b-42d3-a456-426614174000',
    scope: { uid: 'uid-a', generation: 'gen-a' },
    completeness: { complete: true },
    content: { eventos: [] },
    ...overrides,
  };
  delete body.contentHash;
  const canonical = value => value === null || typeof value !== 'object'
    ? JSON.stringify(value)
    : Array.isArray(value)
      ? `[${value.map(canonical).join(',')}]`
      : `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(body)));
  body.contentHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return body;
}

describe('immutable Cloudflare backup worker candidate', () => {
  it('requires auth and stores a validated snapshot outside the legacy key', async () => {
    const env = { AUTH_TOKEN: 'token', ESTUDO_KV: kv() };
    const body = await envelope();
    const unauthorized = await worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    }), env);
    expect(unauthorized.status).toBe(401);
    const created = await worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    }), env);
    expect(await created.json()).toMatchObject({ accepted: true, backupId: body.backupId });
    expect(env.ESTUDO_KV.values.has('estudo_estado_v1')).toBe(false);
    expect([...env.ESTUDO_KV.values.keys()]).toEqual(expect.arrayContaining([
      `immutable-snapshot-v1:${body.backupId}`,
      `immutable-content-v1:${body.contentHash}`,
    ]));
  });

  it('is idempotent for equal content and refuses a divergent same-id snapshot', async () => {
    const env = { AUTH_TOKEN: 'token', ESTUDO_KV: kv() };
    const body = await envelope();
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer token' };
    const send = value => worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: JSON.stringify(value), headers,
    }), env);
    expect((await send(body)).status).toBe(200);
    expect((await send(body)).status).toBe(200);
    const different = { ...body, content: { eventos: [{ id: 'different' }] } };
    expect((await send(await envelope(different))).status).toBe(409);
  });

  it('returns 404 for a missing snapshot and the stored envelope for an existing one', async () => {
    const env = { AUTH_TOKEN: 'token', ESTUDO_KV: kv() };
    const body = await envelope();
    const headers = { Authorization: 'Bearer token' };
    const missing = await worker.fetch(new Request(`http://local/backup/${body.backupId}`, { headers }), env);
    expect(missing.status).toBe(404);
    await worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: JSON.stringify(body),
      headers: { ...headers, 'Content-Type': 'application/json' },
    }), env);
    const found = await worker.fetch(new Request(`http://local/backup/${body.backupId}`, { headers }), env);
    expect(await found.json()).toMatchObject({ backupId: body.backupId });
  });

  it('fails closed when the Worker auth secret is absent', async () => {
    const env = { ESTUDO_KV: kv() };
    const response = await worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' },
    }), env);
    expect(response.status).toBe(503);
  });

  it('never overwrites different content when two same-id writes race', async () => {
    const values = new Map();
    let pointerReads = 0;
    const env = {
      AUTH_TOKEN: 'token',
      ESTUDO_KV: {
        async get(key) {
          if (key.startsWith('immutable-snapshot-v1:')) {
            pointerReads += 1;
            if (pointerReads <= 2) return null;
          }
          return values.get(key) ?? null;
        },
        async put(key, value) { values.set(key, value); },
      },
    };
    const first = await envelope();
    const second = await envelope({ content: { eventos: [{ id: 'other' }] } });
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer token' };
    const send = body => worker.fetch(new Request('http://local/backup', {
      method: 'POST', body: JSON.stringify(body), headers,
    }), env);
    const responses = await Promise.all([send(first), send(second)]);
    expect(responses.every(response => [200, 409].includes(response.status))).toBe(true);
    expect(responses.some(response => response.status === 409)).toBe(true);
    expect(values.has(`immutable-content-v1:${first.contentHash}`)).toBe(true);
    expect(values.has(`immutable-content-v1:${second.contentHash}`)).toBe(true);
  });
});
