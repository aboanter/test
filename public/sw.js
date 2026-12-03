const VERSION = "qt-v17";
const SHELL = [
  "./", "index.html", "app.js", "extract.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
  "vendor/pdfjs/pdf.min.js", "vendor/pdfjs/pdf.worker.min.js", "vendor/xlsx/xlsx.full.min.js", "vendor/jszip/jszip.min.js",
  "vendor/tesseract/tesseract.min.js", "vendor/tesseract/worker.min.js"
];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "generativelanguage.googleapis.com") return;           // never cache AI calls
  const sameOrigin = url.origin === location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return;
  // app code: network first (so updates arrive), cache fallback; heavy vendor/fonts: cache first
  const heavy = isFont || url.pathname.includes("/vendor/") || url.pathname.includes("/icons/");
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (heavy) {
      const hit = await cache.match(req); if (hit) return hit;
      const res = await fetch(req); if (res.ok || res.type === "opaque") cache.put(req, res.clone()); return res;
    }
    try { const res = await fetch(req); if (res.ok) cache.put(req, res.clone()); return res; }
    catch { return (await cache.match(req)) || (await cache.match("index.html")); }
  })());
});
