const APP_VERSION = '11.16';
const CACHE_NAME = `estudo-organizado-v${APP_VERSION}`;

const ASSET_PATHS = [
  './',
  './index.html',
  './css/styles.css',
  './css/tokens.css',
  './css/base.css',
  './css/components.css',
  './css/base/accessibility.css',
  './css/base/themes.css',
  './css/base/layout.css',
  './css/components/buttons.css',
  './css/components/sidebar.css',
  './css/components/cards.css',
  './css/components/status-feedback.css',
  './css/components/search.css',
  './css/components/modals-shared.css',
  './css/components/tabs.css',
  './css/components/toggle-drag.css',
  './css/components/timer.css',
  './css/components/misc-ui.css',
  './css/components/filter-row.css',
  './css/components/loading.css',
  './css/components/skeleton.css',
  './css/views/habitos.css',
  './css/views/revisoes.css',
  './css/views/editais-tree.css',
  './css/base/mobile.css',
  './css/base/utilities.css',
  './css/base/forms.css',
  './css/base/animations.css',
  './css/views.css',
  './css/views/dashboard.css',
  './css/views/calendar.css',
  './css/views/ciclo.css',
  './css/views/reta-final.css',
  './css/views/reta-final-editor.css',
  './css/views/edital-import.css',
  './css/views/pontos-fracos.css',
  './css/views/config/config-view.css',
  './css/views/wizard.css',
  './css/views/sessions.css',
  './css/views/modals.css',
  './css/views/banca.css',
  './css/views/cronometro.css',
  './css/views/subject-manager.css',
  './js/app.js',
  './js/app/themes.js',
  './js/app/modals.js',
  './js/app/interaction-state.js',
  './js/app/boot-reconciliation.js',
  './js/app/navigation.js',
  './js/app/toast.js',
  './js/app/save-status.js',
  './js/cloud-sync.js',
  './js/components.js',
  './js/credentials.js',
  './js/debug.js',
  './js/drive-sync.js',
  './js/edital-filter.js',
  './js/backup-restore.js',
  './js/firebase/firebase-client.js',
  './js/firebase/firebase-config-default.js',
  './js/firebase/firebase-runtime-config.js',
  './js/lesson-mapper.js',
  './js/logic.js',
  './js/logic/cycle.js',
  './js/logic/reta-final-core.js',
  './js/logic/reta-final-portable.js',
  './js/logic/reta-final-import-compare.js',
  './js/logic/reta-final-schedule.js',
  './js/logic/reta-final-schema.js',
  './js/logic/reta-final-drafts.js',
  './js/logic/reta-final-merge.js',
  './js/logic/reta-final-commands.js',
  './js/logic/reta-final-catalog.js',
  './js/logic/reta-final-events.js',
  './js/logic/reta-final-agenda.js',
  './js/logic/reta-final-id.js',
  './js/logic/reta-final-history.js',
  './js/logic/reta-final-priority.js',
  './js/logic/reta-final-redistribution.js',
  './js/logic/cycle-progress.js',
  './js/logic/reta-final.js',
  './js/logic/edital-import-core.js',
  './js/logic/disc.js',
  './js/logic/revisions.js',
  './js/logic/timer.js',
  './js/logic/progress.js',
  './js/logic/weak-points.js',
  './js/logic/weak-points-memo.js',
  './js/main.js',
  './js/notifications.js',
  './js/planejamento/step-renderers.js',
  './js/planejamento/validation.js',
  './js/planejamento-wizard.js',
  './js/registro-sessao.js',
  './js/registro-sessao/modal-renderer.js',
  './js/registro-sessao/session-save.js',
  './js/registro-sessao/session-topics.js',
  './js/relevance.js',
  './js/sw-register.js',
  './js/sw-update-policy.js',
  './js/store.js',
  './js/store/migrations.js',
  './js/store/indexeddb.js',
  './js/store/reta-final-draft-store.js',
  './js/store/reta-final-commit.js',
  './js/store/reta-final-history-store.js',
  './js/store/boot-recovery.js',
  './js/store/export-state.js',
  './js/store/normalize-state.js',
  './js/state/chart-state.js',
  './js/state/dashboard-context.js',
  './js/sync/firestore-outbox.js',
  './js/sync/firestore-repository.js',
  './js/sync/reta-final-protocol.js',
  './js/sync/reta-final-legacy.js',
  './js/sync/firestore-schema.js',
  './js/sync/firestore-sync-engine.js',
  './js/sync/sync-health.js',
  './js/sync/sync-lock.js',
  './js/sync/sync-yield.js',
  './js/sync/sync-status-ui.js',
  './js/sync/sync-planner.js',
  './js/sync/sync-job-store.js',
  './js/sync/entity-migration.js',
  './js/sync/sync-coordinator.js',
  './js/sync/sync-center.js',
  './js/sync/manual-sync.js',
  './js/sync/sync-history.js',
  './js/sync/sync-diagnostic.js',
  './js/sync/v1-next/backup-codec.js',
  './js/sync/v1-next/bootstrap.js',
  './js/sync/v1-next/contracts.js',
  './js/sync/v1-next/local.js',
  './js/sync/v1-next/rate-limit.js',
  './js/sync/v1-next/remote.js',
  './js/sync/v1-next/reta-final.js',
  './js/sync/v1-next/sha256.js',
  './js/sync/v1-next/status.js',
  './js/sync/v1-next/worker.js',
  './js/sync/simple/authority.js',
  './js/sync/simple/action-bridge.js',
  './js/sync/simple/backup.js',
  './js/sync/simple/cloudflare.js',
  './js/sync/simple/domain-commands.js',
  './js/sync/simple/legacy-recovery.js',
  './js/sync/simple/manual-firestore.js',
  './js/sync/simple/migration.js',
  './js/sync/simple/offline-cache.js',
  './js/sync/simple/projection.js',
  './js/sync/simple/recovery.js',
  './js/sync/simple/repository.js',
  './js/sync/simple/runtime.js',
  './js/sync/simple/reta-final.js',
  './js/sync/simple/reta-final-plan-command.js',
  './js/sync/simple/session.js',
  './js/sync/simple/status.js',
  './js/sync/simple/status-snapshot.js',
  './js/utils.js',
  './js/ui-state.js',
  './js/views.js',
  './js/ui/actions/config.js',
  './js/ui/actions/dispatcher.js',
  './js/ui/actions/editais.js',
  './js/ui/actions/eventos.js',
  './js/ui/actions/habitos.js',
  './js/ui/actions/index.js',
  './js/ui/actions/modais.js',
  './js/ui/actions/navegacao.js',
  './js/ui/actions/planejamento.js',
  './js/ui/actions/reta-final.js',
  './js/ui/actions/reta-final-conflicts.js',
  './js/ui/actions/reta-final-editor.js',
  './js/ui/actions/reta-final-apply.js',
  './js/ui/actions/reta-final-checkpoints.js',
  './js/ui/actions/reta-final-history-ui.js',
  './js/ui/actions/revisoes.js',
  './js/ui/dialog.js',
  './js/ui/dom.js',
  './js/ui/event-modals.js',
  './js/ui/search.js',
  './js/views/home-view.js',
  './js/views/med-view.js',
  './js/views/historico-view.js',
  './js/views/editais-crud.js',
  './js/views/editais/shared-state.js',
  './js/views/editais/delete-operations.js',
  './js/views/editais/disc-crud.js',
  './js/views/editais/disc-manager.js',
  './js/views/editais/inline-editing.js',
  './js/views/editais/aula-operations.js',
  './js/views/editais-view.js',
  './js/views/editais-anteriores-view.js',
  './js/views/banca-view.js',
  './js/views/dashboard-view.js',
  './js/views/calendar-view.js',
  './js/views/calendar/calendar-state.js',
  './js/views/calendar/calendar-events.js',
  './js/views/calendar/calendar-day-panel.js',
  './js/views/config-view.js',
  './js/views/config/backup-settings.js',
  './js/views/config/data-management.js',
  './js/views/config/theme-settings.js',
  './js/views/config/sync-center.js',
  './js/views/config/sync-dialogs.js',
  './js/views/habitos-view.js',
  './js/views/ciclo-view.js',
  './js/views/reta-final-associar.js',
  './js/views/reta-final-conflicts.js',
  './js/views/reta-final-import.js',
  './js/views/reta-final-detail.js',
  './js/views/reta-final-editor-form.js',
  './js/views/reta-final-planner.js',
  './js/views/reta-final-bulk-actions.js',
  './js/views/reta-final-apply-preview.js',
  './js/views/reta-final-checkpoints.js',
  './js/views/reta-final-history-ui.js',
  './js/views/edital-import.js',
  './js/views/reta-final-view.js',
  './js/views/pontos-fracos-view.js',
  './js/views/revisao-view.js',
  './js/views/skeleton-view.js',
  './js/views/state/disc-manager-state.js',
  './vendor/chart.umd.min.js',
  './vendor/firebase-client.bundle.js',
  './assets/icons/icon-192.svg',
  './assets/icons/icon-512.svg',
  './assets/icons/icon-maskable-512.svg',
  './manifest.json',
];

