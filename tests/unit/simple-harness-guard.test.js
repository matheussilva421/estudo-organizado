// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as simpleHarness from '../e2e/simple-harness.js';
import {
  assertIsolatedEnvironment,
  canonicalBusinessState,
} from '../e2e/simple-harness.js';

describe('simple harness environment guard', () => {
  it('rejects_production_or_non_loopback', () => {
    for (const options of [
      {
        projectId: 'estudo-organizado-prod',
        authHost: '127.0.0.1:9099',
        firestoreHost: '127.0.0.1:8085',
        backupUrl: 'http://127.0.0.1:8787/backup',
      },
      {
        projectId: 'demo-estudo-test',
        authHost: 'accounts.example.com:9099',
        firestoreHost: '127.0.0.1:8085',
        backupUrl: 'http://127.0.0.1:8787/backup',
      },
      {
        projectId: 'demo-estudo-test',
        authHost: '127.0.0.1:9099',
        firestoreHost: 'firestore.googleapis.com:443',
        backupUrl: 'http://127.0.0.1:8787/backup',
      },
    ]) {
      expect(() => assertIsolatedEnvironment(options)).toThrow();
    }
  });

  it('accepts_demo_loopback', () => {
    expect(() => assertIsolatedEnvironment({
      projectId: 'demo-estudo-simple-harness',
      authHost: '127.0.0.1:9099',
      firestoreHost: 'localhost:8085',
      backupUrl: 'http://127.0.0.1:8787/backup',
    })).not.toThrow();
  });

  it('rejects_real_backup_url', () => {
    expect(() => assertIsolatedEnvironment({
      projectId: 'demo-estudo-simple-harness',
      authHost: '127.0.0.1:9099',
      firestoreHost: '127.0.0.1:8085',
      backupUrl: 'https://backup.example.com/api',
    })).toThrow();
  });
});

describe('canonicalBusinessState id ordering', () => {
  it('orders mixed numeric and string IDs with a total type-first key', () => {
    const snapshot = {
      schemaVersion: 12,
      editais: [],
      eventos: [{ id: 2 }, { id: '11' }, { id: 10 }],
      habitos: {},
      config: {},
    };

    const ids = canonicalBusinessState(snapshot)
      .filter(record => record.entityType === 'evento')
      .map(record => record.entityId);

    expect(ids).toEqual([2, 10, '11']);
    expect(canonicalBusinessState(snapshot)
      .filter(record => record.entityType === 'evento')
      .map(record => record.entityId)).toEqual(ids);
  });
});

describe('simple harness WebSocket isolation', () => {
  it('allows loopback ws/wss and closes external destinations without exposing secrets', async () => {
    expect(typeof simpleHarness.installNetworkGuard).toBe('function');

    const handlers = {};
    const context = {
      route: async (_pattern, handler) => { handlers.http = handler; },
      routeWebSocket: async (matcher, handler) => {
        handlers.webSocketMatcher = matcher;
        handlers.webSocket = handler;
      },
      unroute: async (_pattern, handler) => { handlers.unroutedHttp = handler; },
      unrouteWebSocket: async (matcher, handler) => {
        handlers.unroutedWebSocketMatcher = matcher;
        handlers.unroutedWebSocket = handler;
      },
    };
    const blockedRequests = [];
    const guardedContexts = new Map();
    await simpleHarness.installNetworkGuard(context, blockedRequests, guardedContexts);

    for (const url of [
      'ws://127.0.0.1:8765/socket?fixture=local',
      'wss://[::1]:8765/socket?fixture=local',
    ]) {
      const socket = { url: () => url, connectToServer() { this.connected = true; } };
      await handlers.webSocket(socket);
      expect(socket.connected).toBe(true);
    }

    const externalSockets = [
      {
        url: () => 'ws://firestore.googleapis.com/ws?token=private-token',
        close: async function () { this.closed = true; },
      },
      {
        url: () => 'wss://private:credential@firestore.googleapis.com/ws?key=private-token',
        close: async function () { this.closed = true; },
      },
    ];
    for (const socket of externalSockets) await handlers.webSocket(socket);

    expect(externalSockets.every(socket => socket.closed)).toBe(true);
    expect(blockedRequests).toEqual([
      'ws://firestore.googleapis.com/ws',
      'wss://firestore.googleapis.com/ws',
    ]);

    expect(handlers.webSocketMatcher(new URL('ws://firestore.googleapis.com/ws'))).toBe(true);
    await simpleHarness.removeNetworkGuard(context, guardedContexts);
    expect(handlers.unroutedHttp).toBe(handlers.http);
    expect(handlers.unroutedWebSocketMatcher).toBe(handlers.webSocketMatcher);
    expect(handlers.unroutedWebSocket).toBe(handlers.webSocket);
    expect(handlers.webSocketMatcher(new URL('ws://firestore.googleapis.com/ws'))).toBe(false);
    expect(guardedContexts.has(context)).toBe(false);
  });
});
