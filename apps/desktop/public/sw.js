/*
 * T3Lab Harness service worker (docs/architecture.md 9.7).
 * It caches only the static app shell: Vite's hashed files in /assets/ and the app page itself,
 * so the installed app opens fast and shows "PC not reachable" when it is offline.
 * It never caches the API, the WebSocket, drawings or anything with a query string: project
 * data stays on the PC.
 */
const CACHE = "t3lab-shell-v2";

/** Vite's content-hashed build files: name-<8+ hash chars>.<ext>. */
const HASHED = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|ttf|svg|png|webp|wasm)$/;

/**
 * What to do with a request: "asset" (cache first), "page" (network first, the cached page when
 * offline) or "none" (the browser handles it; nothing is stored).
 */
function cacheRule(request, origin) {
  if (request.method !== "GET") return "none";
  const url = new URL(request.url);
  if (url.origin !== origin) return "none";
  if (url.search) return "none";
  const p = url.pathname;
  if (p.startsWith("/api/") || p === "/ws" || p === "/health" || p.startsWith("/drawings/")) return "none";
  // "/app": the web shell on the web (roadmap/ws-web-shell.md), kept apart from the page at "/".
  if (request.mode === "navigate") return p === "/" || p === "/index.html" || p === "/app" ? "page" : "none";
  return HASHED.test(p) ? "asset" : "none";
}
self.t3CacheRule = cacheRule;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const rule = cacheRule(event.request, self.location.origin);
  if (rule === "none") return;
  if (rule === "asset") {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const res = await fetch(event.request);
        if (res.ok && res.type === "basic") await cache.put(event.request, res.clone());
        return res;
      }),
    );
    return;
  }
  // The app page: always from the server when it answers; the cached copy only when it does not.
  const key = new URL(event.request.url).pathname === "/app" ? "/app" : "/";
  event.respondWith(
    fetch(event.request)
      .then(async (res) => {
        if (res.ok && res.type === "basic") await (await caches.open(CACHE)).put(key, res.clone());
        return res;
      })
      .catch(async () => (await (await caches.open(CACHE)).match(key)) || Response.error()),
  );
});