// Append version query string to cacheable assets (skip root path)
const ASSETS = ASSET_PATHS.map((p) =>
  p.includes('.') && p !== './' ? `${p}?v=${APP_VERSION}` : p
);

function isShellAssetRequest(url) {
  return (
    url.origin === location.origin &&
    (url.pathname === '/' ||
      url.pathname.endsWith('/') ||
      url.pathname.endsWith('.html') ||
      url.pathname.endsWith('.js') ||
      url.pathname.endsWith('.css'))
  );
}

async function matchCachedAsset(cache, request) {
  const exact = await cache.match(request);
  if (exact) return exact;
  const unversioned = await cache.match(request, { ignoreSearch: true });
  if (unversioned) return unversioned;
  if (typeof cache.keys !== 'function') return undefined;
  const target = new URL(request.url);
  for (const key of await cache.keys()) {
    let candidate;
    try {
      candidate = new URL(key.url);
    } catch {
      continue;
    }
    if (candidate.origin === target.origin && candidate.pathname === target.pathname) {
      const match = await cache.match(key);
      if (match) return match;
    }
  }
  return undefined;
}

// Install Event
self.addEventListener('install', (evt) => {
  evt.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('SW: Caching App Shell');
      return cache.addAll(ASSETS.map(path => new Request(new URL(path, self.location.href), {
        cache: 'reload',
      })));
    })
  );
  self.skipWaiting();
});

