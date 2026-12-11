const CACHE_NAME = 'foodlog-shell-v28';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './config.js', './offline.js', './icons/icon-192.png', './icons/icon-512.png'];
const SUPABASE_SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    try { await cache.add(new Request(SUPABASE_SDK, { mode: 'cors', credentials: 'omit' })); }
    catch (error) { console.warn('Le client Supabase sera mis en cache à sa prochaine ouverture en ligne.', error); }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('foodlog-shell-') && key !== CACHE_NAME).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  const sdkRequest = url.origin === 'https://cdn.jsdelivr.net' && url.pathname.startsWith('/npm/@supabase/supabase-js@2');
  const signedPhoto = url.pathname.includes('/storage/v1/object/sign/foodlog-photos/');
  if (!sameOrigin && !sdkRequest && !signedPhoto) return;

  const networkFirst = sameOrigin && (request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/config.js') || url.pathname.endsWith('/offline.js') || url.pathname.endsWith('/sw.js'));
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (!networkFirst && !sdkRequest && !signedPhoto) {
      const cached = await cache.match(request);
      if (cached) return cached;
    }
    try {
      const response = await fetch(request);
      if (response && response.ok && response.type !== 'opaque') {
        await cache.put(request, response.clone());
        return response;
      }
      const cached = await cache.match(request);
      return cached || response;
    } catch (error) {
      const cached = await cache.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      throw error;
    }
  })());
});

