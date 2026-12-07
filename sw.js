/**
 * 진주장례식장 업무공유 Service Worker
 * - PWA 앱 설치 및 오프라인 앱 셸 캐시
 * - 백그라운드 Web Push 수신 (앱이 완전히 닫혀 있어도 OS 알림·소리·진동 표시)
 */

const CACHE_NAME = 'jinju-pwa-v16';
const APP_SHELL_URLS = [
  './',
  './index.html',
  './apk.html',
  './manifest.webmanifest',
  './src/styles.css',
  './src/main.js',
  './src/components/modals.js',
  './src/components/views.js',
  './src/storage/adapter.js',
  './src/utils/auth.js',
  './src/utils/date.js',
  './src/utils/dom.js',
  './src/utils/funeralStatus.js',
  './src/utils/notifications.js',
  './src/utils/seed.js',
  './src/utils/taskLogic.js',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-512.png',
  './assets/apple-touch-icon.png',
  './assets/icon.svg',
  './assets/jinju-logo.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        APP_SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Network-first bypassing HTTP cache (GitHub Pages 10m max-age) so mobile updates apply immediately
  event.respondWith(
    fetch(req.url, { cache: 'no-cache', credentials: req.credentials })
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => undefined);
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const fallback = await caches.match('./index.html');
          if (fallback) return fallback;
        }
        return Response.error();
      })
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: '진주장례식장 업무공유',
    body: '새 알림이 도착했습니다.',
    taskId: '',
    tag: `jinju-push-${Date.now()}`,
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    }
  } catch {
    try {
      if (event.data) {
        payload.body = event.data.text() || payload.body;
      }
    } catch {
      // ignore
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || '진주장례식장 업무공유', {
      body: payload.body || '',
      icon: './assets/icon-192.png',
      badge: './assets/icon-192.png',
      tag: payload.tag || `jinju-push-${Date.now()}`,
      renotify: true,
      silent: false,
      vibrate: [200, 100, 200],
      data: { taskId: payload.taskId || '' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const taskId = event.notification?.data?.taskId || '';
  const targetUrl = taskId ? `./?taskId=${encodeURIComponent(taskId)}` : './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if (taskId && typeof client.postMessage === 'function') {
            client.postMessage({ type: 'OPEN_TASK', taskId });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
