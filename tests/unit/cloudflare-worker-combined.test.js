import { describe, expect, it } from 'vitest';
import worker from '../../scripts/cloudflare-worker-combined.js';

function kv() {
  const values = new Map();
  return {
    values,
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { values.set(key, value); },
    async list({ prefix = '' } = {}) {
      return {
        keys: [...values.keys()].filter(key => key.startsWith(prefix)).sort().map(name => ({ name })),
        list_complete: true,
      };
    },
  };
}

describe('combined Cloudflare backup worker', () => {
  it('keeps the legacy root contract on the existing keys', async () => {
    const env = { AUTH_TOKEN: 'token', ESTUDO_KV: kv() };
    const headers = { Authorization: 'Bearer token', 'Content-Type': 'application/json' };
    const pushed = await worker.fetch(new Request('http://local/', {
      method: 'POST', headers, body: JSON.stringify({ version: 7, config: { updatedAt: '2026-12-11T00:00:00.000Z' } }),
    }), env);
    expect(pushed.status).toBe(200);
    expect(env.ESTUDO_KV.values.has('estudo_estado_v1')).toBe(true);
    expect(env.ESTUDO_KV.values.has('estudo_meta_v1')).toBe(true);
    const pulled = await worker.fetch(new Request('http://local/', { headers }), env);
    expect(pulled.status).toBe(200);
    expect(await pulled.json()).toMatchObject({ version: 7 });
  });

  it('routes the immutable endpoints without touching the legacy key', async () => {
    const env = { AUTH_TOKEN: 'token', ESTUDO_KV: kv() };
    const unauthorized = await worker.fetch(new Request('http://local/backups?uid=u&generation=g'), env);
    expect(unauthorized.status).toBe(401);
    const listed = await worker.fetch(new Request('http://local/backups?uid=u&generation=g', {
      headers: { Authorization: 'Bearer token' },
    }), env);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ backups: [] });
    expect(env.ESTUDO_KV.values.has('estudo_estado_v1')).toBe(false);
  });
});
