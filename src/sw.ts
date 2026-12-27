/**
 * @file sw.ts
 * HAMBAK TECH & SERVICES — Version-Aware Workbox Service Worker
 *
 * Key guarantees:
 * 1. Consistent cache namespace (`hambak-*-v2`) with automatic cleanup of legacy `workbox-*` & obsolete `hambak-*` caches.
 * 2. HTML navigations use NetworkFirst (3.5s timeout) falling back to precached `/index.html` then `/offline.html`
 *    so returning users & installed PWAs NEVER stay trapped on outdated HTML pointing to stale JS/CSS hashes.
 * 3. Never caches `/api/*`, `/uploads/*`, `/downloads/*`, or `.apk` payloads (`NetworkOnly`).
 * 4. Validates asset MIME types before caching `/assets/*` so HTML fallback responses never poison asset caches.
 */

import { setCacheNameDetails } from 'workbox-core';
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from 'workbox-precaching';
import { registerRoute, setCatchHandler } from 'workbox-routing';
import { NetworkFirst, NetworkOnly, CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';

declare const __HAMBAK_BUILD_VERSION__: string;

interface SWPrecacheEntry {
  url: string;
  revision?: string | null;
}

interface SWGlobal {
  __WB_MANIFEST: Array<SWPrecacheEntry | string>;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
  };
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

const sw = self as unknown as SWGlobal;
const BUILD_VERSION = typeof __HAMBAK_BUILD_VERSION__ !== 'undefined' ? __HAMBAK_BUILD_VERSION__ : '1.0.2';
const CACHE_PAGES = 'hambak-pages-v3';
const CACHE_ASSETS = 'hambak-assets-v3';
const CACHE_MEDIA = 'hambak-media-v3';
const CACHE_FONTS_CSS = 'hambak-fonts-css-v3';
const CACHE_FONTS_BIN = 'hambak-fonts-webfonts-v3';

setCacheNameDetails({
  prefix: 'hambak',
  suffix: 'v3',
  precache: 'precache',
  runtime: 'runtime',
});

// Precache lightweight shell assets (index.html, offline.html, manifest, core icons & entry assets)
precacheAndRoute((self as unknown as SWGlobal).__WB_MANIFEST || []);
cleanupOutdatedCaches();

// Safe activation: clean obsolete HAMBAK/Workbox v1 & v2 caches without touching unrelated browser storage
sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

sw.addEventListener('activate', (event: any) => {
  const activeNames = new Set([
    'hambak-precache-v3',
    CACHE_PAGES,
    CACHE_ASSETS,
    CACHE_MEDIA,
    CACHE_FONTS_CSS,
    CACHE_FONTS_BIN,
  ]);
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.map((key) => {
            if (activeNames.has(key)) return Promise.resolve(false);
            // Purge legacy Workbox/HAMBAK caches while leaving unrelated third-party/user caches untouched
            if (/^(workbox-precache|workbox-runtime|hambak-|google-fonts-)/i.test(key)) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          })
        );
      } catch {
        // Ignore cleanup errors
      }
      await sw.clients.claim();
    })()
  );
});

// Controlled messaging for diagnostics & manual repair
sw.addEventListener('message', (event: any) => {
  const data = event?.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
    return;
  }
  if (data.type === 'GET_VERSION') {
    const replyPort = event.ports && event.ports[0];
    const payload = {
      type: 'SW_VERSION',
      buildVersion: BUILD_VERSION,
      cachePrefix: 'hambak-v3',
    };
    if (replyPort && typeof replyPort.postMessage === 'function') {
      replyPort.postMessage(payload);
    } else if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(payload);
    }
    return;
  }
  if (data.type === 'CLEAR_APP_CACHES') {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter(k => /^(hambak-|workbox-|vite-pwa)/i.test(k))
            .map(k => caches.delete(k))
        );
      })()
    );
  }
});

// 1. SECURITY: Never cache private API, uploads, downloads, or APK installers
registerRoute(
  ({ url }) =>
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/uploads/') ||
    url.pathname.startsWith('/downloads/') ||
    /\.apk$/i.test(url.pathname),
  new NetworkOnly()
);

// 2. HTML Navigations: NetworkFirst (3.5s timeout) so fresh deployments apply immediately,
//    falling back cleanly to cached shell or offline.html when offline.
const navigationStrategy = new NetworkFirst({
  cacheName: CACHE_PAGES,
  networkTimeoutSeconds: 3.5,
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    {
      cacheWillUpdate: async ({ response }: { response: Response }) => {
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        return ct.includes('text/html') ? response : null;
      },
    },
  ],
});

