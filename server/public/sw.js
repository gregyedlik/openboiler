// Push-only service worker: never cache telemetry or intercept page requests.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const scope = new URL(self.registration.scope);
  const url = new URL('alarms.html', scope);
  const title = typeof payload.title === 'string' ? payload.title.slice(0,100) : 'Boiler update';
  let body = typeof payload.body === 'string' ? payload.body.slice(0,500) : 'Open the app to check the latest reported state.';
  if (Number.isSafeInteger(payload.receivedAt) && payload.receivedAt > 0 && payload.receivedAt < 1e11) {
    body += ' Reported ' + new Date(payload.receivedAt * 1000).toLocaleTimeString('en-GB', {timeZone:'Europe/Budapest'}) + ' (Budapest).';
  }
  event.waitUntil(self.registration.showNotification(title, {
    body, tag: typeof payload.tag === 'string' ? payload.tag.slice(0,128) : 'defro-update',
    icon: new URL('icon-192.png',scope).href, badge: new URL('icon-192.png',scope).href,
    data: { url: url.href }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  // Includes notifications delivered before the shared-history update.
  const target = new URL('alarms.html',self.registration.scope);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const client = windows.find(c => c.url.startsWith(self.registration.scope));
    if (client) {
      try { const navigated = await client.navigate(target.href); if (navigated) return await navigated.focus(); } catch {}
    }
    return self.clients.openWindow(target.href);
  })());
});
