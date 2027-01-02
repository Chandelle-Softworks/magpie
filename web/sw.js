const CACHE_NAME = 'magpie-v0.24.2';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './fonts/dm-sans.woff2',
  './oklab.js',
  './cutter.js',
  './hoard.js',
  './taste.js',
  './storage.js',
  './cloud.js',
  './flight.js',
  './nest.js',
  './wings.js',
  './bird/three.min.js',
  './bird/body.js',
  './bird/model.js',
  './bird/magpie3d.js',
  './nestbird.js',
  './nest3d.js',
  './depth.js',
  './sounds.js',
  './sounds/call-1.wav',
  './sounds/call-2.wav',
  './sounds/call-3.wav',
  './sounds/call-4.wav',
  './sounds/takeoff-1.wav',
  './sounds/beat-1.wav',
  './sounds/beat-2.wav',
  './sounds/beat-3.wav',
  './sounds/rustle-1.wav',
  './sounds/rustle-2.wav',
  './sounds/rustle-3.wav',
  './sounds/twig-1.wav',
  './sounds/twig-2.wav',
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