registerRoute(
  ({ request, url }) =>
    request.mode === 'navigate' &&
    !url.pathname.startsWith('/api/') &&
    !url.pathname.startsWith('/uploads/') &&
    !url.pathname.startsWith('/downloads/') &&
    !url.pathname.startsWith('/assets/') &&
    !/\.apk$/i.test(url.pathname),
  async ({ event, request, url }) => {
    try {
      const response = await navigationStrategy.handle({ event, request });
      if (response && response.ok) {
        return response;
      }
    } catch {
      // Fall through to precached shell or offline fallback
    }
    const cachedIndex = await matchPrecache('/index.html');
    if (cachedIndex) return cachedIndex;
    const cachedOffline = await matchPrecache('/offline.html');
    if (cachedOffline) return cachedOffline;
    return Response.error();
  }
);

// 3. Content-Hashed Vite JS/CSS Assets: CacheFirst with MIME validation (never cache HTML 404s!)
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    url.pathname.startsWith('/assets/') &&
    (request.destination === 'script' ||
      request.destination === 'style' ||
      /\.(js|css|woff2?)$/i.test(url.pathname)),
  new CacheFirst({
    cacheName: CACHE_ASSETS,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      {
        cacheWillUpdate: async ({ request, response }: { request: Request; response: Response }) => {
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) return null;
          if (request.destination === 'script' && !ct.includes('javascript') && !ct.includes('ecmascript')) {
            return null;
          }
          if (request.destination === 'style' && !ct.includes('text/css')) {
            return null;
          }
          return response;
        },
      },
      new ExpirationPlugin({
        maxEntries: 120,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true,
      }),
    ],
  })
);

// 4. Static Images / Demo Media: StaleWhileRevalidate
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    (request.destination === 'image' || /\.(png|jpe?g|webp|svg|ico)$/i.test(url.pathname)),
  new StaleWhileRevalidate({
    cacheName: CACHE_MEDIA,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({
        maxEntries: 80,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true,
      }),
    ],
  })
);

// 5. Optional Google Fonts: never block offline/startup
registerRoute(
  ({ url }) => /^https:\/\/fonts\.googleapis\.com$/i.test(url.origin),
  new StaleWhileRevalidate({
    cacheName: CACHE_FONTS_CSS,
    plugins: [new CacheableResponsePlugin({ statuses: [0, 200] })],
  })
);

registerRoute(
  ({ url }) => /^https:\/\/fonts\.gstatic\.com$/i.test(url.origin),
  new CacheFirst({
    cacheName: CACHE_FONTS_BIN,
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 365 * 24 * 60 * 60,
      }),
    ],
  })
);

// Global fallback for navigation failures when offline
setCatchHandler(async ({ request }) => {
  if (request.destination === 'document' || request.mode === 'navigate') {
    const cachedIndex = await matchPrecache('/index.html');
    if (cachedIndex) return cachedIndex;
    const cachedOffline = await matchPrecache('/offline.html');
    if (cachedOffline) return cachedOffline;
  }
  return Response.error();
});

// ============================================================================
// Web Push Notifications (RFC 8291/8292 Background & Foreground Push Delivery)
// ============================================================================

sw.addEventListener('push', (event: any) => {
  let payload: Record<string, any> = {
    title: 'HAMBAK TECH',
    body: 'You have a new notification update.',
    category: 'general',
    url: '/dashboard/notifications',
    tag: `hambak-${Date.now()}`,
  };
  try {
    if (event?.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    }
  } catch {
    try {
      const txt = event?.data?.text?.();
      if (txt) payload.body = txt;
    } catch {
      // Ignore malformed push body
    }
  }

  const options: Record<string, any> = {
    body: String(payload.body || ''),
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: String(payload.tag || `hambak-${Date.now()}`),
    renotify: true,
    data: {
      url: String(payload.url || '/dashboard/notifications'),
      category: String(payload.category || 'general'),
      timestamp: payload.timestamp || Date.now(),
    },
  };

  const title = String(payload.title || 'HAMBAK TECH');
  const swSelf = self as any;
  event.waitUntil(
    Promise.all([
      swSelf.registration?.showNotification
        ? swSelf.registration.showNotification(title, options)
        : Promise.resolve(),
      (async () => {
        try {
          const allClients = await swSelf.clients.matchAll({
            type: 'window',
            includeUncontrolled: true,
          });
          for (const client of allClients) {
            client.postMessage({
              type: 'HAMBAK_PUSH_RECEIVED',
              payload: { title, ...options, ...payload },
            });
          }
        } catch {
          // Ignore client broadcast errors
        }
      })(),
    ])
  );
});

sw.addEventListener('notificationclick', (event: any) => {
  event.notification?.close();
  const targetUrl = String(event?.notification?.data?.url || '/dashboard/notifications');
  const swSelf = self as any;

  event.waitUntil(
    (async () => {
      try {
        const allClients = await swSelf.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of allClients) {
          if (typeof client.focus === 'function') {
            await client.focus();
            client.postMessage({
              type: 'HAMBAK_NOTIFICATION_CLICK',
              url: targetUrl,
            });
            return;
          }
        }
        if (typeof swSelf.clients?.openWindow === 'function') {
          await swSelf.clients.openWindow(targetUrl);
        }
      } catch {
        // Ignore window focus/open failures
      }
    })()
  );
});

