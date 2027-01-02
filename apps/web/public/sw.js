/* MangaVerse offline shell (W9). Hand-written, no build step: the hashed client assets
 * are cached the first time the page loads them, and navigations are served from the
 * network first with the last good copy as the offline fallback. The worker never calls
 * skipWaiting on its own; the page asks before a new version takes over. */
const SHELL_CACHE = "mangaverse-shell-v1";
const ASSET_CACHE = "mangaverse-assets-v1";
const UNHASHED_FILES = [
  "/favicon.svg",
  "/theme-boot.js",
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];
const SHELL_FILES = ["/", ...UNHASHED_FILES];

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

function isReading(client) {
  // WindowClient.url is the document URL, not necessarily the current SPA route.
  // Unknown clients (older bundles, suspended tabs) cannot confirm it is safe.
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => finish(true), 1000);
    function finish(reading) {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(reading);
    }
    channel.port1.onmessage = (event) => finish(event.data !== false);
    client.postMessage({ type: "CHECK_READER" }, [channel.port2]);
  }).catch(() => true);
}

/* A browser replaces a worker only once it has answered every request it took, and one file
 * that never arrives holds an accepted update for as long as it hangs, even after its page is
 * gone (#870). So the worker in charge keeps a way to end each request that is still open. */
const openRequests = new Set();

/* A dedicated Worker (the data host, with its SQL files) makes its requests under its own client
 * id, not its page's. The request that starts it names both: the page that creates it as
 * `clientId` and the Worker itself as `resultingClientId`. So the worker in charge remembers who
 * owns each Worker, and a page's release reaches its own Workers and no one else's (#875).
 * Shared workers have no single owner and are left out. */
const MAX_WORKER_OWNERS = 256;
const workerOwners = new Map();

function rememberWorker(event) {
  if (event.request.destination !== "worker") return;
  if (!event.clientId || !event.resultingClientId) return;
  workerOwners.delete(event.resultingClientId);
  workerOwners.set(event.resultingClientId, event.clientId);
  if (workerOwners.size > MAX_WORKER_OWNERS) {
    workerOwners.delete(workerOwners.keys().next().value);
  }
}

/** Whether `clientId` is `pageId` itself, or a Worker (or a Worker's Worker) that the page started. */
function belongsTo(clientId, pageId) {
  const seen = new Set();
  let current = clientId;
  while (current && !seen.has(current)) {
    if (current === pageId) return true;
    seen.add(current);
    current = workerOwners.get(current);
  }
  return false;
}

function respond(event, response, controller) {
  // A navigation is left alone: a tab on its way in is not a client yet, so it would look gone.
  if (event.request.mode === "navigate") {
    event.respondWith(response);
    return;
  }
  const open = { clientId: event.clientId };
  const released = new Promise((resolve) => {
    open.release = () => {
      controller?.abort();
      resolve(Response.error());
    };
  });
  openRequests.add(open);
  event.respondWith(
    Promise.race([response, released]).finally(() => {
      openRequests.delete(open);
    }),
  );
}

/** Ends the requests of the page that accepted, which reloads, of its own Workers, and of pages that are gone. */
async function releaseRequests(clientId) {
  await Promise.all(
    [...openRequests].map(async (open) => {
      if (
        belongsTo(open.clientId, clientId) ||
        (await self.clients.get(open.clientId)) === undefined
      ) {
        open.release();
      }
    }),
  );
  // The page reloads, so the Workers it started are done with. Collect first so deleting
  // a parent does not break the chain for a nested Worker.
  const ownedWorkers = [...workerOwners.keys()].filter((worker) => belongsTo(worker, clientId));
  for (const worker of ownedWorkers) {
    workerOwners.delete(worker);
  }
}

self.addEventListener("message", (event) => {
  if (event.data?.type === "RELEASE_REQUESTS") {
    event.waitUntil(releaseRequests(event.data.clientId));
    return;
  }
  if (event.data?.type !== "SKIP_WAITING" || event.source?.type !== "window") return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      // skipWaiting changes all controllers. The requester has already checked
      // its own route; ask the other top-level tabs about their live SPA route.
      const otherTabs = windows.filter(
        (client) => client.id !== event.source.id && client.frameType !== "nested",
      );
      const reading = await Promise.all(otherTabs.map(isReading));
      if (reading.some(Boolean)) {
        event.ports[0]?.postMessage({ type: "UPDATE_DEFERRED" });
        return;
      }
      self.registration.active?.postMessage({
        type: "RELEASE_REQUESTS",
        clientId: event.source.id,
      });
      await self.skipWaiting();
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
  // Without the fragment: `/invite#<token>` carries a secret that must not stay on the device.
  const page = request.url.split("#", 1)[0];
  return fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(page, response.clone());
      }
      return response;
    })
    .catch(async (error) => {
      const cached = (await cache.match(page)) ?? (await cache.match("/"));
      if (cached !== undefined) return cached;
      throw error;
    });
}

/**
 * Unhashed shell files (theme-boot.js, the manifest, icons) keep their name across
 * deploys, so cache-first would pin an old copy forever. Prefer the network and
 * fall back to the copy installed with the worker; never fall back to "/" for a
 * script or icon.
 */
async function networkFirstUnhashed(request, signal) {
  const cache = await caches.open(SHELL_CACHE);
  return fetch(request, signal ? { signal } : undefined)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(async (error) => {
      if (signal?.aborted) throw error;
      const cached = await cache.match(request);
      if (cached !== undefined) return cached;
      throw error;
    });
}

async function cacheFirst(request, signal) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached !== undefined) return cached;
  const response = await fetch(request, signal ? { signal } : undefined);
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
  rememberWorker(event);
  if (url.pathname.startsWith("/api/") || request.headers.has("authorization")) return;

  if (request.mode === "navigate") {
    respond(event, networkFirst(request));
    return;
  }
  const controller = typeof AbortController === "function" ? new AbortController() : undefined;
  if (UNHASHED_FILES.includes(url.pathname)) {
    respond(event, networkFirstUnhashed(request, controller?.signal), controller);
    return;
  }
  if (isCacheableAsset(request)) {
    respond(event, cacheFirst(request, controller?.signal), controller);
  }
});
