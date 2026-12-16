const cacheName = "vanraksha-apps-7";
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      const page = await fetch("/", { cache: "reload" });
      const html = await page.clone().text();
      await cache.addAll(
        [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
          (match) => match[1],
        ),
      );
      await cache.put("/", page);
      await cache.addAll(["/civilian/", "/officer/"]);
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (["/", "/civilian/", "/officer/"].includes(url.pathname))
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.open(cacheName).then((cache) => cache.match(url.pathname)),
      ),
    );
  else if (url.pathname.startsWith("/assets/"))
    e.respondWith(
      caches
        .match(e.request, { ignoreVary: true })
        .then((response) => response || fetch(e.request)),
    );
});
