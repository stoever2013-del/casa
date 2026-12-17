/* sw.js - service worker minimo de la app Casa: guarda la app (no datos) para que abra aunque no haya internet.
   Primero la red (para que una version nueva llegue sola) y, si no hay, lo guardado. El relevo nunca se guarda. */
var VERSION = 'casa-b2b7cb038193';
var APP = ['./', 'index.html', 'app.css', 'cripto.js', 'mqtt.js', 'app.js', 'manrope.woff2', 'icono.svg', 'icono-192.png', 'icono-512.png', 'manifest.webmanifest'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(APP); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function (r) {
    if (r && r.ok) { var copia = r.clone(); caches.open(VERSION).then(function (c) { c.put(e.request, copia); }); }
    return r;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
  }));
});
