/* Baggar Caddie's Golf service worker */
var VERSION = 'bcg-v3';
var SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'math.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'data/diamond-mountain.json', 'data/elevation-seed.json'];
/* Public-domain USGS imagery (USDA NAIP / The National Map) only. */
var IMAGERY_HOSTS = ['basemap.nationalmap.gov', 'imagery.nationalmap.gov'];
var IMG_CACHE = 'bcg-imagery-v1', IMG_MAX = 400;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION && k !== IMG_CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function trim(cache) {
  cache.keys().then(function (keys) { if (keys.length > IMG_MAX) for (var i = 0; i < keys.length - IMG_MAX; i++) cache.delete(keys[i]); });
}
self.addEventListener('fetch', function (e) {
  var req = e.request; if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (IMAGERY_HOSTS.indexOf(url.hostname) >= 0) {
    e.respondWith(caches.open(IMG_CACHE).then(function (cache) {
      return cache.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && (res.ok || res.type === 'opaque')) { cache.put(req, res.clone()); trim(cache); }
          return res;
        });
      });
    }).catch(function () { return new Response('', { status: 504 }); }));
    return;
  }
  if (url.origin !== self.location.origin) return; /* EPQS etc: network only; app caches elevation itself */
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(function (res) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put('index.html', copy); }); return res; })
      .catch(function () { return caches.match('index.html'); }));
    return;
  }
  /* app shell + course data: cache first, refresh in background */
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
    var net = fetch(req).then(function (res) { if (res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(req, copy); }); } return res; }).catch(function () { return hit; });
    return hit || net;
  }));
});
