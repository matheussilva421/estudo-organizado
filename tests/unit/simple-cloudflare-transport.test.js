import { describe, expect, it, vi } from 'vitest';
import { createCloudflareHttpTransport } from '../../src/js/sync/simple/cloudflare.js';

describe('immutable Cloudflare HTTP transport', () => {
  it('uses the versioned endpoint and Authorization header', async () => {
    const fetchRef = vi.fn()
      .mockResolvedValueOnce(new Response('null', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ accepted: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ backups: [{ backupId: 'id-a' }] }), { status: 200 }));
    const transport = createCloudflareHttpTransport({
      baseUrl: 'http://127.0.0.1:8787/', token: 'synthetic-token', fetchRef,
    });

    await expect(transport.getSnapshot('id-a')).resolves.toBeNull();
    await transport.putSnapshot({ backupId: 'id-a' });
    await expect(transport.listSnapshots({ uid: 'uid a', generation: 'gen/a' }))
      .resolves.toEqual([{ backupId: 'id-a' }]);
    expect(fetchRef.mock.calls[0][0].toString()).toBe('http://127.0.0.1:8787/backup/id-a');
    expect(fetchRef.mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-token');
    expect(fetchRef.mock.calls[1][0].toString()).toBe('http://127.0.0.1:8787/backup');
    expect(fetchRef.mock.calls[2][0].toString())
      .toBe('http://127.0.0.1:8787/backups?uid=uid+a&generation=gen%2Fa');
    expect(fetchRef.mock.calls[2][1].headers.Authorization).toBe('Bearer synthetic-token');
  });

  it('rejects invalid scopes and failed backup discovery requests', async () => {
    const fetchRef = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    const transport = createCloudflareHttpTransport({
      baseUrl: 'http://127.0.0.1:8787', token: 'synthetic-token', fetchRef,
    });

    await expect(transport.listSnapshots({ uid: 'uid-a' })).rejects.toThrow(/scope/i);
    await expect(transport.listSnapshots({ uid: 'uid-a', generation: 'gen-a' }))
      .rejects.toMatchObject({ status: 503 });
  });

  it('does not claim an untrusted non-HTTP transport', () => {
    expect(() => createCloudflareHttpTransport({ baseUrl: 'ftp://local', token: 'x' })).toThrow();
    expect(() => createCloudflareHttpTransport({ baseUrl: 'http://local', token: '' })).toThrow();
  });
});
