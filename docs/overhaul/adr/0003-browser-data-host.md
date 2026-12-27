# ADR 0003: the browser data host

## Status

Proposed by #233. It takes effect when this ADR merges. The emulated-device evidence below is
from Playwright's Chromium and iPhone viewport; a real phone has not run it. W8 still needs that
phone test before the web build is treated as proven on iOS.

## Context

The web build currently runs sql.js on the main thread and persists a whole-file snapshot to
IndexedDB (`apps/web/app/lib/local-db.ts`, `persisted-bytes-idb.ts`). That gives a usable local
database but keeps every query on the UI thread and lets any tab write the snapshot. The web spec
(W8-W10) asks for the same shape as the Electron data host: SQLite in a Worker, one owning tab,
pages outside the database, and offline starts.

The Electron host (ADR 0001) already proved the repository-over-port contract and ran the same
scenario in a Web Worker on sql.js. What was missing was the storage engine, the owning tab and
the offline shell.

## Decision

**1. sql.js runs in a dedicated Worker, backed by OPFS.** The owner tab starts a module Worker
(`apps/web/app/lib/browser-data-host/worker.ts`). The Worker loads sql.js and the lazily bundled
migrations through `apps/web/app/lib/local-db-bootstrap.ts` and opens the database through
`@app/db/browser` over an OPFS `PersistedBytesStore`. The store keeps the snapshot in
`mangaverse.sqlite` and the compare-and-swap version in `mangaverse.sqlite.meta.json`, both
through `createSyncAccessHandle`. A sync access handle is worker-only and exclusive, so a second
writer cannot open the file even if the lock is bypassed.

The Worker serves the same repository procedures as the Electron host (`PROCEDURES` from
`packages/db/src/host/procedures.ts`, imported via the worker-only `@app/db/browser/worker` entry
at `packages/db/src/browser-worker.ts` so main-thread windows do not bundle them). It answers
every call in arrival order, flushes a write before replying, and broadcasts a `resync` after each
call. Durability therefore does not depend on `pagehide` or a timer: a tab that gets its reply can
reload.

**2. One owning tab, elected by Web Locks.** Each tab tries
`navigator.locks.request('mangaverse.browser-data-host', { ifAvailable: true })`. The winner
starts the Worker and holds the lock for its lifetime. A tab that loses starts a relay instead:
it sends calls over a BroadcastChannel and the owner runs them. This keeps two tabs useful at
once while still writing only through the owner, which the existing multi-tab tests depend on.

When the owner closes or crashes, the browser releases the lock. Every waiting tab already holds
a blocking `request`; its callback runs, starts its own Worker, opens the same OPFS file and
takes over. Calls that were in flight on the old owner end as `data-host.crashed`, and a `resync`
makes the app refetch. The first owner imports the old IndexedDB snapshot once when OPFS is empty,
so the switch does not lose existing local data.

**3. Capability fallback.** If the browser has no Web Locks, no OPFS, no sync access handle, no
secure context or no Worker, `createBrowserDataHost()` returns `null` and the app keeps today's
main-thread sql.js + IndexedDB path unchanged. That is also what the Electron build does: the
Worker only mounts on the web, and the native data host still wins when the preload bridge exists.

