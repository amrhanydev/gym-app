const CACHE = "gym-app-shell-v3";
const SHELL = ["./", "./index.html", "./app.js", "./styles.css", "./jsbarcode.js", "./manifest.webmanifest", "./icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      if (req.mode === "navigate") {
        const shell = (await caches.match("./index.html")) || (await caches.match("./"));
        if (shell) return shell;
      }
      return new Response("غير متصل", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    })
  );
});

// ==================== إشعارات الويب بوش ====================
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: "إشعار", body: event.data ? event.data.text() : "" }; }
  const title = d.title || "إشعار من الچيم";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      dir: "rtl",
      lang: "ar",
      tag: d.id || undefined,
      renotify: false,
      data: { url: d.url || "./index.html" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./index.html";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.indexOf("index.html") >= 0 || c.url.endsWith("/gym-app/")) { return c.focus(); }
      }
      return self.clients.openWindow(url);
    })
  );
});
