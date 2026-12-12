// Service worker: shows stop alerts pushed by the server.
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
async function sha1id(ep) {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(ep));
  return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let m = { title: 'Are We There Yet?', body: 'Train update. Open the app to see where they are.' };
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) { const r = await fetch('/api/push/latest?id=' + await sha1id(sub.endpoint), { cache: 'no-store' }); if (r.ok) m = await r.json(); }
    } catch (err) {}
    await self.registration.showNotification(m.title, { body: m.body, icon: '/art/icon-192.png', badge: '/art/favicon-32.png', tag: 'wtty' + Date.now() });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('/')));
});
