// Service worker minimo: rende l'app installabile e apribile anche con rete lenta.
// Le API (/api/...) vanno sempre in rete: i conti non si leggono mai dalla cache.
const CACHE = "stampante3d-v36";
const SHELL = ["/", "/manifest.webmanifest", "/icone/icona-192.png?v=2", "/font/inter-latin-400-normal.woff2", "/font/space-grotesk-latin-700-normal.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  // prima la rete (così gli aggiornamenti arrivano subito), poi la cache
  e.respondWith(
    fetch(e.request, { cache: "no-store" }).then((r) => {   // mai la cache HTTP: sempre la versione sul NAS
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match("/")))
  );
});
