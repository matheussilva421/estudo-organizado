// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assertIsolatedEnvironment } from '../e2e/simple-harness.js';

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
