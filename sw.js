// B.I.S Intelligence on the phone: keeps the app's own files on the phone so it opens without internet (the data is not here:
// it stays encrypted in the phone's storage, see app.js). VERSION changes with every new build of the site; the files
// are then fetched fresh (cache: reload), never from the browser's older copy.
const VERSION = "finance-1798642575";
const FILES = ["./", "index.html", "app.js", "app.css", "inventory.js", "inv.css", "inv-strings.js", "splash.js", "fees.js", "page-flip.js", "jsQR.js", "yearbook.js", "config.js", "css/shadow.css", "css/skins.css",
               "css/finance.css", "css/fees.css", "css/yearbook.css", "sprite.svg", "logo.svg", "crest.png", "icon-192.png", "icon-512.png",
               "icon-180.png", "manifest.webmanifest"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) =>
  Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // Google, Drive and Supabase: never cached
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
    const copy = r.clone();
    if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, copy));
    return r;
  })));
});
