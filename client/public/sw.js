// Service worker: offline app shell + push notifications (calls ring while the app is closed).
// API calls and the realtime socket always go to the network.
const CACHE = 'movie-time-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './icon.svg', './manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  if (request.mode === 'navigate') {
    // Network first so updates arrive; cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }

  // Hashed build assets: cache first.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request).then((res) => {
          if (res.ok && url.pathname.includes('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        }),
    ),
  );
});

// ---------------------------------------------------------------- push

const asset = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data && event.data.text() };
  }
  const icon = asset('icon-192.png');
  const base = { body: data.body || '', tag: data.tag || 'movie-time', icon, badge: icon, data };

  let options;
  if (data.type === 'call') {
    // Ringing: stays on screen until answered/declined, buzzes, and offers both buttons.
    options = {
      ...base,
      renotify: true,
      requireInteraction: true,
      vibrate: [800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800],
      actions: [
        { action: 'answer', title: 'Answer' },
        { action: 'decline', title: 'Decline' },
      ],
    };
  } else if (data.type === 'missed') {
    options = { ...base, renotify: false }; // same tag: replaces the ringing notification
  } else {
    options = { ...base, renotify: true };
  }
  // Every push must show a notification (browsers revoke push for silent ones).
  event.waitUntil(self.registration.showNotification(data.title || 'Movie Time', options));
});

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  event.notification.close();

  if (event.action === 'decline' && data.type === 'call') {
    event.waitUntil(
      fetch(asset(`api/calls/${encodeURIComponent(data.chatId)}/decline`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: data.declineToken }),
      }).catch(() => {}),
    );
    return;
  }

  const answer = event.action === 'answer' && data.type === 'call';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === location.origin);
      if (open) {
        await open.focus();
        open.postMessage({ type: 'open-chat', chatId: data.chatId, answer });
        return;
      }
      const params = new URLSearchParams();
      if (data.chatId) params.set('chat', data.chatId);
      if (answer) params.set('answer', '1');
      await self.clients.openWindow(asset(`./?${params}`));
    })(),
  );
});
