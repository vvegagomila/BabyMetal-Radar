// Service worker de BABYMETAL Radar: recibe los avisos y abre la app en el aviso pulsado
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'BABYMETAL Radar';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || 'Hay novedades. Toca para verlas.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: d.id || undefined,
    data: { url: d.id ? './#' + encodeURIComponent(d.id) : './' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); c.navigate(url); return; }
    }
    await self.clients.openWindow(url);
  })());
});
