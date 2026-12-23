const CACHE_NAME = 'magpie-v0.15.0';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './oklab.js',
  './cutter.js',
  './taste.js',
  './storage.js',
  './cloud.js',
  './flight.js',
  './nest.js',
  './wings.js',
  './bird/three.min.js',
  './bird/model.js',
  './bird/magpie3d.js',
  './nestbird.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/magpie-perched.svg',
  './icons/magpie-key.svg',
  './icons/magpie-swoop.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('magpie-v') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
