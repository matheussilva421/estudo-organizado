import { describe, expect, it, vi } from 'vitest';
import { createCloudflareHttpTransport } from '../../src/js/sync/simple/cloudflare.js';

describe('immutable Cloudflare HTTP transport', () => {
  it('uses the versioned endpoint and Authorization header', async () => {
    const fetchRef = vi.fn()
      .mockResolvedValueOnce(new Response('null', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ accepted: true }), { status: 200 }));
    const transport = createCloudflareHttpTransport({
      baseUrl: 'http://127.0.0.1:8787/', token: 'synthetic-token', fetchRef,
    });

    await expect(transport.getSnapshot('id-a')).resolves.toBeNull();
    await transport.putSnapshot({ backupId: 'id-a' });
    expect(fetchRef.mock.calls[0][0].toString()).toBe('http://127.0.0.1:8787/backup/id-a');
    expect(fetchRef.mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-token');
    expect(fetchRef.mock.calls[1][0].toString()).toBe('http://127.0.0.1:8787/backup');
  });

  it('does not claim an untrusted non-HTTP transport', () => {
    expect(() => createCloudflareHttpTransport({ baseUrl: 'ftp://local', token: 'x' })).toThrow();
    expect(() => createCloudflareHttpTransport({ baseUrl: 'http://local', token: '' })).toThrow();
  });
});