**4. The offline shell is a hand-written service worker.** `apps/web/public/sw.js` precaches `/`,
`/theme-boot.js` and the icon at install, caches navigations network-first with the last good copy
as the offline fallback, and caches same-origin hashed assets cache-first. Cross-origin provider
traffic is never intercepted. The worker does **not** call `skipWaiting` on its own: a new version
parks as `waiting`, the shell shows an "Update now" notice, and the reader surface never renders
that notice, so a chapter is not swapped mid-read. A page that has loaded once can reload
offline; `/library` works because its navigation response and client assets are cached.
A browser replaces a worker only once it has answered every request it took, so on an accepted
update the new worker asks the old one to end the open requests of the page that accepted, of its
own dedicated Workers (#875), and of pages that are gone (#870).

**5. Pages are OPFS files where the browser can write them.** Download/read pages go through
`PlatformAdapter.blobStorage`; the web adapter now prefers an OPFS directory
(`mangaverse-blobs`) and falls back to the existing IndexedDB store where OPFS or
`createWritable` is missing. The SQLite database never holds page bytes either way. The OPFS
store packs the original MIME type beside each file (OPFS does not preserve a file's type) and
keeps reading older IndexedDB blobs, so an existing cache survives the switch. Download rows
already persist per page (`queued`/`downloading`/`completedPages`) and resume on launch; a
partial chapter survives a reload and the engine continues from the pages it has.

This is the "where the cache storage supports it" half of W10. The fallback (IndexedDB blobs)
is still what runs in a browser without OPFS write support, and it is what the platform tests
exercise by default.

**6. iOS limits are stated, not hidden.** When the app runs in iOS Safari and is not in standalone
display mode, the shell shows install guidance naming the seven-day eviction risk and how to add
it to the Home Screen. `navigator.storage.persist()` is requested opportunistically on start; the
Storage page already reports granted/denied. There is no bridge, extension or App Store wrapper
(W11).

## SSR

The production web build stays SSR on Nitro. Dropping SSR was rejected for this slice for three
concrete reasons:

- `MANGAVERSE_STATIC_SHELL=1` swaps in TanStack Start's SPA prerender and its
  `staticShellBuildExit` plugin calls `process.exit(0)` after writing output, so the web `build`
  script's `&& tsc --noEmit` would never run.
- The production E2E harness starts `pnpm start`, which serves `.output/server/index.mjs`; a
  static build needs a static server and a different start script. That is a harness change, not
  part of this slice.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `GATEWAY_URL` are build-time `envPrefix` values the E2E
  passes to the web server command. A static build would inline them at build time; preserving the
  harness contract needs a deliberate decision.

The service worker and the Worker host do not require the static shell, so the offline behaviour
is proven on the SSR build.

## Alternatives

| Alternative                                                     | Why not                                                                                                                                  |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Keep sql.js on the main thread and add OPFS only                | Leaves every query on the UI thread and keeps the multi-writer snapshot; does not meet W8.                                               |
| A SharedWorker as the database host                             | One writer without election, but there is no owning tab to take over and no Web Locks evidence; the brief and W8 ask for a tab owner.    |
| One tab waits and shows loading while another owns the database | Drops the existing concurrent two-tab behaviour (settings converge, both tabs usable). A relay keeps one writer and two readers/writers. |
| IndexedDB blob store kept for pages as well                     | Works, but leaves the page cache outside OPFS and does not meet W10 where the browser supports it. It stays only as the fallback.        |
| `skipWaiting` on install                                        | Swaps the reader mid-chapter; W9 says updates ask first.                                                                                 |
| A service-worker library                                        | The logic is small (one shell cache, one asset cache, one message); a dependency would add its own update semantics.                     |

## Consequences

- The Worker bundle includes the repository procedures and sql.js; the main thread still loads
  the fallback only when the host is unavailable. Bundle size should be watched if the web
  becomes a release target.
- Every write is flushed before its reply. That is the durability the E2E waits on, at the cost
  of exporting the whole database per mutating call. A coalesced flush can come later if write
  latency on a phone proves too high.
- A relayed call crosses a BroadcastChannel, so `AppError.cause` loses its class, exactly as
  ADR 0001 records for the Electron port. Callers already classify by `code`.
- The owner tab is a bottleneck for other tabs' writes; only one tab writes at a time by design.
- **Sync runs through this host.** Since #459 the sync account lifecycle is db-first
  procedures (`packages/db/src/repositories/sync.ts`), routed like the rest of the data layer:
  on Electron the engine, auth and token live in the data host, and in the browser they run in
  the Worker host, so a host handle reports `available: true` and Settings reads the account
  normally. The sync and gateway production specs still force the pre-W8 local path, as do
  specs that simulate IndexedDB/wasm failures or intercept hashed assets; the gateway needs the
  renderer-side token seed, and the host's own spec covers the Worker.
- The E2E suite forces the pre-W8 local path for specs that simulate IndexedDB/wasm failures or
  intercept hashed assets; the service worker would otherwise serve those from its cache. The
  host has its own production spec and the multi-tab/persistence specs run on it.
- OPFS is origin storage: clearing site data clears the database. The export path still matters
  and the iOS guidance says so.
- The service worker caches navigations only after a successful visit. A brand-new offline start
  with no prior load is not possible, matching the spec's "given the app loaded once".

## Evidence

- Unit: `apps/web/app/lib/__tests__/browser-data-host.test.ts` covers capability fallback (no
  Web Locks -> today's path), OPFS read/write/version/clear and a refused stale write.
- Unit: `apps/web/app/lib/__tests__/service-worker.test.ts` covers the update decision (offer,
  defer on the reader, dismissed/none).
- Production E2E (emulated Chromium, device profiles): offline reload of `/library`, a downloaded
  chapter rendering offline, a second tab taking over after the first closes with data intact, a
  waiting worker not swapping without acceptance, and iPhone-emulated install guidance.
- Not proven: a real iPhone or Android device. The emulated viewport has no real Safari storage
  eviction, no real Home Screen install and no real memory pressure. Run the same flows on a phone
  before calling the web build production-ready.
