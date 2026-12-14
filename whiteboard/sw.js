// Keeps a copy of the page so it opens offline. The network is always tried first,
// so a new version shows as soon as it is published.
const CACHE = 'whiteboard-1';

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  const ours = url.origin === location.origin || url.hostname === 'www.gstatic.com';
  if (request.method !== 'GET' || !ours) return;
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then(cache => cache.put(request, copy)));
        }
        return response;
      })
      .catch(() => caches.match(request).then(hit => hit ?? Response.error())));
});