// Activate Event (Delete old caches)
self.addEventListener('activate', (evt) => {
  evt.waitUntil(
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key.startsWith('estudo-organizado-v') && key !== CACHE_NAME)
      .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Allow the page to promote a waiting SW immediately.
// Validates origin to prevent malicious activation
self.addEventListener('message', (evt) => {
  // Validar origem da mensagem
  if (evt.origin !== self.origin) {
    console.warn('[SW] Mensagem rejeitada de origem não confiável:', evt.origin);
    return;
  }

  if (evt?.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Cache strategies by destination type
function networkFirst(request) {
  return fetch(request)
    .then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(request, clone))
          .catch(() => {});
      }
      return res;
    });
}

function staleWhileRevalidate(request) {
  return caches.open(CACHE_NAME).then((cache) => {
    // Frozen ES imports may request a path under an older query version than the PWA precache.
    const cachedPromise = cache.match(request).then((cached) =>
      cached || cache.match(request, { ignoreSearch: true })
    );
    const fetchPromise = fetch(request)
      .then((res) => {
        if (res.ok) cache.put(request, res.clone());
        return res;
      })
      .catch(() => cachedPromise);

    return cachedPromise.then((cached) => cached || fetchPromise);
  });
}

function cacheFirst(request) {
  return caches.open(CACHE_NAME).then(async (cache) => {
    const cached = await matchCachedAsset(cache, request);
    if (cached) return cached;
    return fetch(request).then((res) => {
      if (res.ok) {
        const clone = res.clone();
        cache.put(request, clone).catch(() => {});
      }
      return res;
    });
  });
}

function assetCachePolicy(request) {
  if (request.mode === 'navigate' || request.destination === 'document') return 'navigation';
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return 'passthrough';
  const currentVersion = url.searchParams.get('v') === APP_VERSION;
  const listedPath = ASSETS.some((asset) => {
    const listed = new URL(asset, self.location.href);
    return listed.pathname === url.pathname;
  });
  const listedCurrentAsset = ASSETS.some((asset) => {
    const listed = new URL(asset, self.location.href);
    return listed.pathname === url.pathname && currentVersion;
  });
  if (listedCurrentAsset || (listedPath && !url.search)) return 'immutable';
  if (/\.(?:m?js|css)$/i.test(url.pathname)) return 'revalidate';
  return 'passthrough';
}

function revalidateWithCache(request) {
  return caches.open(CACHE_NAME).then(async (cache) => {
    const cached = await matchCachedAsset(cache, request);
    try {
      const response = await fetch(new Request(request, { cache: 'no-cache' }));
      if (response.ok) cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  });
}

// Fetch Event — route by asset type
self.addEventListener('fetch', (evt) => {
  if (evt.request.method !== 'GET') return;

  const url = new URL(evt.request.url);
  if (url.origin !== location.origin) return;

  // Rotas reservadas do Firebase (/__/auth/*, /__/firebase/*) sao servidas pelo
  // proxy do Worker e nunca podem passar pelo cache nem pelo fallback offline —
  // caso contrario o retorno do login receberia o index.html. Ver issue #99.
  if (url.pathname.startsWith('/__/')) return;

  const dest = evt.request.destination;

  // Documents: network-first for fresh content
  if (dest === 'document' || evt.request.mode === 'navigate') {
    const request = isShellAssetRequest(url)
      ? new Request(evt.request, { cache: 'no-store' })
      : evt.request;

    evt.respondWith((async () => {
      try {
        return await networkFirst(request);
      } catch {
        const cache = await caches.open(CACHE_NAME);
        // Cloudflare redirects /index.html to /. A redirected cached response
        // cannot satisfy a navigation whose redirect mode is manual.
        for (const key of ['./', request, `./index.html?v=${APP_VERSION}`]) {
          const cached = await cache.match(key);
          if (cached && !cached.redirected) return cached;
        }
        return self.Response.error();
      }
    })());
    return;
  }

  // Scripts and styles: immutable only when the current release manifest
  // proves identity; unknown and legacy query suffixes revalidate.
  if (dest === 'script' || dest === 'style' || isShellAssetRequest(url)) {
    const policy = assetCachePolicy(evt.request);
    evt.respondWith(policy === 'immutable'
      ? cacheFirst(evt.request)
      : revalidateWithCache(evt.request));
    return;
  }

  // Images and other assets: cache-first
  evt.respondWith(cacheFirst(evt.request));
});
