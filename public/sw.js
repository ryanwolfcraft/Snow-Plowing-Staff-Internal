const CACHE = 'plow-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.add('/'))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => { // network-first for the page shell so the app still opens offline
  if (e.request.method === 'GET' && e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('/')));
});
self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : { title: 'Plow Dashboard', body: 'You have a new update' };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' }, vibrate: [200, 100, 200] }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.length ? l[0].focus() : clients.openWindow(e.notification.data.url || '/')));
});
