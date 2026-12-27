/* Zaurvima moved to https://zaurvima.pages.dev/app/
 * Kill-switch service worker for the old GitHub Pages origin:
 * clears every cache, unregisters itself, and sends open pages
 * to the new official web app (query string / invite code kept).
 * Never caches anything. */
'use strict';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (key) { return caches.delete(key); }));
      })
      .then(function () { return self.registration.unregister(); })
      .then(function () { return self.clients.matchAll({ type: 'window' }); })
      .then(function (clients) {
        clients.forEach(function (client) {
          var suffix = '';
          try {
            var old = new URL(client.url);
            suffix = old.search + old.hash;
          } catch (e) { /* keep plain target */ }
          client.navigate('https://zaurvima.pages.dev/app/' + suffix);
        });
      })
  );
});

/* No fetch handler: every request goes straight to the network,
 * so the redirect page is always the fresh one. */
