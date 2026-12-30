/* kk-Ai ExamBoost service worker; its scope is / for standalone or /examboost-app/ when embedded. */
const BASE = new URL(".", self.location.href).pathname;
const CACHE = "examboost-v13-" + BASE.replace(/[^a-z0-9]+/gi, "-");
const CORE = [
  BASE,
  BASE + "index.html",
  BASE + "manifest.json",
  BASE + "static/style.css",
  BASE + "static/docx.js",
  BASE + "static/app.js",
  BASE + "static/icon.svg",
  BASE + "static/icon-maskable.svg",
  BASE + "static/icon-192.png",
  BASE + "static/icon-512.png",
  BASE + "static/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("examboost-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Never cache user-specific or mutable API responses.
  if (
    url.pathname.startsWith("/examboost-data/") ||
    url.pathname.startsWith("/examboost-legacy-api/") ||
    url.pathname.startsWith("/examboost-bank/") ||
    url.pathname.startsWith("/examboost-k12/")
  ) return;
  if (!url.pathname.startsWith(BASE)) return;

  if (request.mode === "navigate" || url.pathname === BASE || url.pathname.endsWith(".html")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(BASE + "index.html", response.clone())).catch(() => {});
          return response;
        })
        .catch(() => caches.match(BASE + "index.html").then((response) => response || caches.match(BASE)))
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone())).catch(() => {});
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
