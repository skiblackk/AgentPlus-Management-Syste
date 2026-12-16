// Bump this name on a release so every browser drops cached shell files from before it.
const CACHE = "agentplus-shell-v7";
const SHELL = ["/", "/index.html", "/agentsplus-mark.svg", "/icon-192.png", "/icon-512.png", "/badge-72.png", "/manifest.json"];
// Android and Chrome only draw notification images that are real PNGs at the size they expect.
const NOTIFICATION_ICON = "/icon-192.png";
const NOTIFICATION_BADGE = "/badge-72.png";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Keep API and tRPC calls live. A stored answer would be wrong here, and an empty cache entry
  // turned a failed call into the bare browser error "Failed to fetch".
  if (url.pathname.startsWith("/api/")) return;
  // Navigation: network first, fall back to cached shell.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("/index.html"))
    );
    return;
  }
  // Static assets: cache first.
  // Never store or serve the HTML fallback for a script or style file: after a
  // new deploy a missing old page file answers with index.html, which the browser
  // reports as "Failed to fetch". Only same-type responses go into the cache.
  const isHtml = res => (res.headers.get("content-type") || "").includes("text/html");
  event.respondWith(
    caches.match(req).then(cached => {
      if (cached && !(req.destination === "script" && isHtml(cached))) return cached;
      return fetch(req).then(res => {
        if (res.ok && !(req.destination === "script" && isHtml(res))) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      });
    })
  );
});

// Web push: show a notification the phone attributes to AgentPlus, and open the app on tap.
self.addEventListener("push", event => {
  let data = { title: "AgentPlus", body: "You have new activity.", url: "/" };
  try { if (event.data) data = { ...data, ...event.data.json() }; } catch {}
  const title = data.title || "AgentPlus";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_BADGE,
      tag: data.tag || "agentplus-activity",
      renotify: true,
      vibrate: [90, 60, 90],
      data: { url: data.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        if (client.url.includes(self.location.origin) && "focus" in client) {
          client.focus();
          if ("navigate" in client) client.navigate(url);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
