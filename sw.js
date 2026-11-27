// Service worker de "Paso a paso": funciona sin conexión (interfaz) y muestra los avisos.
const CACHE = "paso-a-paso-v9";
const ARCHIVOS = ["./", "./index.html", "./styles.css?v=9", "./app.js?v=9", "./config.js?v=9", "./manifest.webmanifest",
  "./icons/icono-192.png", "./icons/icono-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Red primero (para tener siempre lo último); si no hay red, lo guardado.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))),
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { cuerpo: e.data && e.data.text() }; }
  e.waitUntil(
    self.registration.showNotification(d.titulo || "Paso a paso", {
      body: d.cuerpo || "Tienes novedades",
      icon: "icons/icono-192.png",
      badge: "icons/icono-192.png",
      data: { url: d.url || "./" },
      vibrate: [120, 60, 120],
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const destino = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      for (const v of ventanas) { if ("focus" in v) { v.navigate(destino); return v.focus(); } }
      return self.clients.openWindow(destino);
    }),
  );
});
