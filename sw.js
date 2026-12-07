const CACHE_NAME = "aegis-budget-shell-v2";
const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.min.js"
];

// Install: Pre-cache the app shell and Chart.js so offline startup is instant
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

// Activate: Clean up outdated shell caches when version bumps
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

// Fetch: Network-first for Apps Script API; Stale-While-Revalidate for app shell assets
self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  // Never intercept Google Apps Script API calls or POST requests
  if (
    event.request.method !== "GET" ||
    reqUrl.hostname.includes("script.google.com") ||
    reqUrl.hostname.includes("script.googleusercontent.com")
  ) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const networkFetch = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || networkFetch;
    })
  );
}); 
