import http from 'node:http';
import worker from './cloudflare-worker-immutable.js';

const port = Number(process.env.IMMUTABLE_WORKER_PORT || 8787);
const token = process.env.IMMUTABLE_WORKER_TOKEN || 'synthetic-backup-token';
const values = new Map();
const env = {
  AUTH_TOKEN: token,
  ALLOWED_ORIGINS: 'http://127.0.0.1:18345,http://localhost:18345',
  ESTUDO_KV: {
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { values.set(key, value); },
    async list({ prefix = '', cursor = '', limit = 1000 } = {}) {
      const matching = [...values.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = Number(cursor) || 0;
      const keys = matching.slice(start, start + limit).map(name => ({ name }));
      const next = start + keys.length;
      return {
        keys,
        list_complete: next >= matching.length,
        ...(next < matching.length ? { cursor: String(next) } : {}),
      };
    },
  },
};

const server = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = { ...request.headers };
  const webRequest = new Request(`http://127.0.0.1:${port}${request.url}`, {
    method: request.method,
    headers,
    body: ['GET', 'HEAD', 'OPTIONS'].includes(request.method) ? undefined : body,
  });
  const result = await worker.fetch(webRequest, env);
  response.statusCode = result.status;
  for (const [name, value] of result.headers) response.setHeader(name, value);
  response.end(Buffer.from(await result.arrayBuffer()));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[IMMUTABLE-WORKER] listening on http://127.0.0.1:${port} (legacy KV untouched)`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
