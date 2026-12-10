/* MangaVerse offline shell (W9). Hand-written, no build step: the hashed client assets
 * are cached the first time the page loads them, and navigations are served from the
 * network first with the last good copy as the offline fallback. The worker never calls
 * skipWaiting on its own; the page asks before a new version takes over. */
const SHELL_CACHE = "mangaverse-shell-v1";
const ASSET_CACHE = "mangaverse-assets-v1";
const SHELL_FILES = ["/", "/favicon.svg", "/theme-boot.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all(
          SHELL_FILES.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
          ),
        ),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "SKIP_WAITING") return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // skipWaiting changes the controller of all open clients, not only the
      // one that clicked. Keep the update parked while another tab is reading.
      if (windows.some((client) => /^\/reader(?:\/|$)/.test(new URL(client.url).pathname))) {
        event.ports[0]?.postMessage({ type: "UPDATE_DEFERRED" });
        return undefined;
      }
      return self.skipWaiting();
    }),
  );
});

function isCacheableAsset(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname === "/sw.js") return false;
  // Hashed bundles, fonts, icons and styles. Provider traffic is cross-origin.
  return /\.(?:js|mjs|css|woff2?|ttf|svg|png|jpe?g|webp|avif|ico|wasm)$/.test(url.pathname);
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  return fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(async (error) => {
      const cached = (await cache.match(request)) ?? (await cache.match("/"));
      if (cached !== undefined) return cached;
      throw error;
    });
}

/**
 * Unhashed shell files (theme-boot.js, favicon.svg) keep their name across
 * deploys, so cache-first would pin an old copy forever. Prefer the network and
 * fall back to the copy installed with the worker; never fall back to "/" for a
 * script or icon.
 */
async function networkFirstUnhashed(request) {
  const cache = await caches.open(SHELL_CACHE);
  return fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(async (error) => {
      const cached = await cache.match(request);
      if (cached !== undefined) return cached;
      throw error;
    });
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached !== undefined) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname === "/theme-boot.js" || url.pathname === "/favicon.svg") {
    event.respondWith(networkFirstUnhashed(request));
    return;
  }
  if (isCacheableAsset(request)) {
    event.respondWith(cacheFirst(request));
  }
});
