import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

beforeEach(async () => {
  vi.resetModules();

  global.caches = {
    keys: vi.fn(() => Promise.resolve([])),
    delete: vi.fn(() => Promise.resolve()),
  };

  global.navigator = {
    serviceWorker: {
      register: vi.fn(() => Promise.resolve({
        scope: '/',
        installing: null,
        waiting: null,
        update: vi.fn(() => Promise.resolve()),
        addEventListener: vi.fn(),
      })),
      controller: null,
      addEventListener: vi.fn(),
      getRegistration: vi.fn(() => Promise.resolve(null)),
    },
  };

  global.document = {
    currentScript: { src: 'http://localhost/sw-register.js?v=1.0' },
    addEventListener: vi.fn(),
    visibilityState: 'hidden',
  };

  global.window = {
    addEventListener: vi.fn((event, handler) => {
      if (event === 'load') handler();
    }),
    location: { href: 'http://localhost/', reload: vi.fn() },
  };

  global.console = { ...console, log: vi.fn(), error: vi.fn() };
});

describe('sw-register.js', () => {
  it('registers service worker when supported', async () => {
    await import('../../src/js/sw-register.js?v=8.37');
    expect(global.navigator.serviceWorker.register).toHaveBeenCalled();
  });

  it('passes updateViaCache none to registration', async () => {
    await import('../../src/js/sw-register.js?v=8.37');
    expect(global.navigator.serviceWorker.register).toHaveBeenCalledWith(
      './sw.js',
      { updateViaCache: 'none' }
    );
  });

  it('does not register when serviceWorker not in navigator', async () => {
    vi.resetModules();
    delete global.navigator.serviceWorker;
    await import('../../src/js/sw-register.js?v=8.37');
  });

  it('handles registration error gracefully', async () => {
    vi.resetModules();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    global.navigator.serviceWorker.register = vi.fn(() => Promise.reject(new Error('Network error')));
    await import('../../src/js/sw-register.js?v=8.37');
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('leaves cache cleanup to the worker even when a newer cache is present', async () => {
    vi.resetModules();
    global.caches.keys = vi.fn(() => Promise.resolve([
      'estudo-organizado-v1.0',
      'estudo-organizado-v0.9',
      'estudo-organizado-v1.1',
    ]));
    await import('../../src/js/sw-register.js?v=8.37');
    expect(global.caches.delete).not.toHaveBeenCalled();
  });

  it('tolerates minimal registration objects without addEventListener/update', async () => {
    vi.resetModules();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Ambientes mockados (ex.: servidor mock local) retornam um stub mínimo
    global.navigator.serviceWorker.register = vi.fn(() =>
      Promise.resolve({ scope: '/', installing: null, waiting: null })
    );
    await import('../../src/js/sw-register.js?v=8.37');
    // flush async load handler
    await new Promise((r) => setTimeout(r, 0));
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not schedule an automatic update promotion', async () => {
    await import('../../src/js/sw-register.js?v=8.37');
    const source = readFileSync('src/js/sw-register.js', 'utf8');
    expect(source).not.toMatch(/setTimeout\s*\([^)]*promoteWaitingWorker/);
    expect(source).not.toContain('5000');
  });

  it('checks update safety before accepting or reloading a controller change', async () => {
    await import('../../src/js/sw-register.js?v=8.37');
    const source = readFileSync('src/js/sw-register.js', 'utf8');
    expect(source).toContain('canActivateUpdate');
    expect(source).toContain('__ESTUDO_SW_UPDATE_STATE__');
    expect(source).toMatch(/controllerchange[\s\S]*canActivateUpdate/);
  });
});
