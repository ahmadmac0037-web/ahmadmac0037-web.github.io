/*
 * Zaurvima service worker — installable web app shell.
 *
 * Owner order (2026-12-12): people download/use Zaurvima from the web
 * (Chrome on desktop + mobile) until store release. This worker makes
 * the Expo web export installable and fast on repeat visits.
 *
 * MONEY RULE (hard): this worker NEVER caches API / account / wallet
 * data. Anything cross-origin (Supabase, Agora, payment or CDN hosts)
 * and anything non-GET goes straight to the network, untouched. Only
 * same-origin static shell files (HTML shell, hashed JS bundle, icons,
 * images/fonts the app itself ships) are cached, so a balance, coin
 * count or order state can never be served stale from here. Offline,
 * the app shell opens and says honestly that live data needs internet
 * (see offline.html) instead of showing old numbers.
 *
 * scripts/build-web-pwa.mjs stamps __BUILD_ID__ and __PRECACHE_JSON__
 * into the dist copy on every build, so each deploy gets a fresh
 * cache and old caches are purged on activate. A plain
 * `expo export -p web` (unstamped) still works: it falls back to a
 * minimal precache list below.
 */
'use strict';

var BUILD_ID = '1fa49367a546';
var PRECACHE_JSON = '["./","./offline.html","./manifest.webmanifest","./icons/icon-192.png","./icons/icon-512.png","./icons/icon-maskable-512.png","./icons/apple-touch-icon.png","./expo/static/js/web/index-bf8c4613673616399c07f78ad56f4852.js","./expo/static/js/web/index-dc0f55b757e5e28a1c71ad796d0d6dc3.js","./favicon.ico"]';

var SHELL_CACHE = 'zaurvima-shell-' + BUILD_ID;
var RUNTIME_CACHE = 'zaurvima-runtime-' + BUILD_ID;

/* Files precached at install so the installed app opens offline.
 * The build script replaces this with the real shell list (index,
 * hashed JS bundle, manifest, icons, offline page). */
var PRECACHE = ['./', './offline.html', './manifest.webmanifest'];
try {
  var stamped = JSON.parse(PRECACHE_JSON);
  if (Array.isArray(stamped) && stamped.length > 0) PRECACHE = stamped;
} catch (e) {
  /* unstamped plain export — keep the fallback list */
}

/* Runtime-cache size guard: ride/gift films are big; caching a 30 MB
 * film would eat the user's storage quota and can get the whole
 * cache evicted. Anything larger is streamed from network each time. */
var MAX_RUNTIME_CACHE_BYTES = 25 * 1024 * 1024;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(function (cache) {
        /* addAll is all-or-nothing; add one by one so a single
         * missing optional file never blocks installation. */
        return Promise.all(
          PRECACHE.map(function (url) {
            return cache.add(url).catch(function () {
              /* optional shell file missing — app still installs */
            });
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              /* Only our own caches: on a shared origin (e.g. a
               * *.github.io user site) other apps' caches are not
               * ours to delete. */
              return (
                key.indexOf('zaurvima-') === 0 &&
                key !== SHELL_CACHE &&
                key !== RUNTIME_CACHE
              );
            })
            .map(function (key) {
              return caches.delete(key);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

/* The page can ask a waiting worker to take over immediately. */
self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isCacheableStatic(url) {
  /* Films (ride/gift animations) are never runtime-cached: they
   * are megabytes each, unbounded in count, and caching them eats
   * the storage quota until the whole shell cache is evicted.
   * They stream from the network; offline they simply do not play. */
  if (/\.(?:mp4|webm|mov|m4v)$/i.test(url.pathname)) return false;
  if (url.pathname.indexOf('/films/') !== -1) return false;
  if (url.pathname.indexOf('/previews/') !== -1) return false;
  /* Same-origin files the app itself ships. Hashed bundle + asset
   * paths are immutable per build; icons/manifest are versioned by
   * the cache name. Everything else same-origin (any future /api/
   * route, auth callbacks, webhooks) is NOT cached. */
  var path = url.pathname;
  if (path.indexOf('/expo/') !== -1) return true;
  if (path.indexOf('/expo/static/') !== -1) return true;
  if (path.indexOf('/assets/') !== -1) return true;
  if (path.indexOf('/icons/') !== -1) return true;
  return /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|mp3|wav)$/i.test(path);
}

self.addEventListener('fetch', function (event) {
  var request = event.request;

  /* Writes (recharge, withdraw, gifts, messages…) — network only. */
  if (request.method !== 'GET') return;

  var url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  /* Cross-origin = backend / live / payment / CDN. Network only,
   * never cached — this is the no-stale-money-data guarantee. */
  if (url.origin !== self.location.origin) return;

  /* Range requests (video/audio seeking) must stream; a cached
   * partial response would corrupt playback. */
  if (request.headers.has('range')) return;

  /* Page navigations: network-first so a new deploy is picked up
   * immediately; offline falls back to the cached shell, then to
   * the honest offline page. */
  if (request.mode === 'navigate') {
    var scopePath = new URL(self.registration.scope).pathname;
    var isShellPath =
      url.pathname === scopePath || url.pathname === scopePath + 'index.html';
    var isSpaRoute = !/\.html$/i.test(url.pathname);
    event.respondWith(
      fetch(request)
        .then(function (response) {
          /* Only a successful shell response may become the offline
           * shell. Caching any navigation (a 404 fallback, the
           * privacy page) as './' would make the installed app open
           * on that page offline. */
          if (response && response.ok && isShellPath) {
            var copy = response.clone();
            caches.open(SHELL_CACHE).then(function (cache) {
              cache.put('./', copy).catch(function () {});
            });
          }
          return response;
        })
        .catch(function () {
          if (isShellPath || isSpaRoute) {
            return caches.match('./').then(function (cached) {
              return cached || caches.match('./offline.html');
            });
          }
          return caches.match('./offline.html');
        })
    );
    return;
  }

  /* Static shell/asset files: cache-first (hashed names make this
   * safe), filling the runtime cache on first fetch. */
  if (isCacheableStatic(url)) {
    event.respondWith(
      caches.match(request).then(function (cached) {
        if (cached) return cached;
        return fetch(request).then(function (response) {
          if (response && response.status === 200) {
            var length = Number(response.headers.get('content-length') || 0);
            /* Unknown length = do not cache: a chunked film with no
             * content-length previously bypassed the size guard. */
            if (length > 0 && length <= MAX_RUNTIME_CACHE_BYTES) {
              var copy = response.clone();
              caches.open(RUNTIME_CACHE).then(function (cache) {
                cache.put(request, copy).catch(function () {
                  /* quota full etc. — serving still succeeded */
                });
              });
            }
          }
          return response;
        });
      })
    );
    return;
  }

  /* Everything else same-origin: straight to network, no caching. */
});
