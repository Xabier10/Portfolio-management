// Service worker: app shell offline (cache-first) y red para todo lo demás.
const CACHE = 'pm-shell-v6';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/styles.css',
  'js/app.js',
  'js/store.js',
  'js/portfolio.js',
  'js/prices.js',
  'js/csv.js',
  'js/dates.js',
  'js/hist.js',
  'js/ledger.js',
  'js/tax-dk.js',
  'js/xirr.js',
  'js/sync.js',
  'js/importers.js',
  'js/ledger-file.js',
  'js/ui/format.js',
  'js/ui/charts.js',
  'js/ui/view-portfolio.js',
  'js/ui/view-dividends.js',
  'js/ui/view-tax.js',
  'js/ui/view-analysis.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Solo gestionamos el propio origen; las cotizaciones van siempre a red.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Stale-while-revalidate para el shell: rápido y se actualiza solo.
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('./')))
  );
});
