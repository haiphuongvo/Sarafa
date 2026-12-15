/* SARAFA service worker (V11)
 * - receives Web Push messages and shows system notifications
 * - opens the right ticket when a notification is tapped
 * - keeps a small offline copy of the app shell (network first, so updates always win)
 * Must sit in the same folder as index.html (https://haiphuongvo.github.io/Sarafa/sw.js).
 */
const CACHE = "sarafa-shell-v11";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first for our own files; falls back to the cached copy when offline.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Apps Script / Drive / etc. are never intercepted
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});

function readPushData(event) {
  if (!event.data) return null;
  try {
    const j = event.data.json();
    if (j && typeof j === "object") return j;
  } catch (e) {}
  try {
    const t = event.data.text();
    if (t) return { title: "SARAFA", body: String(t).slice(0, 160) };
  } catch (e) {}
  return null;
}

// Red number on the Home Screen icon = notifications not yet opened (like a normal iOS app).
function updateBadge() {
  try {
    if (typeof self.navigator === "undefined" || !self.navigator.setAppBadge) return Promise.resolve();
    return self.registration.getNotifications().then((list) => {
      if (list.length && self.navigator.setAppBadge) return self.navigator.setAppBadge(list.length);
      if (self.navigator.clearAppBadge) return self.navigator.clearAppBadge();
    }).catch(() => {});
  } catch (e) { return Promise.resolve(); }
}

self.addEventListener("push", (event) => {
  const data = readPushData(event) || {
    title: "SARAFA",
    body: "You have a new update. Open SARAFA to view.",
    tag: "sarafa-generic",
  };
  const urgent = !!data.urgent;
  const options = {
    body: data.body || "",
    tag: data.tag || "sarafa",
    renotify: true,
    icon: "./icon-192.png",
    badge: "./badge-96.png",
    vibrate: urgent ? [200, 100, 200, 100, 200] : [150],
    requireInteraction: urgent,
    timestamp: data.ts || Date.now(),
    data: { ticketId: data.ticketId || "", kind: data.kind || "" },
  };
  // Every push MUST end in a visible notification (iOS cancels subscriptions that don't).
  event.waitUntil(
    self.registration.showNotification(data.title || "SARAFA", options).then(updateBadge)
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const ticketId = (event.notification.data && event.notification.data.ticketId) || "";
  event.waitUntil(updateBadge().then(() =>
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url.startsWith(self.registration.scope) && "focus" in w) {
          w.postMessage({ type: "open-ticket", ticketId });
          return w.focus();
        }
      }
      const target = new URL("./" + (ticketId ? "?ticket=" + encodeURIComponent(ticketId) : ""), self.registration.scope).href;
      return self.clients.openWindow(target);
    })
  ));
});

// The browser rotated the push endpoint: ask any open page to register the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      wins.forEach((w) => w.postMessage({ type: "resubscribe" }));
    })
  );
});
