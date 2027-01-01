const CACHE_NAME = "aegis-budget-shell-v3";
const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./js/app.js",
  "./js/api.js",
  "./js/charts.js",
  "./js/state.js",
  "./js/storage.js",
  "./js/ui-modals.js",
  "./js/utils.js",
  "./js/views.js",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.min.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  // Never intercept POSTs, Apps Script API calls, or dynamic snapshot requests
  if (
    event.request.method !== "GET" ||
    reqUrl.hostname.includes("script.google.com") ||
    reqUrl.hostname.includes("script.googleusercontent.com") ||
    reqUrl.pathname.endsWith("/snapshot.json")
  ) {
    return;
  }

  // Strip query string for app shell matches so cache entries never bloat
  event.respondWith(
    caches.match(event.request, { ignoreSearch: reqUrl.origin === self.location.origin }).then((cachedResponse) => {
      const networkFetch = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && reqUrl.origin === self.location.origin) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(reqUrl.pathname, clone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || networkFetch;
    })
  );
});
