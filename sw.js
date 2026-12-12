// Cache only the app shell and the exact SDK version used by its modules.
// Requests to Auth, Firestore, Drive, R2 and the public shop use the network.
const prefix = "feriaapp-shell-";
const version = prefix + "1.7.1-1";
const assets = [
  "./index.html", "./local.html", "./cloud.html", "./cloud.js", "./ventas.js", "./drive-photos.js", "./datos.js", "./estado.js",
  "./fotos.js", "./tienda.js", "./dialogos.js", "./sin-conexion.js", "./manifest.webmanifest",
  "./feriaapp-icon.svg", "./feriaapp-logo.svg", "./icon-192.png", "./icon-512.png",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js"
].map(path => new URL(path, self.location.href).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(assets.map(url => new Request(url, {cache: "reload"})))
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== version) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin) {
    url.search = "";
    if (url.href === self.registration.scope) url.pathname += "index.html";
  }
  if (!assets.includes(url.href)) return;
  event.respondWith(caches.open(version).then(async cache =>
    (await cache.match(url.href)) || fetch(event.request)
  ));
});
