// Service worker for the installed app. The page is network-first (always fresh when
// online, cached copy when offline). Calls to Google (the data) are never cached.
const CACHE = 'hp-app-__VERSION__';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

// The server's address (config.js is written for the page, so give it a "window").
try { self.window = self; importScripts('config.js'); } catch (e) { /* offline at install: fallback text */ }

// Reminders arrive as empty push messages; the phone then asks the server what is still to
// fill for its CP (everything in one notification). No answer -> a general reminder.
async function reminderText() {
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub && self.HP_API_URL) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(self.HP_API_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'pushText', payload: { endpoint: sub.endpoint } }),
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const j = await res.json();
      if (j && j.ok && j.data && j.data.title) return j.data;
    }
  } catch (e) { /* use the general text */ }
  return { title: 'HP App', body: 'Some of your scouts are not filled yet. Tap to fill.' };
}

self.addEventListener('push', (event) => {
  event.waitUntil(reminderText().then((t) => self.registration.showNotification(t.title, {
    body: t.body,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: 'hp-reminder',
    renotify: true,
    data: { url: './?tab=home' },
  })));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || './', self.location.href).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    const open = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (open) return open.focus().then((w) => (w && w.navigate ? w.navigate(url) : w));
    return self.clients.openWindow(url);
  }));
});

// Fresh copy when the network answers fast; otherwise the saved copy right away (the fresh
// one still lands in the cache for next time). So a slow connection never delays the opening.
const FAST_MS = 1200;
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const network = fetch(req).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  event.waitUntil(network.then(() => {}, () => {}));
  const saved = () => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : null));
  event.respondWith(new Promise((resolve) => {
    let done = false;
    const give = (res) => { if (!done && res) { done = true; resolve(res); } };
    const timer = setTimeout(() => saved().then(give), FAST_MS);
    network.then((res) => { clearTimeout(timer); give(res); })
      .catch(() => { clearTimeout(timer); saved().then((hit) => { give(hit); if (!done) { done = true; resolve(Response.error()); } }); });
    // Slow network and nothing saved: the network answer above is still used when it comes.
  }));
});
