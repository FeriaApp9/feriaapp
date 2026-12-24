// Cache the app shell, its exact SDK version and public help files.
// Requests to Auth, Firestore, Drive, R2 and the public shop use the network.
const prefix = "feriaapp-shell-";
const version = prefix + "1.21.1-1";
const assets = [
  "./copias.js", "./copias.css", "./archivo-copias.js", "./recuperar.js",
  "./cartel.js", "./qr-code.js", "./cartel.css", "./logo-tienda.js",
  "./imprimibles.js", "./imprimibles.css", "./referidos.js", "./ferias.js", "./historial.js", "./ferias.css",
  "./contacto.css", "./whatsapp.svg", "./instagram.svg",
  "./stock-puestos.js", "./puestos.js", "./menu-puesto.js", "./puesto.html", "./puesto.js", "./caja-puesto.js", "./venta-rapida.css", "./tema.css",
  "./index.html", "./local.html", "./cloud.html", "./cloud.js", "./planes.js", "./ventas.js", "./drive-photos.js", "./datos.js", "./estado.js",
  "./fotos.js", "./foto-directa.js", "./tienda.js", "./dialogos.js", "./sin-conexion.js", "./manifest.webmanifest",
  "./feriaapp-icon.svg", "./feriaapp-logo.svg", "./icon-192.png", "./icon-512.png",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js"
].map(path => new URL(path, self.location.href).href);

const help = ["./ayuda.html", "./ayuda/guia.css", "./ayuda/guia.js"]
  .map(path => new URL(path, self.location.href).href);
const helpFolder = new URL("./ayuda/", self.location.href).href;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(async cache => {
    const reload = url => new Request(url, {cache: "reload"});
    await cache.addAll(assets.map(reload));
    // Never block a sales app update if a guide is missing.
    await cache.addAll(help.map(reload)).catch(() => {});
    // Activar la nueva versión para la próxima apertura aunque queden
    // pestañas del titular abiertas. Nunca recargar una venta en curso.
    await self.skipWaiting();
  }));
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
    url.hash = "";
    if (url.href === self.registration.scope) url.pathname += "index.html";
  }
  // Download the screenshots only when the reader opens the related topic.
  const guide = help.includes(url.href) || (url.href.startsWith(helpFolder) &&
    /^[a-z-]+\.webp$/.test(url.href.slice(helpFolder.length)));
  if (!assets.includes(url.href) && !guide) return;
  event.respondWith(caches.open(version).then(async cache => {
    const saved = await cache.match(url.href);
    if (saved) return saved;
    const response = await fetch(event.request);
    if (guide && response.ok && !response.redirected) {
      await cache.put(url.href, response.clone()).catch(() => {});
    }
    return response;
  }));
});
