// Menyimpan berkas aplikasi supaya halaman tetap bisa dibuka tanpa sinyal.
// Saat ada jaringan, versi terbaru dari server selalu didahulukan.
const CACHE = "megger-v10";
const BERKAS = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "logo-header.png", "favicon.ico", "favicon-32x32.png", "android-chrome-192x192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BERKAS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(k => Promise.all(k.filter(n => n.startsWith("megger-") && n !== CACHE).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const batas = new AbortController();
    const jam = setTimeout(() => batas.abort(), 5000); // sinyal lemah: jangan menunggu lama
    try {
      const r = await fetch(e.request, { signal: batas.signal, cache: "no-cache" });
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    } catch (err) {
      return (await cache.match(e.request, { ignoreSearch: true })) ||
        (e.request.mode === "navigate" ? cache.match("index.html") : Response.error());
    } finally {
      clearTimeout(jam);
    }
  })());
});
