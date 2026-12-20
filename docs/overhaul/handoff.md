# App overhaul - handoff

Current state updated 2026-12-19 for the redesign and v0.1.0 preview; milestone history below. Delete this file when its contents stop being current.

## Current state (2026-12-19, v0.1.0 preview)

The redesign and design-QA pass have landed on `main` and the desktop version is **0.1.0** (first public preview; unsigned installers are published by the Release workflow from tag `v0.1.0`, see [`docs/release.md`](../release.md)). The 1.0.0 maturity target stays future work.

- **Shipped redesign:** theme display fonts and seven theme pets; Ink Spine navigation; Focused Flow onboarding (required setup, no skip); Hero + Action Card landing and focused sign-in gate; Canvas Hero + Sticky Cover manga detail; Split Plates reader with stage settings sheet; status pages with Sumi & the Theme Pets, Broken Koma and Hanko-kun Seal plus three animation concepts; settings appearance/color-mode, pet override, status-style/animation and shared content-language pickers; quiet offline UX; exact-geometry Discover loading with reserved section skeletons; typography/CLS durability and font preload; owner-requested design QA pass covering reader sheet/controls, onboarding, landing/sign-in, Discover, shell/settings/status/detail.
- **Fix batch (`feat/redesign-fixes-integration`, pending merge):** mobile shell overflow/window-scroll leak and landscape tablet rail/palette containment; touch Discover horizontal rails with infinite skeleton pages, dedupe and one-result rows; MangaDex Spanish (`es` + `es-419`) and curated webtoon rails; reader Split Plates top padding/anchors, custom background swatch preview and wrapping Spanish mode labels; per-account synced onboarding completion with guest transfer and offline fallback; localized Discover section titles, install-preview labels, `/advanced`, theme presets/duplicate names and skip link; cosmetic content-blocker detection notice; 24px 20%/40% scroll-edge cast shadows; Diagnostics scroll-strip tabs and Quick Look clipping; entry-bundle barrel/display-font/sign-in-skeleton/gateway single-flight performance fixes; Settings → Sync signed-in spacing; two-channel web CI and exact multi-origin gateway allowlist. Details in `CHANGELOG.md` `[Unreleased]`.
- **Hosted web:** production is live at <https://mangaverse-web.vercel.app> on Vercel (project `mangaverse-web`). The shell, security headers, SPA rewrites, 404 for `/_serverFn/*` and `/api/auth/*` broker were verified live on 2026-12-19; see [`docs/vercel-deploy.md`](../vercel-deploy.md). The web shell opts out of browser auto-translation (`notranslate`). **Two-channel release CI/config is in place:** `vercel.json` sets `git.deploymentEnabled.main = false` so pushes to `main` no longer auto-deploy production (PR/branch previews stay); `.github/workflows/nightly.yml` gains the `web-nightly` job deploying main HEAD to the separate `mangaverse-web-nightly` project (`https://mangaverse-web-nightly.vercel.app`, project `prj_YQ5KJDkgG7zYYvNDDAu9ciKiWi69`, Production env values set) via the pinned prebuilt Vercel CLI flow with green-CI gating and probes; `.github/workflows/web-release.yml` deploys production only on release tags (`v*`, excluding nightly) or manual `workflow_dispatch` promotion; `scripts/check-vercel-config.mjs` guards the config keys, workflows and `scripts/probe-vercel-web.sh`. The repository variables (`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_WEB_NIGHTLY`, `WEB_PROD_URL`, `WEB_NIGHTLY_URL`, `GATEWAY_URL`) are set, and the Cloudflare gateway Worker was redeployed 2026-12-20 with exact multi-origin `GATEWAY_ORIGIN` allowlisting both production and nightly (CORS preflight verified for both, unlisted refused; `/registry/mangadex/1` 200, `/health` 401). Still owner-gated: add the scoped `VERCEL_TOKEN` Actions secret, confirm `main` pushes create no Production deploy after merge, and run the first `Nightly` (with `force`) and `Web release` dispatches; full checklist in [`docs/vercel-deploy.md`](../vercel-deploy.md).
- **Verification:** every redesign slice, the QA pass and the release bump have non-author verdicts and green CI; main CI runs E2E shards, Electron smoke, Storybook and cross-platform checks.
- **Still owner-gated:** real recipe sources (#217/#218), web channel setup (scoped `VERCEL_TOKEN` secret, confirm `main` auto-deploy is off, first Nightly/Web release runs), Vercel custom domain/Resend sender, gateway legal/public review, code signing/packaged Windows/Linux install proof, and the road to 1.0.0.

## Where things are

Milestone 1 (Foundation) has landed:

| Issue | State                                                                                 |
| ----- | ------------------------------------------------------------------------------------- |
| #204  | Landed: `useState` and `try/catch` frozen by a shrinking baseline; `useStateReducer`. |
| #205  | Landed: local, capped, redacted event log and Diagnostics view.                       |
| #207  | Landed: responsive layout repairs and the virtualized chapter list.                   |
| #206  | Landed: typed failures, status pages, inline retry, toasts, the Saving indicator.     |
| #208  | Landed: package consolidation, below.                                                 |

Milestones 2-4 have landed (main `93ffa874`). Milestone 2 (Electron runtime) is complete:

| Issue | State                                                                                                                                                                                                                                                                                                                                                             |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #209  | Landed: [ADR 0001](adr/0001-data-host.md) decides `node:sqlite` through a small adapter, sync-in-host, a generated client with the repositories' names, and TanStack DB change events; `better-sqlite3` 13 is the tested exit.                                                                                                                                    |
| #214  | Landed: the production app loads a static client shell from `app://` with a strict CSP; the Nitro fork, loopback port and local Express service are gone. Offline deep routes are proven; dev still uses Vite.                                                                                                                                                    |
| #210  | Landed: repositories run in a `node:sqlite` utility process behind typed procedures; the renderer uses the same names; an existing snapshot imports once with counts and content verified; change capture broadcasts to every window, the library tracer runs on TanStack DB, chapters load on demand, and a crashed host restarts with no data lost.             |
| #212  | Landed: reader pages are files under a main-owned store, served by `page://` with opaque ids and app-frame-only access; SQLite holds only metadata; eviction removes files and rows together; web keeps IndexedDB and object URLs.                                                                                                                                |
| #211  | Landed: provider HTTP runs in main behind the manifest-domain allowlist and a pinned-address transport; the renderer has no provider network path, and page/cover bytes are fetched and stored by main. See below.                                                                                                                                                |
| #213  | Landed: the one-way renderer-data import moves IndexedDB pages and covers into the page store, rewrites cache pointers inside the verified snapshot import, and surfaces retry/export. See below.                                                                                                                                                                 |
| #215  | Landed: the packaged macOS app runs from a self-contained asar (main, data host, migrations and preload bundled by esbuild), an unsigned dmg/zip builds, and electron-updater asks in the renderer and defers while a chapter is open. Windows/Linux package in CI only; install proof there, signed builds and the reference laptop stay owner-gated. See below. |

Packaging closes milestone 2. Budgets stay provisional: #215 did not pin the reference machine, and
Windows/Linux installs remain unproven. Check `node:sqlite` on Windows and Linux before claiming those;
if it fails, take ADR 0001's `better-sqlite3` exit.

Milestones 3 and 4 followed:

| Milestone               | Issues     | State                                                                                                                                                                                                                                  |
| ----------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3 Providers             | #216, #219 | Landed: one injected provider transport with declared domains, a per-provider gate that waits and honours 429/`Retry-After`, web domain enforcement for API and page/cover bytes, install-preview domains, and a scheduled live check. |
| 4 Local data, downloads | #220-#222  | Landed: paged SQL library with indexes and plan tests, local-first detail with a resumable refresh queue, explicit downloads with per-page resume, eviction protection and full-disk handling.                                         |
| 3 Recipes               | #217, #218 | Owner-gated: two or three real sources must be chosen before the recipe format is frozen.                                                                                                                                              |

Milestone 5 (reader): A0-A3 are landed - #223 (priority loading, decode, virtualized strips, refs-based gestures), #224 (Auto mode, quick panel, settings) and #401 (budgets, long-strip stress and packaged open/turn/resume proof). Remaining reader work is the UI SDK expansion (B1 #403) and the kit/catalog (B2 #229), both under #398.

## Data host events (#210 part 2)

- Temp triggers on seven synced tables (`SYNCED_TABLES` in `packages/db/src/data-host-protocol.ts`) record
  committed row changes, FK cascades included, into a temp table on the host's connection. A rollback takes
  them with it. They are installed once at open and drained after every call; nothing reaches the file.
- After each reply the host sends `{ kind: 'changes', seq, changes }` to every attached port, the caller's
  too. A failed call still sends what it committed. One change per row.
- Library tracer: the library page reads its titles, categories and providers through three host-fed
  collections (`apps/web/app/lib/host-collections.ts`, `features/library/library-collections.ts`). A relevant
  change reloads a list whole, as one snapshot, because the host owns its filter and order. The bulk bar's
  status and favorite edits are optimistic: they apply at once, keep their value until the host's rows
  replace them, and roll back with a typed error and the existing save toast when the host refuses. On the
  web and the sql.js fallback, every local write sends `resync` instead.
- Chapters: `listChapterWindow` takes a required limit up to 500 and the host refuses anything else;
  `createChapterWindowCollection` loads one title's bounded window on demand. No surface reads it yet.
- Crash recovery: a call to an attached but silent host times out after 30 s (open: 300 s) with
  `data-host.timeout`. Main restarts a host that exits (250 ms backoff doubling to 8 s, giving up after
  8 quick crashes) and hands each connected window a new port. Calls still pending at that moment settle
  at once with `data-host.crashed`, since whether they committed is unknown; the window reopens the host
  before any later call reaches it, its collections resync, and a toast tells the user. A call caught in
  the crash is not resent.
- Live proof (`apps/desktop/e2e/live-collections.spec.ts`): two windows edit live; a refused edit rolls
  back; a hung, then killed host restarts in about 0.4 s and both windows are told; `kill -9` in the middle of
  a write stream loses no acknowledged write, and `integrity_check` is ok.

### Follow-up: the per-surface migration

Only the library list moved. 53 TanStack Query read sites and 46 mutation sites were counted before this
change; #220 gave the library list a bounded SQL page and #221 made the detail local-first, but the other
surfaces still run on Query and do not update live across windows. Move them surface by surface onto
host-fed collections. The library page prefetch in `queries/prefetch-core-local-data.ts` still warms a
Query the route no longer reads, and the Query-cache optimistic helpers do not adjust the new page total;
both are tracked in #281. After a reconnect, Query caches are not invalidated; they refetch on their own
stale time.

The #220 page path is 9-12 ms per 200-row page on 1,000 titles / 200,000 chapters (the old whole-library
path was 401 ms). The unbounded `fetchLibraryOverview` still pays that 401 ms on every library open; #282
owns bounding it. #280 owns the Unicode search/collation regression and #279 the unread-sort recount.

## Provider network (#211)

- Main keeps `providerId -> manifest domains` in `provider-allowlist.ts`. The app frame sends a
  complete enabled-provider snapshot over typed `replace` IPC at startup and after every install,
  import, enable, disable and uninstall; main replaces its whole table with that snapshot (so ids
  absent from it lose access), ignores a strictly older revision, and refuses an unknown provider or
  undeclared host. A request never carries domains.
- `main-process-fetch.ts` resolves every address, rejects private, loopback, link-local, unspecified
  and multicast answers (IPv4 and IPv6, including mapped forms), and connects to the validated
  address through a pinned `lookup`, so a second DNS answer cannot redirect the socket. The allowlist
  and address check run before every redirect hop; limits are 5 redirects, 64 MB and 60 s, and a
  refusal is logged with the host only.
- `providerNetworkRequest` returns status, filtered headers and a bounded body; `provider-fetch.ts`
  adapts it to `Response` for `createMangaDexProvider`, so the SDK client and error normalization are
  unchanged. A per-provider request gate (`@app/extensions-sdk` `request-gate.ts`, #216) runs in the
  renderer before the call, queues past the manifest's declared pace and honours a 429's
  `Retry-After`. `providerNetworkStore` fetches and writes a page or cover in main and
  returns a `page://` URL plus metadata, so no cached image bytes cross IPC on desktop. A
  user-supplied custom cover uses `providerNetworkStoreUserInitiated`: it has no manifest allowlist,
  but still enforces the public-URL, redirect, size and time checks.
- The first-party MangaDex manifest is `0.1.1`, and startup also refreshes a same-version stored copy
  whose network domains or checksum differ, so pre-network installs gain the allowlist instead of
  staying denied.
- The production CSP is `connect-src 'self'` and `img-src 'self' data: blob: page:` (no `https:`);
  dev adds only the Vite origin and its ws origin. User-initiated manifest/registry URLs and update
  checks go through main's SSRF-checked byte fetch rather than the renderer.
- Proof: unit tests cover the SSRF matrix, allowlist, rebinding, redirects and limits;
  `apps/desktop/e2e/provider-network.spec.ts` covers Discover, covers, chapters and reader pages from
  the dynamic `*.mangadex.network` baseUrl, a private target and a private redirect refused before
  connecting, and the renderer's own provider fetch CSP-blocked. A live run against
  `api.mangadex.org` returned 200 for search, detail, cover and page fetches with no console errors.
  #216 adds a first-search 429 with `Retry-After: 2` (the next search waits ~2 s before it reaches
  the fixture) and asserts the install preview lists the manifest's declared domains.
- The E2E fixture transport (`provider-network-fixture.ts`) is enabled only by main's
  `MANGAVERSE_E2E_PROVIDER_FIXTURE` environment; every allowlist, address, redirect and limit check
  still runs.

## Provider transport and live check (#216, #219)

- **One injected transport.** `createMangaDexProvider` requires the app's `fetchImpl`; no provider
  code reads the global `fetch`, and `.oxlintrc.json` fails a bare `fetch` under
  `packages/extensions/src/**`. A `globalThis.fetch` bypass is #276.
- **Gate.** `request-gate.ts` keeps one gate per provider per device: a 60 s sliding window makes
  over-limit callers wait, a 429's `Retry-After` (delta-seconds or HTTP-date, fallback 60 s, cap
  15 min) parks every later call, and a zero override rejects with a typed error. The live E2E
  answers the first search with `429 Retry-After: 2`; the second reaches the fixture about 2 005 ms
  later, and the app stays usable. The response timeout vs queue wait is #275.
- **Web domains.** The web adapter keeps the same provider→domain table as main. It refuses an
  undeclared host before `fetch`, follows redirects itself (`redirect: 'manual'`, at most 5 hops) and
  checks each target before requesting it, so an undeclared intermediate host is never contacted, and
  exposes `isAllowedHost` so cover/page byte fetches obey it; desktop stays main-enforced. Custom
  covers keep the user-initiated path. Refusal logging and the web image redirect check are #274;
  the per-hop check is #295. A browser hides a manual redirect (opaque, no readable `Location`), so
  web logs a `redirected-host` refusal and stops: a provider whose API or images need a cross-origin
  redirect is unsupported on web (Electron reads every hop and is unaffected).
- **Install preview.** `ExtensionInstallPreview.domains` lists the manifest's declared domains (or
  "No network access") before manual, registry or protocol install; the E2E sees
  `api.mangadex.org` and `*.mangadex.network`.
- **Live check.** `.github/workflows/provider-live.yml` runs the opt-in four-call MangaDex smoke on a
  daily schedule and `workflow_dispatch`, never on PRs, so a source outage cannot block CI. The first
  real run passed (5 search hits, 202 chapters, 37 pages).
- **Recipes.** #217 (format/engine) and #218 (install/review/isolation) wait on the owner's choice of
  two or three real sources.

## Local data and downloads (#220-#222)

- **Paged library (#220).** `listLibraryEntryPage` filters, sorts, pages and counts in SQLite with a
  stable id tie-break; `listLibraryEntries` delegates for backup/export/update checks. Migration 0008
  adds 10 indexes. The plan tests seed 1,000 titles / 200,000 chapters and fail if a page scans
  `chapters`; structured filters search `library_entries`. The library loads 200 rows + total, keeps
  loaded pages across change-feed reloads, resets to page 1 on a filter/sort change, and exposes Load
  more; bulk counts use `total`. Live: page 1 **11.9 ms** vs **412 ms** for the old whole-library path;
  first card 880 ms vs 891 ms on a 5-title baseline. Accepted gaps: #280 Unicode title
  search/collation, #279 unread sort after a mapping switch, #282 unbounded overview (401 ms), #281
  paged-library nits.
- **Local-first detail (#221).** The route reads SQLite through `localMangaDetailQueryOptions`; a
  separate refresh query persists provider data and writes the merged detail into the open cache. A
  cached detail is reused for 15 minutes (`MANGA_DETAIL_STALE_MS`), then refreshed in the background;
  a failure keeps local data. Provider refresh work lives in `library.manga-refresh-queue` (app
  settings, versioned, deduped, cap 100, five attempts with 15 s→30 min backoff), resumes at startup
  and online, and is enqueued after add-to-library so the entry is saved first. The reader was already
  local-first; reopening a cached chapter makes no provider/CDN request (E2E).
- **Downloads (#222).** Migration 0009 adds one row per chapter; `downloads.ts` and eight host
  procedures persist `queued|downloading|complete|failed|partial|cancelled`, page counts, failed
  indexes, attempts and errors. The engine resumes from cached page indexes, fetches only missing
  pages through the provider transport, persists progress per page, retries three times, then keeps a
  `partial`/`failed` chapter with its failed indexes. Pages use `CACHE_RETENTION_DOWNLOAD`; eviction
  never removes them and evicts ordinary pages LRU; reading/touching never downgrades them. Storage
  splits protected downloads from reclaimable cache; removing a download deletes rows then blobs; a
  full disk maps to `platform.storage-full`, keeps acknowledged pages and offers Manage storage. Live:
  kill at 4/37 → reopen fetches exactly 33 and completes; offline pages render; removal frees 37
  pages; a 50 MiB limit evicts ordinary pages and keeps all 37 download pages. Gaps: no real ENOSPC
  induced, per-window engines, backup/restore does not carry download rows, and a failed blob delete
  leaves an orphan for the maintenance sweep.

## Renderer-data import (#213)

- One coordinator runs before the data host opens on first start (`renderer-data-import.ts`). It
  lists the old IndexedDB blob keys (`page:`/`cover:`), reads each one, writes it through main's
  page-store IPC, and asks main to hash the file it wrote; a size or SHA-256 mismatch fails the
  move. Covers move from `cover:<p>:<m>` to `page:cover:<p>:<m>`.
- The snapshot import (#210) takes the pointer rewrites in the same `open` request and applies them
  to both the scratch source and the copied database before the counts and hashes are compared, so
  the verified file already points at the page-store files. A #210 profile whose native file
  already exists gets the same rewrites through `rewriteCacheBlobKeys` in one transaction.
- Nothing is deleted before verification. The old snapshot and blobs stay in IndexedDB; after the
  marker (`mangaverse.sqlite.import-renderer.json`) normal cache maintenance may reclaim the old
  cover copy, and the page copy stays as the backup. Custom covers are moved like every other cover;
  their pointer is the URL in `manga_identities.user_overrides_json.coverImageUrl`, which needs no
  rewrite, and the cached bytes row is `cache_entries.blob_key`.
- A failure before the host opens leaves no native file, so the window keeps working on sql.js. A
  failure after it opens keeps the native database; either way the library/settings banner shows
  the error, **Retry import** (user-initiated: it resets the local DB and runs the coordinator
  again) and **Export old data** (the snapshot bytes as base64 plus a blob inventory). There is no
  console-only path and no automatic retry loop. A marker whose native file is missing is not
  trusted: the move runs again.
- Tests: unit coverage for the move, verification, retry, marker and export; host tests for the
  in-import rewrites; `apps/desktop/e2e/renderer-import.spec.ts` seeds a pre-data-host profile and
  proves library, custom cover, reader page, the marker, a second-start skip, and a forced
  read-only page-store failure with retry/export.

## Package consolidation (#208)

Slices, in landing order: dead weight (#244), helper dedupe (#246), the advanced hub and URL aliases (#247),
backup, diagnostics and storage (#248), onboarding and migration (#249), settings and theme (#250), library
and search (#251), the keep-package merges (#252), and this docs sweep.

`packages/` now holds eight packages (E6):

- `shared`, `db`, `platform`, `reader`, `extensions-sdk`.
- `cache`, kept because `reader` imports it.
- `design-system`, which holds motion at `src/motion`, imported as `@app/design-system/motion`.
- `extensions`, which holds `@app/extensions/core` at `src/core` and `@app/extensions/mangadex` at
  `src/mangadex`.

Everything else is under `apps/web/app/features/`: backup, diagnostics, library, migration, onboarding,
search, settings, storage and theme. `theme` moved there because it imports `@app/db`, which the
`design-system` boundary forbids.

## How failures work now (spec 2)

- `classifyAppError` in `@app/shared` is the only thing that turns a failure into UI text. Routes
  use `failureMessage` or `actionFailureMessage` from `apps/web/app/lib/app-feedback.ts`, never
  `error.message`.
- Queries and mutations declare `meta.feedback`; the caches in `query-provider.tsx` classify, log and
  toast. A user's save uses `saveFeedback(...)`. Failures with no `meta` only reach the log.
- Toasts go through `notify` and `Toaster` in `@app/design-system`. Nothing else imports Sonner.

## Advanced section (#208 E7)

- Theme editor, Diagnostics and Migration live at `/advanced/theme`, `/advanced/diagnostics` and
  `/advanced/migration`, under the `/advanced` hub. `/theme/editor`, `/diagnostics` and `/migration`
  stay as redirect aliases; `/migration` forwards raw search params so the target reports a bad link.
- Identity merge and "Migrate selected" sit behind a closed `SettingsSection`.

## Known gaps

- The Saving toast is live for every mutation with `saveFeedback`, but the theme editor and provider
  settings forms still change their button label while pending, so it can flash on a fast save. The
  fix belongs in `apps/web/app/features/theme` and `@app/extensions`.
- `apps/web/app/features/theme/components/ThemeAdvancedEditor.tsx` renders a caught export error's `.message`
  itself, outside the route layer. Fix it when that feature is next changed.
- Downloads: a real `ENOSPC` was not induced in E2E (the typed seam is covered), two windows run
  independent engines, backup/restore does not carry download rows, and a failed blob delete leaves an
  orphan for the maintenance sweep. None of these block offline reading.
- The reader budgets (50 ms cached page turn, 300 ms cached open) were measured under budget at A3
  (#401) on the owner-confirmed reference laptop (Apple M4, 32 GB, macOS 27.2.1): five cached opens
  at 13.2-15.2 ms p50 and 24 cached turns at 25.7-25.8 ms p50 / 33.7-34.4 ms p95. The long-strip
  stress and the packaged open/turn/offline-resume proof are in
  `docs/evidence/a3-reader/README.md`.

### Open follow-ups

- Runtime/platform: #259 (Electron smoke in CI), #260 (`generate:routed` format/drift), #261 (vitest
  cache race), #263 (reload storm), #264 (reconnect pending calls/old port), #265 (noopener ownership).
- Recipes: #217/#218 wait on the owner's source choice.

## Start here

1. Read [spec.md](spec.md), [roadmap.md](roadmap.md), then the spec for your issue.
2. Run implementers, verifiers and reviewers on the models in `workit models show`, and set them
   explicitly when launching. Text in a brief does not select a model.

## What was settled

Recorded in the Workit ledger with `workit ledger list --type decision`, and in the specs.

- Electron first and complete, with no account or external service required.
- Website later: free, invite-only with Supabase, hosted on Vercel Hobby (static shell and `/api/auth/*`; `docs/vercel-deploy.md`), through a Cloudflare gateway. Cloudflare Pages is the documented alternative host.
- Sync metadata and shareable settings only. Page images never sync or get hosted.
- No native mobile, phone bridge, browser extension route, paired helper or Redis. Vercel hosts the served shell only; it never runs the gateway.
- Anti-bot workarounds are allowed for personal use (owner decision 2026-12-20): browser-like headers and
  a solve-once clearance step per domain on desktop; still no rotating proxy pools as a product feature.
  Distribution: public family recipe repos, static registry pages with one-click links, web add-by-link first.
- TanStack DB is the UI data layer on Drizzle and SQLite, not a replacement. Pin `@tanstack/db` and
  `@tanstack/react-db` to exactly `1.0.0-rc.1.7`. The #209 spike installed it in a throwaway directory, so product code adds it on first use, because `knip` fails on an unused dependency.

## Packaging (#215)

- **v0.0.1 release (supersedes the bullets below where they differ).** The first release is an
  unsigned pre-release for macOS arm64, Windows x64 and Linux x64, published by
  `.github/workflows/release.yml` on a `v*` tag; `docs/release.md` is the runbook. Auto-update is
  **off** for 0.0.1: `electron-builder.yml` has no `publish` block, so no `app-update.yml` ships
  and main logs `[updater] disabled`; the updater code is intact (re-enable steps are in
  `docs/release.md`). `package.yml` is now a manual rehearsal. Main also guards navigation and
  denies browser permissions by default (`src/main/window-security.ts`), and packaged builds flip
  the Electron fuses. Signing, notarization and the Windows/Linux install proof stay owner-gated.
- **Self-contained asar.** `apps/desktop/scripts/bundle-main.mjs` esbuild-bundles `src/main/index.ts`
  and `src/main/data-host-process.ts` as ESM, keeping only `electron` external; the preload bundle is
  unchanged. `packages/db/migrations` is copied to `dist/main/migrations` and main points the data host
  at it through `MANGAVERSE_MIGRATIONS_FOLDER`, because bundling moves `import.meta.url` out of the
  package. The asar list is 114 entries: `dist/main`, `dist/preload`, `dist/renderer`, the migration
  SQL and `package.json`; no `node_modules` or workspace symlinks. `electron-updater` is inlined into
  `dist/main/index.js`, so the asar needs no runtime dependency tree.
- **Installers.** `apps/desktop/electron-builder.yml` sets appId `app.mangaverse.desktop`, `asar: true`,
  mac dmg/zip, Windows NSIS, Linux AppImage/deb and artifact names (the GitHub publish feed was
  removed for 0.0.1, see above). Builds are unsigned by default: with no `CSC_LINK`/Apple credentials
  electron-builder skips signing and notarization, and macOS still runs the local build. The packaged
  `MangaVerse-0.0.1-arm64.dmg`/`.zip` were produced locally (unsigned) with `app-update.yml` and
  `latest-mac.yml`. `electron-builder` is a devDependency, `electron-updater` a runtime dependency.
- **Update flow.** A check runs 30 s after ready and every 6 h, never on the startup path, and only in a
  packaged build that ships `app-update.yml`. `autoDownload` is on, so a found release downloads in the
  background and main asks the renderer only once it is on disk: `platform:update:available` carries a
  release the dialog can install immediately. `autoInstallOnAppQuit` is off, so nothing installs without
  "Restart and install"; `ReaderLayout` sends the reader-active signal, and main holds both the prompt
  and an accepted install while any window is reading. A reload, a crash or a closed window clears that
  window's reading state, so a reload mid-chapter cannot pin the update. A declined version is not
  offered again this session, and a failed check or download only logs once (electron-updater emits
  `error` before rejecting, and the rejection plus any `downloadPromise` rejection is swallowed).
  `update-policy.test.ts` covers ask/idle, defer while reading then ask, declined no-loop, a newer
  release after a decline, and quiet failures; `updater.test.ts` covers the IPC wiring and lifecycle.
- **CI.** `.github/workflows/package.yml` runs on manual dispatch, `v*` tags and pull requests that touch
  `apps/desktop/**`, `apps/web/**`, `packages/**`, the workflow itself or the workspace manifests, with a
  macos/windows/ubuntu matrix: install, build, `package:<platform> <arch flags> --publish never`, upload
  artifacts. The arch flags are passed without a `--` separator because pnpm forwards that literally and
  electron-builder then ignores the whole list, silently building the runner's own arch. Secrets are
  injected only when present; absent secrets build unsigned and do not fail the job. Windows and Linux
  are **build proof only** — not installed or launched.
- **Packed macOS proof** (`apps/desktop/e2e/packed-app.spec.ts`, `pnpm --filter @app/desktop test:e2e:packaged`):
  the current-arch zip is unpacked into a fresh `release/packed-proof-current`, its `app.asar` hash is
  compared with the freshly built `release/mac-*` app (a stale zip fails instead of passing), and
  `MangaVerse.app` is launched from there, offline.
  Observed: `app://app/library` deep route renders the imported title; the one-way renderer import
  records its marker and the data host serves the library; `page://` serves a stored page into an
  `<img>`; the app log says `[updater] enabled`; a plain launch sampled for 8 s opens no listening TCP
  port. Provider traffic is proven by the unpackaged E2E (`provider-network.spec.ts`), which seeds a
  fixture; the packaged app ignores `MANGAVERSE_E2E_PROVIDER_FIXTURE` because main reads it only when
  `app.isPackaged` is false.
- **Still owner-gated:** certificates and notarization secrets (signed builds), the reference laptop and
  final budgets, and Windows/Linux install and `node:sqlite` proof. None of those are claimed here.

## Recipe worker runtime (S7)

- `@app/extensions-sdk/recipe` now owns the versioned worker RPC (`rpc.ts`), the pure worker runtime (`worker-runtime.ts`) and one canonical document digest (`canonical.ts`). The interpreter is the unchanged `runRecipeOperation` engine.
- `@app/extensions` owns the host (`recipe-runtime-host.ts`): lazy workers keyed by provider + reviewed digest, one active job per worker, bounded request/response sizes, declared-domain and redirect checks both ways, digest/generation/revision re-checks before and after I/O, a watchdog that terminates a wedged worker, and fail-closed `rpc.worker_unavailable` with no inline path.
- `apps/web/app/lib/recipe-worker/engine-worker.ts` is the shipped module Worker; Vite emits it as `engine-worker-*.js`. The worker imports only `@app/extensions-sdk/recipe`; a static test rejects `fetch`, XHR, WebSocket, dynamic import, eval, `new Function`, localStorage, IndexedDB and `document.cookie` in the interpreter surface.
- S1 policy as shipped: recipes stayed desktop-only, so the app never constructed a recipe worker on the
  web. Superseded 2026-12-20 (owner decision): web enables community recipes with GET-only direct fetches —
  the RPC/runtime code was already environment-agnostic and is tested in Node against a loopback worker.
- Deferred to follow-up stages: a packaged Electron renderer Worker E2E and a real browser-Worker harness (the web app cannot run a recipe through the product path), moving install-document parsing into the worker, per-operation path/parameter grants (S9/S14), multi-request budgets (S9), and the low-memory one-worker pool measurement. The parity harness, worker CSP and pool measurement landed in S7b (next sections); install parsing and the clock/log broker stay deferred there with reasons.

## Recipe worker parity proof (S7b)

One fixture pins all three runtimes: `packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json` (a v1 `example.com` search recipe, its recorded JSON body, and the golden `{items:[{providerMangaId:"m1",title:"Parity Fixture Title"}]}`; canonical digest `17ae14c8…271e`). `worker-runtime.test.ts` imports this committed fixture and asserts the digest, direct-engine output, worker-loopback output and golden all agree; the Electron and Chromium suites below use the same JSON.

- **Unpackaged Electron, real registry path** (`apps/desktop/e2e/recipe-worker.spec.ts`): install through the real dialog (review checksum asserted equal to the canonical digest), then Search. The run goes provider-registry → recipe-runtime-host → module Worker in the renderer; the host's one bounded intent is served by main's unpackaged-only fixture transport from a local server (`example.com` is already a fixture host). The golden title renders, the fixture saw exactly one `/search?q=first` with no renderer Origin header, and Playwright captured the app-spawned `engine-worker-*.js` worker. No live network: the fixture transport pins resolution and proxies to 127.0.0.1.
- **Packaged Electron** (`apps/desktop/e2e/packed-app.spec.ts`, new test): offline packaged launch, real dialog install, then the shipped chunk loaded as a module Worker from `app://app/assets/engine-worker-*.js` (URL prefix asserted, and the app-spawned worker captured) under the packaged CSP/`app://` handler answers its intent with the recorded body and returns the golden; the chunk response CSP and the page `worker-src 'self'` are asserted on the wire. Nothing about packaged loading blocked: `app://` is a standard and secure scheme and `worker-src 'self'` covers the chunk. The packaged build deliberately ignores the fixture-transport env seam, so the registry→transport leg cannot run at golden equality inside the package; that leg is proven by the unpackaged suite above on the identical renderer build, and the packaged test isolates the previously unproven surface (chunk load/execute under packaged CSP + protocol + asar). Local method note: this Mac needed a throwaway keychain as the default search list because an "Electron Safe Storage" item left by unpackaged runs prompted for the ad-hoc-signed packaged identity (the startup safeStorage probe awaits it); `--password-store=basic` did not bypass Electron 45 safeStorage. That was a local environment deviation only — the committed spec is CI-identical and the keychain list was restored byte-for-byte; CI runners have no such pre-existing item.
- **Browser Worker** (`apps/web/e2e-production/recipe-worker-parity.spec.ts`, shard 5): the production build's shipped chunk in a real Chromium module Worker returns the golden, with hello/engine-version and the emitted request URL (`https://example.com/search?q=first`) asserted, and the Nitro worker-response CSP asserted. Web still refuses community installs (S1); the harness enables nothing.
- **Worker CSP.** Electron production drops `blob:` from `worker-src` (now `'self'` only; every shipped worker is a bundled chunk, and the static-shell/packaged suites pass with no CSP violations). The recipe chunk response carries `default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'` in both the `app://` handler and the Nitro security-headers plugin (proposal §4 Isolation). The dev-only loopback policy keeps `worker-src 'self' blob:` for the Vite server; it never ships.
- **Idle footprint (one worker, shipped caps: host max 2 workers, 60s idle termination, max 4 loaded recipes/worker, one active job/worker).** Chunk: 592,777 bytes (133,539 brotli / 219,114 gzip), identical hash in web, unpackaged and packaged builds. Heap: `performance.memory` is not exposed in dedicated workers, and a page CDP session measures the page heap, so the browser spec attaches to the worker's own target (`Target.attachToTarget` non-flattened, messages routed with `Target.sendMessageToTarget`; Playwright's `CDPSession.send` third argument is options, not a session id), proves it is a `WorkerGlobalScope` with no `document` via `Runtime.evaluate`, then reads `Runtime.getHeapUsage` after one load+run. Three local runs (macOS arm64, 2026-12-14, chromium headless): used 3,079,248 / 3,079,248 / 3,079,384 bytes (~2.94 MiB), total 7,733,248 / 7,733,248 / 7,471,104 bytes (7.13–7.37 MiB), embedder 773,712, backing storage 794,937; the spec asserts used < 16 MiB, > 0, total ≥ used and the worker-global identity. With the shipped cap of 2 workers, worst case two idle loaded workers hold about 6.16 MB used JS heap (2 × ~3.08 MB; ~5.87 MiB), at most ~15.5 MB reserved V8 heap (2 × 7,733,248 B; 14.75 MiB) plus ~3.1 MB embedder+backing — well inside the existing caps, so no cap change. A constrained-phone trace remains unmeasured (no device here); that S7 residual stays open.
- **Deferred, explicitly (rulings recorded).** Install-document parsing (≤64 KiB `validateRecipeDocument` in the renderer review flow, `prepareRecipeInstall`) does not move into the worker in S7b (ruling `mxny72q4-70dfaa6173f2`, ledger #21721): the review dialog consumes the parsed review synchronously through the install policy/digest flow, and moving the parse would force a new RPC kind plus a redesigned review handoff for no behaviour gain this stage; S13 owns the install/trust redesign where this belongs. `clock.now`/`log` (and cache/token) broker kinds are not added (ruling `mxny74vl-1ec18e246751`, ledger #21722): the engine's `now` is an internal synchronous deadline check only (the worker runtime already accepts an injected clock for tests), and no recipe, host or UI consumer emits or reads a log/clock capability — unused RPC surface would be dead weight and a new leak path to bound. Both wait for a real consumer (S13/S14/S15 boundaries).

## Chapter identity and content language (S8, stage 1)

- **One language codec.** `@app/shared` `language-tags.ts` canonicalizes the narrow BCP-47 shape the app
  accepts (language, optional script, optional region, up to two variants) without `Intl` exceptions, so a
  display name like `Spanish` is never stored as a code and `unknown` becomes the explicit `und` sentinel.
  It normalizes ordered lists, matches a base filter to its script/region variants, and never treats `und`
  as English or as "all". Provider quirks stay in provider data: a recipe declares `languageAliases`
  (e.g. `es-la` → `es-419`) and the app keeps no table.
- **Release identity.** `ProviderChapter` and the app `Chapter` gained optional `releaseId` and
  `language`; recipe chapter maps accept `releaseId` and `language`. The engine deduplicates by release
  (falling back to the request id), sorts by number then release for a deterministic result, and
  canonicalizes the language at the boundary. MangaDex code/recipe mapping now carries
  `translatedLanguage` and stops collapsing equal numbers. App chapter ids are minted from the release
  inside the provider namespace; page ids key on the release, not the raw request id.
- **Storage.** Migration `0013_chapter_release_identity` adds `chapters.release_id` (backfilled from
  `provider_chapter_id`) and `chapters.language` (`und` by default), drops the unique
  `(mapping, index)` index and adds a partial unique `(mapping, release_id)`, plus `(mapping, index, id)`,
  `(manga, index, id)` and `(mapping, language)` indexes. A legacy row whose provider id repeats at
  another number is kept but left unresolved instead of being deleted; the upsert adopts a sole
  unresolved row at the same number, never retargets a resolved release, and refuses to guess between
  several releases. A matching release keeps the local id and its progress.
- **Windows.** `listChapterWindow` takes a tuple cursor (`afterIndex` + `afterId`) so one-row windows
  visit every release exactly once across ties, and an optional `languages` filter. The data-host
  procedure schema carries both. `createChapterWindowCollection` still sends only the index cursor until
  the per-surface migration moves a real chapter list onto it.
- **Sync.** The portable `chapter_read_state` key now uses the release id when a row has one; the payload
  keeps the raw request id for local attachment. The key builder and wire shape are otherwise unchanged.
- **v1 compatibility.** RPC/result changes are additive: a v1 chapter result with neither field still
  validates and executes, and the digest still hashes only the recipe document. Golden fixtures pin
  `comick`/`html-fixture`/`mangaupdates` digests; the `mangadex` example's digest was re-pinned because
  that document now maps `language` and `releaseId`.
- **Deferred.** The atomic content selection and settings landed in stage 2 (next section);
  `ProviderDetails` original/available/translated languages, `{language}` request parameters, v2 grammar
  and paged feeds (S9); the language-aware chapter UI, grouping alternate releases and the window
  collection cursor (S12); typed backup language fields and the v5 codec (S11); sync apply matching by
  release when a source's raw id diverges (S16).

## Content selection and language settings (S8, stage 2)

- **One atomic choice.** `@app/shared` `content-selection.ts` defines `ContentSelection = all | only <ordered
  tags>` and `ProviderContentSelection = inherit | ContentSelection`. `all` is a discriminant, never an empty
  list, an invented BCP-47 tag or `undefined`; `und` stays unknown. Parsing is total and returns `undefined`
  for malformed input, and the app setting and provider setting are each one JSON value — one app-settings
  field and one provider field — so no write or sync can leave a half-changed selection. A provider override
  stores `inherit`, not a copy of the app list.
- **Resolution.** `resolveContentSelection({ app, override, declaredLanguages })` collapses `inherit`, picks
  the provider override over the app choice, intersects an explicit list with declared source languages
  (symmetric base-tag overlap, so `pt` covers `pt-BR`), and returns a typed `noMatch` with the available
  choices when an explicit list has no overlap. It returns `languages: undefined` for `all`. A temporary search
  filter stays outside this function and applies on top of the result; it never writes back.
- **Settings shape.** `AppSettings.contentLanguages` replaces `preferredLanguages`; the default is the existing
  English `only` list. Reads adapt a stored legacy array to the `only` selection it meant (canonicalized,
  deduplicated, order kept) and the atomic value always wins when both exist. Writes store the new field plus
  a legacy array projection only while it is lossless (an explicit list whose tags are legal old codes); `all`
  and tags such as `es-419` are omitted rather than flattened. Old clients can still read a lossless row;
  a row with `all` is rejected by an old validator. The stored row survives, but the old app shows defaults
  for every app setting while it runs, and saving one there overwrites the row (S20 rollback floor). No SQL
  migration: the setting lives in the `app_settings` JSON blob, so the row is rewritten on the next save.
- **Provider key.** `ProviderSettingsValues.contentSelection` (`inherit | all | only`) replaces the provider
  `preferredLanguages` key. Records written before this stage are read as the `only` list they meant and
  rewritten in the new shape on the next save, with the same lossless legacy projection. MangaDex reads
  `contentSelection`: `only` filters collections and the chapter feed, `all` omits the language parameter for
  the documented full feed, and an absent/inheriting value keeps the historical English feed until S12 wires
  the app choice into provider calls.
- **Sync policy.** `app_settings.contentLanguages` is share-eligible; the legacy `preferredLanguages` is
  device-only. On the provider side only the host-owned `contentSelection` key is shareable (for every
  provider); a manifest cannot declare one. Pulled app and provider fields are validated before merge: the
  selection parses and is re-canonicalized, a retired/unshared key is acknowledged and dropped, and a value
  this build cannot read is held for a newer client. Writes enqueue exactly one field row carrying the whole
  value. Existing S4/S5 custody rules are untouched — no credentials, tokens, health or enablement enter the
  new records, and no new wire collection or hosted migration was added.
- **Consumers.** `listChapterWindow` matches each language filter tag like `contentLanguageMatches` (base tag
  covers script/region variants, specific tag only itself, `und` only itself), and
  `createChapterWindowCollection` accepts the resolved `languages` so the per-surface move in S12 can pass the
  effective choice. The app settings page and onboarding edit the atomic choice (scope select plus the
  existing chip editor), and the provider settings form edits inherit/only/all with the same rows and save
  status patterns. W3.5's search language combobox remains a temporary filter; it is not persisted and does
  not mutate either stored value.
- **Left for later stages.** Per-operation recipe language modes, `{language}` parameters, v2 grammar and
  paged results (S9); the app-level resolution injected into provider calls, language-aware chapter grouping
  and the real chapter list binding (S12); backup v5 language fields and atomic choice (S11, which also makes
  new-shape files readable by the prior release); sync apply matching by release where a source's raw id
  diverges (S16).

## Recipe contract v2 (S9)

- **Discriminated version.** `schemaVersion: 1` keeps the frozen S7/S8 validation, request, result and engine path; `schemaVersion: 2` is a new strict schema accepted by the same shipped worker (`RECIPE_ENGINE_VERSION` 2, RPC still 1). The canonical digest still hashes only the document, so every pinned v1 golden digest is unchanged; v2 gets the same key-order-stable digest definition.
- **Request grants.** A v2 operation declares `request.method: "GET"` explicitly and its URL template is the reviewed path/query plan. Before I/O the host rebuilds the allowed full origin (default https port only), decoded path segments (rejecting encoded separators, dot segments and double-encoded traversal), query names/literal values (rejecting raw/decoded semicolons, CR/LF, raw whitespace/control and fragments), declared headers and language value counts from the document; a path, query, header or language count outside it fails `extensions.recipe.grant.denied` with no gate acquisition and no fetch (RPC URL-parse rejections are mapped to the same host grant refusal). Declared domains, GET-only and redirect checks remain independent, and redirect final URLs use the same URL/origin rules.
- **Language modes.** `none`, `one`, `repeated` and `full-feed` consume the resolved `ContentSelection`. `one` refuses `all` or a longer list; `repeated` puts one query value per tag (for `all`, the document's canonical languages) with a 16-value bound; `full-feed` is chapters-only, requires `localFilter: "chapter-language"`, omits the parameter and filters mapped chapters locally. Upstream wire codes come from `languageAliases`; the engine appends values structurally with `URLSearchParams`. This replaces the old MangaDex-only "`all` omits the language param" special case: the behaviour is now declared per operation.
- **Paged feed.** A v2 chapter result is `{items, complete, next?, reason?}`. The engine follows page/offset/cursor pagination for at most 20 requests and 2,000 raw rows, deduplicates every page by `releaseId` (falling back to `chapterId`), stops a repeated cursor as `no-progress`, returns partial mapped rows plus a retry continuation on a mid-feed transport failure, and hands back an opaque bounded continuation for page/row caps. Tokens bind `(providerId, recipeDigest, operation)` with a truncated SHA-256 binding and integrity checksum; the host validates before creating a worker and the worker validates before any request, so cross-provider and bit-flipped tokens fail `continuation.invalid` with zero calls. An over-bound token (for example a 510-char cursor) returns `complete: false`, reason `continuation-too-long`, no `next` and a valid RPC result.
- **Budgets.** `RECIPE_RPC_LIMITS.requestsPerJob` is 20 and a job may receive 8 MiB across its requests; the host keeps a true sliding per-provider request/byte window (60 requests / 32 MiB / minute default, events decaying independently) and counts successful and non-2xx bodies, read capped to the remaining budget, before outcome classification; over-budget bodies are discarded with `limit.budget`. The watchdog, cancellation, staleness and no-write-on-block rules are unchanged.
- **Provider seam.** `ProviderContext.contentSelection` and `RecipeRuntimeRunContext.contentSelection` carry the resolved choice; only v2 documents receive it. `createRecipeProvider` returns the accumulated v2 feed items until S12 consumes `next`; the paged result is available at `runRecipeOperationPage` and over RPC.
- **Deferred to later slices.** `firstWhere`/`sortBy`, named path/split/base64 transforms, the extended CSS subset, browse latest/popular sections, multi-step plans, POST/state transport (S14b), the host-side per-op route policy (S14a owns the gateway), expiring at-home locator refresh (S14b/S15), `ProviderDetails` language typing, and the UI/query consumption of `next` (S12). No DB/schema change: chapter windows and release dedupe already landed in S8.

## Recipe migration and typed operations (S15 slice)

- **Typed operation path, end to end.** Bundled MangaDex names its reviewed operation on every request (`search`, `detail`, `chapters`, `pages`; browse collections use the reviewed `search` plan): `ProviderRequest.operation` → `createProviderRequestClient` fetch init → `createProviderFetch` → `PlatformProviderRequest.operation` → web adapter `gatewayFetchUrl?operation=` → gateway `policy.evaluate` direct plan selection. The recipe host attaches `job.operation` from the validated RPC tuple, never a client-chosen key; the worker stays token-free and host pre-I/O grants are unchanged. The provider fetch seam validates an operation against the contract-types allowlist before creating a request: an absent operation keeps the legacy untyped path, while a present-but-invalid value fails closed typed (`platform.invalid-request`, `field: operation`, zero network) instead of silently dropping to URL inference. Gateway inference over URLs remains only as the deterministic first-validate fallback for untyped legacy callers (declared order, fail-closed no-match, disabled match reports `route_disabled`); a typed operation mismatch is a typed `plan_denied` with zero upstream traffic and never falls back or widens.
- **Recipe migration.** `examples/mangadex.recipe.json` is migrated to `schemaVersion: 2` with explicit GET grants and declared language modes: search `repeated` on `availableTranslatedLanguage[]`, chapters `full-feed` + `localFilter: chapter-language` (no fixed `translatedLanguage[]=en` literal), detail/pages `none`. The frozen v1 document is preserved at `fixtures/mangadex/v1.recipe.json` (old golden digest `07b7a9fd…6267be` still pinned); the migrated example digest is `ff77a419…22020e`. `comick`, `html-fixture` and `mangaupdates` stay v1: they need no v2-only language/paged-feed feature and v1 is the parity/HTML/search-detail proof; their v1 digests are byte-identical.
- **Grant-plan parity.** The migrated MangaDex example runs every operation against the recorded fixtures, emits requests that validate against its own v2 host grant and the gateway-compiled reviewed plan, declares capabilities equal to its operations, appends only declared search language values and omits the chapter language parameter for full-feed. The migration parity test compares every operation's normalized result with the frozen v1 document's golden output.
- **Gateway policy.** `gateway/policy.json` entry/document version is aligned to the bundled manifest (`0.1.3`) through the owner-reviewed policy mechanism with recomputed canonical digest `fb7e7953…53412b`; gateway tests pin the digest, manifest-version agreement and fixed registry output.
- **S9 deferred grammar stage boundary (conservative reading).** Proposal §S15 scope does not assign grammar wording; App.A §A.5 T2 remains the S9 follow-up. `firstWhere`/`sortBy`, named path/split/base64 transforms, the extended CSS subset (`:not`, `:nth-child`, sibling, `:contains`, `:has`), declared browse latest/popular sections and multi-step request plans are **not implemented in S15** and have no silent stubs: the strict v2 schema rejects them typed as `extensions.recipe.invalid` before any request (pinned by `deferred-grammar.test.ts`). They wait for a replay fixture, complexity proof, real consumer and the S17/P8 contract freeze. Bundled-MangaDex retirement and the full §S15 cutover (inert legacy rows, decline/reinstall flows, restore guard, external signed catalog, packaged/live proof) are not part of this slice; S13, S14b/c and S16 are untouched.

## Backup format v5 (S11)

- **One codec, v1-v5.** `@app/shared` `backup.ts` / `backup-schema.ts` accept schema versions 1-5 and
  migrate legacy v1-v4 through one canonical adapter before validating against the v5 model. New exports
  write v5. A v5 document carries `sourceReferences` (safe reviewed references: `providerId`, `name`,
  `version`, optional public origin-root `sourceUrl` without credentials/query/fragment/path and `hasRecipe`; never raw
  install rows, recipes, approval flags, enablement, health, warnings or private locators), typed
  `BackupChapter` fields (`providerChapterId` raw request id, nullable `releaseId` stable release identity,
  canonical `language` with `und` default), and typed provider `contentSelection` overrides through the
  shared `ContentSelection` parser. The app-settings section is the shareable projection of
  `validateAppSettings` (explicit content, provider errors, content languages, motion/transparency, locale);
  device-local DNS/cache/low-memory settings are omitted from v5 files and stay local.
- **Cross-version semantics.** A pre-S8 v4 document without chapter language/release fields restores as
  `language: 'und'`, `releaseId: null`, `providerChapterId` retaining the legacy raw id; legacy
  `preferredLanguages` app/provider arrays are adapted through the canonical read adapters; same-number
  translations with distinct releases/languages restore (the old preview slot rule was replaced by a
  release-id duplicate check). Older apps reject v5 explicitly at the schemaVersion union; a frozen copy of
  main's v4 schema proves no silent narrowing. A legacy backup's embedded install rows become safe source
  references shown at preview only and never promote an install or binding; local installed extensions stay
  untouched.
- **Restore whitelist.** Only shareable S8 policy fields restore: app settings (`explicitContent`,
  `showProviderErrors`, `contentLanguages`, `reduceMotion`, `reduceTransparency`, `locale`) and the host-owned
  provider `contentSelection` key. Unknown/device/credential/health/rate-limit/provider-specific keys are
  refused and reported as typed `refusedSettings` and `restore.setting_field_refused` preview warnings (no
  values included); local non-allowlisted settings stay intact instead of being overwritten. A manifest's
  `settingsSupport` cannot widen this list. App settings writes merge onto local device fields through
  `storedAppSettingsValue`; provider selection writes merge onto the local provider record.
- **Export/round-trip.** Export reads live SQLite state: typed chapter language/release, typed provider
  selections from the shared stored-record adapter, sorted source references and normalized reader settings.
  Export→wipe→restore→export is byte-identical over persisted fields (integration test asserts equal JSON
  after removing `sourceReferences`); `sourceReferences` are export-device annotations shown at preview and
  intentionally not carried or persisted by restore, so a re-export on the restored device has `[]` (the
  test also proves non-empty references are dropped and no install/reference rows appear). Canary secrets
  planted in sync auth, raw app settings, provider settings and an installed recipe never appear in the v5
  document or restored rows.
- **Bounds and safety.** New fields are bounded (language tag 35, releaseId 256, providerChapterId 1024,
  public locator 2048, selection list 32 tags) and malformed v5 fails typed before any DB write; restore
  remains one transaction and preview/confirm UX is unchanged. No SQLite migration was needed (0013 already
  covers chapters).
- **Conservative readings.** S10 appearance persistence is not in this base tree, so v5 carries the current
  canonical app-settings projection (a future `appearanceMode` shareable key flows through the same codec
  once added). No `identityAliases` shape exists yet; existing identity `mergedFromIds` and mapping IDs are
  preserved unchanged. S16 cross-device/remote completeness is untouched; downloads, cache and page bytes
  remain unbacked-up. No pre-existing total backup byte cap exists in the codebase (audit DATA-038 keeps
  JSON parse bounds), so bounds are per typed field.

## S13 signed descriptor/catalog core (slice)

- **Scheme.** Detached Ed25519 over versioned canonical bytes: the
  `mangaverse.descriptor.v2` domain prefix, a newline and the S9 canonical
  document text (sorted keys, arrays in place) of the descriptor with
  `signature` removed. Recipe descriptor fields: `formatVersion`,
  `descriptorType`, `registryId`, `publisherId`, `providerId`, `version`,
  `revision`, `keyId`, `digest`, `artifactLocator`, `minHostVersion`,
  `validFrom`, `validUntil`, `declaredDomains`, `permissions`, `operations`,
  `languages`, `contentFlags`, `signature`. Ed25519 WebCrypto raw import and
  verify was exercised on Node 25.9 and workerd 2026-12-03; unsupported
  runtimes refuse typed (`extensions.catalog.crypto_unsupported`) instead of
  skipping.
- **Verification boundaries.** Gateway `policy.json` entries require
  `publisherId`/`keyId`/`signature` and the bundled MangaDex entry is signed;
  unsigned legacy entries fail closed (`plan_verification_failed`, zero
  upstream). `/registry/<id>/<revision>` returns the public metadata plus
  `signedDescriptor` and verifies end to end in tests. Client install/review
  verifies signed bundles/descriptor URLs before review, shows verified
  publisher/key/revision (or explicitly unverified for unsigned manual desktop
  recipes), refuses tampered/unknown/revoked/unsupported typed before any
  artifact fetch, and registry import verifies entries at URL preview (pasted
  preview verifies signed entries asynchronously before showing publisher/key/
  revision, with legacy entries explicitly unverified) and at import/install.
  Descriptor/artifact agreement is exact on digest, identity,
  domains, permissions, operations, languages and content flags.
- **Trust lifecycle.** Trust roots ship public keys only (no private key
  material in the repo or shipping fixtures); signing tests use throwaway
  runtime keys and independent Ed25519 RFC 8032/golden vectors. Key rotation is
  a signed `mangaverse.key-rotation.v1` statement chained from a trusted key; a
  revoked key/digest fails closed typed. Device-local trust records store the
  highest accepted descriptor revision per `(publisherId, providerId)` in
  `app_settings` under the unmarked `extensions.catalog.trust-state` key
  (sync policy keeps it device-only), so replayed older signed descriptors are
  refused `extensions.catalog.revision_rollback`. Signed installs refuse an
  unsigned recipe update.
- **Bundled reference key.** `gateway/policy.json` and the client
  `OFFICIAL_CATALOG_TRUST_ROOT` ship the public key
  `mangaverse-slice13-reference` (`wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k`);
  its private half was generated transiently, never committed. This is the
  slice reference key, not the owner's production key ceremony. Gateway env
  `GATEWAY_TRUST_ROOT` accepts owner-injected public trust root JSON.
- **Stage boundary/residuals.** External catalog distribution/bucket, persistent
  revocation feed/owner rotation ceremony, runtime job-start revocation checks
  beyond install/update verification, full publisher diff fields in the update
  UI, and S18 conversion of extension component copy to Lingui catalogs remain
  follow-ups; no catalog recipe document is bundled and S1 explicit confirmation
  is unchanged. Custom desktop first-import TOFU fingerprint recording, explicit
  out-of-band key verification UI and manual publisher-key entry landed in the
  slices below.

## Custom registry TOFU fingerprint trust (S13 residual)

- **Fingerprint.** `publisherKeyFingerprint` computes
  `base64url(SHA-256("mangaverse.publisher-key.v1\n" + JCS({algorithm, keyId,
  publicKey, publisherId})))` (43 characters); the display form truncates to
  128 bits (first 16 bytes) and groups 4 characters for comparison, e.g. the
  reference key is `dBGr IDHr iRri GJrs BWMU 8Q`. `publisherKeyFingerprintText`
  and bytes are exported for goldens/tests; no private material is accepted or
  stored.
- **Trust lifecycle.** Device trust state (`extensions.catalog.trust-state`,
  unmarked `app_settings`, device-only sync policy) gains `pinnedKeys` keyed by
  `publisherId/keyId`, each holding the public key record, full fingerprint,
  `trusted`, `firstSeenAt`, optional `verifiedAt` and `rotatedFromKeyId`, plus
  `revokedKeyFingerprints`. First signed use of an unknown custom key from a
  registry `publisherKeys` list or signed recipe envelope records an unverified
  pin (`status: first-use`, returns `requiresKeyTrustPrompt: true`); preview
  verification stays pure and import/prepare persists it. Same fingerprint
  later proceeds silently (`pinned-unverified`/`trusted-custom`, no new
  prompt). `trustCustomPublisherKey` is the explicit out-of-band confirmation:
  it requires the confirmed fingerprint to match the record, marks the pin
  trusted and adds the key to `customKeys` without installing anything; it is
  separate from install/import confirmation. `pinCustomPublisherKey` records an
  unverified/manual pin. A presented key with the same `publisherId/keyId` but
  a different fingerprint refuses typed `extensions.catalog.key_substitution`
  with the possible MITM warning and both fingerprints; new unrotated key ids
  under an existing publisher are refused the same way. A rotation record whose
  `mangaverse.key-rotation.v1` statement chains to a trusted/pinned key updates
  the rotated-to fingerprint (`rotatedFromKeyId`) and inherits trust without a
  second OOB prompt (unverified pins inherit unverified). Revoked key ids,
  revoked fingerprints (including rotation-chain anchors) and revoked records
  refuse `key_revoked` before trust; trust-state deletion loses the pin (fresh
  TOFU) and tampered state fails closed `trust_state_invalid`.
- **UI/tests.** `KeyTrustPrompt` shows publisher, keyId, grouped fingerprint,
  status and a distinct “Trust this key” action in `RegistryImportDialog`,
  `RecipeInstallDialog` and `InstallProviderDialog` previews for custom keys;
  official root keys never render it, and unsigned manual recipes stay
  unverified and never record trust. `catalog-tofu.test.ts`, component tests,
  `useRecipeInstall`/route tests cover goldens, first-use, substitution,
  rotation, revocation, tamper/deletion, sync classification and the separate
  confirmations. Extension component copy is plain English until S18 Lingui
  conversion (no Lingui runtime in `@app/extensions` yet).

## Manual publisher-key entry (S13 residual)

- **Core path.** `previewManualPublisherKey` validates the strict manual shape
  (`publisherId`, `keyId`, `publicKey`; no unknown/private fields, canonical
  base64url for 32 Ed25519 bytes), derives the fingerprint through the same
  `publisherKeyFingerprint` / display derivation and reports official,
  already-trusted, saved-pin or new-key status without writing. It refuses
  `key_substitution` with both `pinnedFingerprint`/`officialFingerprint` and
  `presentedFingerprint`, plus `key_revoked` and `publisher_key_invalid`
  (private/PEM material has `details.reason: 'private_key_material'` and is
  never echoed or stored). `trustManualPublisherKey` requires the exact full
  `confirmedFingerprint` (case/whitespace significant, `key_fingerprint_mismatch`
  otherwise) then delegates to the S13 `trustCustomPublisherKey` lifecycle, so
  official keys are a no-op, re-entry is idempotent and trust lives in the same
  unmarked device-only `extensions.catalog.trust-state` setting.
- **UI surface.** “Trust a publisher key” in the Extensions “Add source” menu
  opens `ManualPublisherKeyDialog` from the `?key=1` route intent, reachable
  without any registry document. `@app/extensions` owns the dialog copy in
  English (S18 Lingui residual stands); `useManualPublisherKey` keeps preview
  and trust in mutations (no new `useState`/`useEffect`). Previewing computes
  and shows the grouped fingerprint first; “Trust this key” is separate and
  passes the preview’s full fingerprint as `confirmedFingerprint`.
  Official-root keys show an Official notice with no trust action, already
  trusted re-entry shows Trusted with no prompt, substitution/revocation errors
  render typed (both fingerprints for substitution), and the install dialog’s
  route `onTrustKey` stays unwired because manual manifest installs still carry
  no `signatureKeyTrust`.
- **Tests.** `manual-publisher-key.test.ts` covers golden derivation/purity,
  strict/private/PEM refusals with no write, mismatch guard, trust
  persistence/idempotence, substitution, revocation, official no-op and tamper
  state; `ManualPublisherKeyDialog.test.tsx` covers preview/trust separation,
  official/trusted states, error fingerprints and dismiss-without-write;
  `ExtensionsPage`/route tests cover the menu item, `?key=1` wiring, exact
  fingerprint pass-through and substitution error details.

## Desktop transport v2 (S14b)

- **Declared desktop-only methods.** v2 recipes may declare `GET`, `HEAD` or `POST` per operation. POST bodies are bounded (`form`, `json` or a pinned read-only named `graphql` query with typed variables; mutation/subscription/batching/fragment/introspection and caller-chosen content types are rejected). The request plan validates method, origin/path/query, literal headers, body shape, language and declared context/state before I/O, and the host returns a canonical body/content type. Web and gateway paths stay GET-only end to end: `validateRecipeRequestIntent` on the web surface and the platform web adapter refuse non-GET/body/context/state declarations before any network call, regardless of what a recipe declares.
- **Main enforcement.** `syncProviderNetworkAllowlist` mirrors each installed recipe's reviewed v2 operations into `ProviderNetworkRegistration.transport` with its digest. Desktop main validates every IPC request against that per-install policy (operation, method, URL template/path/query, headers, exact POST content-type/body shape and size, slot/state declarations) before any dial, beside the existing domain allowlist, DNSSEC-style address pins and SSRF checks. Legacy code providers without a recipe policy stay GET-only on declared hosts.
- **Context headers and redirects.** Recipes declare `contextHeaders` by name only (`referer`, `origin`, `user-agent`); main derives the values from the reviewed source URL without query/fragment, the validated target origin and the truthful app user agent, overriding/refusing caller-supplied copies. GET follows up to five hops, HEAD stays HEAD with no body (`readBody: false`), and POST never follows a redirect or downgrades to GET (`network.redirect-refused`). Context headers strip on every redirect, credentials across origins.
- **Isolated slots and partitions.** `provider-session-store.ts` holds host-only cookie jars and named token slots keyed by the per-install partition `persist:mv-provider-<id>-<digest>`; cookies honour host-only exact-domain, path, Secure and expiry and responses keep the filtered header list. When an operation declares `state.cookies`, every followed redirect hop's `Set-Cookie` is captured against that hop's own URL before the next hop, the next hop's Cookie header is rebuilt from jar cookies matching its own URL (path/Secure/domain per hop; cross-origin stripping composes with previously stored cookies for the new origin), refused POST redirects capture nothing, and a chain is refused typed with `network.cookie-limit` when it exceeds the per-cookie size bounds (8 KiB header, 4 KiB value, 128-byte name) or the 16-header per-chain cap. Undeclared operations capture nothing at any hop and raw `Set-Cookie` never reaches the renderer. Persistence is sealed through S4 safeStorage (memory-only and no files when unavailable, with the Linux weak-backend guard). `provider-partitions.ts` materializes an Electron `session.fromPartition` per install; digest rotation, uninstall and revoke clear the old partition and session slots. Token slot storage/injection is host-side; there is no recipe `prepare` extraction operation yet (no consumer).
- **Budgets and errors.** The host charges POST request-body bytes before I/O and HEAD response header bytes instead of body bytes against the per-job 8 MiB and rolling provider byte window; errors stay typed/redacted (`network.request-denied`, `network.redirect-refused`). No audit-log surface change.
- **At-home locator refresh deferred.** S9 left expiring page locators open; v2 has no expiry metadata or explicit expired-locator signal, and the proposal forbids refreshing on blanket 403/challenge. A later slice should add a typed expiry/locator identity + one bounded re-resolve via the `pages` operation (reapplying origin/rate/revision policy, re-resolving once, no reader disruption) when a real consumer and replay fixture exist.
- **Tests.** `transport-v2.test.ts` covers schema/plan/engine matrices and body smuggling; `recipe-runtime-host.test.ts` adds desktop/web surface, POST budget and HEAD header-budget cases; desktop `main-process-fetch-transport.test.ts`, `provider-transport.test.ts`, `provider-session-store.test.ts` and `provider-network-ipc-transport.test.ts` cover redirect rules, method/header/path/body denial matrix, main-derived context headers, partition/cookie/token isolation, rotation/revoke, sealed-restart persistence and redirect cookie chains (per-hop host/path/Secure carry, cross-origin composition, Max-Age deletion, same-name override, undeclared zero writes, POST refusal zero persistence, count/size typed limits, loopback hop capture); platform covers partition naming and web GET-only. No sync change and no DS edits.

## Image format codec gate (S14c)

- **Measured capability evidence.** Shipped desktop is Electron 45.6.2 / Chromium 156.0.8078.129 (Node 24.23.0). A runtime probe on 2026-12-15 decoded a self-generated 4x4 AVIF fixture at 4x4 through both `createImageBitmap` and `HTMLImageElement`; raw (`FF 0A`) and boxed (`JXL ` signature box) JXL bytes failed both decoders. Electron `nativeImage` decoded PNG but returned empty for AVIF, so desktop display downscale keeps serving the original AVIF through the existing resize fallback. Web surfaces probe AVIF at runtime with the same 4x4 fixture (dimensions must match); Node/jsdom without `createImageBitmap` reports baseline JPEG/PNG/GIF/WebP only. No JXL decoder dependency was added (proposal §A.6/A6 and S14c exit: no new decoder included).
- **JXL go/no-go.** JXL is a typed refusal on every shipped client (`image.unsupported-format`), never a broken image or fetched/stored page. A future target with measured native JXL support must supply a verified fixture probe before the capability profile can admit it. Kagane remains conditional on S14b/c and its server-provided format negotiation; no server format parameter/negotiation surface exists in the recipe contract yet.
- **Byte sniffing and gate.** `@app/shared` `image-codec` sniffs magic bytes from at most 64 header bytes (JPEG, PNG, GIF, WebP, AVIF `ftyp` avif/avis including compatible brands, raw JXL, boxed JXL), refuses truncated/corrupt/HEIC/HTML bytes, refuses a specific declared image MIME that disagrees with the bytes (`image.mime-mismatch`), and intersects recognized formats with the surface profile (`image.unsupported-format`). Generic declarations such as `application/octet-stream` still rely on the sniffed bytes. Gateway policy resources remain a profile-agnostic compiled allowlist (`contentTypes: ["image/*"]`); the client gate checks the actual response bytes against the runtime profile, so no dead plan-intersection helper is shipped. Errors carry only allowlisted format names, never server text or URLs.
- **Enforcement surfaces.** Desktop main gates in `pageImageGate`/`provider-network-ipc.status storeFetched` and `page-store.put` before writing the page store or serving `page://`; typed gate errors cross IPC as `image.unsupported-format` / `image.mime-mismatch` / `image.unrecognized-format` and page-store IPC preserves them. **Legacy desktop rows:** `page-store.urlFor` and `page-store.resolve` byte-sniff the stored blob's first at most 64 bytes with the recorded sidecar MIME as declared before issuing a `page://` URL or serving it (`urlFor` throws `ImageGateError` typed with no URL; `resolve` refuses 415). Mechanism/cost: one `O_RDONLY|O_NOFOLLOW` open plus a positional `handle.read` of 64 bytes at offset 0 and close per resolution/serve; the full blob is never loaded for the gate. Supported legacy rows resolve exactly as before; a lying JXL-bytes/jpeg-metadata row fails typed `image.mime-mismatch` and a non-image row fails `image.unrecognized-format`. Web gates in the cache before blob storage/object URLs: page fetch/store/cached-blob reads (`page-cache-store`), cover fetch/store/cached-blob reads and desktop cover URL resolution (`cover-cache-store`), and the registry/decode pool consume typed outcomes. The decode pool releases a gate-refused slot without acquiring a URL or calling the decoder; download prefetch refuses unsupported bytes before a complete row is written and records the typed failure code.
- **Legacy listing / completion semantics.** `listCachedChapterPageIndexes` always applies the recorded-MIME metadata gate first (legacy `image/jxl` rows are never counted cached even without an adapter). With an adapter it also verifies bytes using the same gate as cached display: URL-serving desktop rows go through main's bounded 64-byte header gate during `resolveUrl`, and byte-serving web rows gate the blob already loaded for the existence check (no extra read). Without an adapter the listing remains a metadata-only cache hint; completion callers (downloads, offline listing, verified prefetch, reader offline pages) pass the adapter, so lying-metadata rows are excluded from cached-complete there. `prefetchPageToCache` no longer returns typed failure for an existing unsupported/lying row: it falls through and re-fetches through admission, replacing the row when the source now serves supported bytes and returning the typed refusal if the source still lies. Prefetch with `verifyCachedBlobs: false` still applies metadata gating and uses the adapter-less hint, leaving lying-metadata rows to the serve-time typed refusal at display.
- **Reader/cache feedback and types.** `usePageObjectUrl` and `useCoverObjectUrl` expose the typed failure alongside `failed`; `CachedPageImage` renders a `StateFrame` + compact destructive `Alert` with Skip/Back (no Retry that refetches the same bytes) for format failures, while generic network failures keep the existing Retry/Skip/Back alert text. `CachedCoverImage` renders a compact typed cover fallback via `StateFrame` + `Alert` (aria-label carries the safe reason). `PageCacheFailureCode` gains `unsupported-format`, `unrecognized-format` and `mime-mismatch`; decode-ahead and downscale paths are unchanged for supported formats.
- **Gateway alignment.** `gateway/policy.json` resources keep `contentTypes: ["image/*"]`; the gateway still refuses undeclared response content types (`gateway/plan.ts`), and client-side gating independently refuses any undeclared/unsupported actual bytes. No gateway code or policy change was needed.
- **Tests/evidence.** `packages/shared/src/image-codec.test.ts` (sniff matrix including truncated/corrupt/HEIC/JXL raw+boxed, surface×format gate matrix, mismatch/unrecognized, redaction), `packages/platform/src/image-codecs.test.ts` (probe dimension checks, desktop profile, Node baseline), cache tests (`page-cache-store.test.ts`, `cover-cache-store.test.ts`, `page-decode-pool.test.ts`: typed refusals, no stored/object-URL leaks, pool release on refusal, legacy unsupported/lying rows excluded and re-fetched), desktop main tests (typed IPC/store refusal plus legacy stored-URL serve gate), UI tests (`CachedPageImage`, `CachedCoverImage`), and desktop/web E2E specs (`apps/desktop/e2e/image-codec.spec.ts`, `apps/web/e2e-production/image-codec.spec.ts`) serving local AVIF + mislabeled JXL fixtures and measuring renderer AVIF/JXL probes. No sync or design-system changes; no new `useEffect`/`useState`/`try-catch` baseline uses.
- **Residuals.** Codec support can still vary across real browsers/devices (WebKit/Firefox/mobile not probed in this slice; runtime AVIF probe gates them conservatively). No valid full JXL decode fixture is shipped because the shipped profiles refuse JXL before decode; a future native-JXL feasibility spike needs audited packaging/caps. Format negotiation/fallback header selection remains server-provided and is not yet a recipe operation parameter.

## Sync completeness slice (S16 residuals)

- **Release-id apply matching.** `chapter_read_state` payloads now carry the stable `releaseId` when present alongside the raw `providerChapterId` (key remains mapping + `releaseId ?? raw`), including snapshot seeding for resolved chapters (raw-only legacy rows omit `releaseId`). Apply collects all present ids — payload release, payload raw, and the era-ambiguous key third component — resolves them by release/raw against local chapters, and attaches only when every id is consistent with one local chapter. A key release claim that disagrees with the raw-matched chapter (e.g. key R2, payload raw-b for local R1/raw-b), payload-vs-key release disagreement, ids resolving to different chapters, or an X1-era raw key matching neither current id are held pending with no write/echo; legacy raw-key and S8 release-key and S16 both-id records attach when consistent. HLC ordering is checked across all alias keys (incoming, canonical release key, raw key) for that local chapter: tombstones delete read state by key even when the server strips the payload, and a tombstone at one alias blocks stale replays at another. Equal-HLC alias conflicts are NOT held: they follow the S6 `(hlc, device_id)` total order (higher device wins, lower skips, same device first-wins) like the server merge; held covers only unknown/conflicting target resolution. Held pre-upgrade rows drain through the new matcher. The only remaining server duplicate is bounded to `chapter_read_state`: a legacy raw-id row plus the canonical release-id row for the same diverged chapter until the old client upgrades; local devices collapse them to one row and progress ordering picks the winner.
- **First-upload seeding.** `enqueueLocalSnapshot` expands provider settings into host-owned shareable fields (`contentSelection` only) using the shared legacy adapter for array-only records, and expands the global app-settings blob with the same validation/legacy adapter as live reads. The preview's `providerSettings` count matches the seeded field rows. Provider credentials, enablement, health, labels and device-only keys never leave; manifests still cannot widen the allowlist.
- **Tombstones.** Per-field setting deletes travel as `value: null` at a newer HLC. App fields reset to their canonical default inside a validated blob (a malformed scalar is refused recorded-as-seen instead of poisoning the blob); provider fields drop in place preserving local label/enablement/health. `deleteInstalledExtension` enqueues the provider-selection tombstone atomically with uninstall. Whole-record tombstones delete chapters/titles/tracking links by key. Server HLC merge, 180-day tombstone purge and S5 delete-my-data/revocation behavior are untouched.
- **Account change.** Per-account isolation of outbox/acked/pending/setting-state/cursor is covered by tests across a second sign-in with keep/upload/remove-previous; device-local S13 trust state stays local and out of snapshots/pushes. Explicit upload remains the user's consent to upload the device library.
- **Old-client bounds.** Raw-key chapter rows converge through raw/backfill matching; legacy `preferredLanguages` and malformed selection shapes are acknowledged and ignored; pre-S8 clients cannot attach diverged raw ids (held) and pre-S8s2 clients cannot read atomic selection shapes/null tombstones (forward bound). Held rows drain after upgrade.
- **Stage boundary/residuals.** `saved_searches`, `extension_registries` and `installed_extensions` portable metadata projection/local desired-membership intent cache remain unimplemented and held on pull (no raw manifests/authority in wire data); no SQL/schema migration was needed. `manga_titles`/`tracking_links` snapshot seeding and normal mutation enqueues stay as in the base (apply/tombstone paths only). No E2E flow changed beyond the preview's extra "Provider settings" row.

## Deferred recipe grammar expansion (S9 T2 mapping core)

- **Landed v2-only grammar.** `firstWhere`/`sortBy` JSON map selections (typed literal equality, static bounded paths, stable deterministic sort with missing keys last, `order`/`select`, combination order sort-then-filter), the `path-segment`/`split`/`base64`/`base64-decode` transforms (strict descriptors, pure/bounded 16 KiB input and 8 KiB output, no eval/regex/network), and the extended CSS subset (`:not(<compound>)`, `:nth-child(<n>|odd|even|An+B)`, `+`/`~`, `:contains`, `:has(<compound>)`) with parse-time rejection of nested/recursive pseudo arguments and one shared node/text budget across outer and inner walks. All syntax is v2-only: v1 documents reject it typed as `extensions.recipe.invalid` and keep byte-identical behavior/digests. Bounds reuse typed `extensions.recipe.limit.*` codes (`limit.items` for selection list/comparisons, `limit.string` for transform input/output, `limit.selector` for shared selector node/text budgets); no new error namespace, no RPC shape change, no gateway policy change, no worker network/token change.
- **Still deferred with typed rejection retained.** Multi-step request plans (`request.steps`/operation `steps`) and proposal T2's literal `replace` transform. Design note: multi-step needs pre-I/O per-step grant validation, shared 20-request/8 MiB/time budget, typed `${stepN...}` references, continuation step-index/state binding and no POST redirect replay, which needs RPC/plan-shape design. `deferred-grammar.test.ts` pins the remaining rejections. Declared browse latest/popular sections landed in the following slice (below).
- **Evidence.** `deferred-grammar.test.ts` inverted to acceptance for implemented constructs while retaining multi-step rejection; `grammar-v2.test.ts` covers schema accept/reject matrices, v1 rejections, pinned engine goldens, HTML extended selector/transform goldens, bound denials and a v1/v2 absent-construct byte parity check. Digest-golden suite (comick/html-fixture/mangaupdates + frozen MangaDex v1) passes unchanged; S17 external adapters and multi-source proofs are untouched.

## Browse sections (S9 deferred browse + S12 Discover consumption)

- **Declared v2 grammar.** `browseLatest`/`browsePopular` are explicit v2 operation kinds reusing the request/pagination/language/map grammar (search map fields; GET-only; `none`/`one`/`repeated` language modes; `full-feed` rejected typed). A v2 document may add `sections: { latest?: { operation: "browseLatest" }, popular?: { operation: "browsePopular" } }`; each section must reference its matching declared operation/capability. Missing template/map fields, non-GET browse methods, wrong/generic-search sections and any v1 browse syntax are rejected typed as `extensions.recipe.invalid` before I/O. The mapped MangaDex example and every frozen digest stay unchanged; a new `fixtures/browse/recipe.json` (with recorded pages including a duplicate id) covers browse.
- **Execution and grants.** The engine maps browse pages like search (`ProviderSearchResult` with `hasMore`), deduplicates repeated stable `providerMangaId` rows within a page (first wins), and resolves language modes from the resolved `ContentSelection` pre-network (one-language `all` fails typed `language.unsupported`). Browse jobs use the same host job budgets/watchdog/cancellation/staleness and host pre-I/O grant validation (`validateRecipeRequestIntent` against `operations.browseLatest|browsePopular`); a host denial makes zero fetch. Continuation tokens remain chapters-feed-only because `ProviderSearchResult` carries `hasMore`, not an opaque continuation. Worker stays token-free.
- **Capability/RPC/host/gateway plumbing.** `browseLatest`/`browsePopular` flow through `RECIPE_OPERATIONS`, `recipeToManifest` (`discovery.latest`/`discovery.popular`), recipe provider methods, RPC operation allowlists/result validation, desktop transport policy mirroring, and `PROVIDER_OPERATION_NAMES` typed operation selection. The desktop IPC `operation` schema validates exactly `PROVIDER_OPERATION_NAMES` (shared from `@app/extensions-sdk/contract-types`, no free-form regex), and the platform transport policy schema mirrors `browseLatest`/`browsePopular` beside the sibling operations so recipe transport policies round-trip through renderer/main registration and `authorizeProviderRequest` sees them. Gateway `PLAN_OPERATIONS` and operation-name validation accept camelCase browse operation names (fixed operation lookup preservation, not lowercasing) and compile browse ops from a reviewed document; `gateway/policy.json` is untouched because the bundled MangaDex descriptor declares no browse-op plan (its browse collections already use the reviewed `search` plan), so its digest stays `fb7e7953…53412b`.
- **Discover.** Recipe bindings derive `sections` only from the recipe's explicit `sections` declarations (operation + capability + declared operation required); an undeclared section is absent, never copied from a generic search. The existing capability filter still gates rendering; a typed content-selection no-match returns the empty section state without any browse call (and the provider seam throws `provider.content.no_match` pre-runtime). Bundled MangaDex keeps its hardcoded section list. `deferred-grammar.test.ts` inverted browse to acceptance while retaining multi-step rejection; digest-golden suite passes unchanged.

## Multi-step request plans (last deferred S9 grammar item)

- **Landed v2 grammar (`steps`).** A v2 operation may declare 1-3 ordered `steps` instead of `request` (canonical operation-level `steps`; `request.steps` stays a typed strict-schema rejection; `request` and `steps` are mutually exclusive; existing single `request` is an unchanged implicit step 0; browse operations stay single-request and v1 rejects all step syntax typed). Each step is its own reviewed v2 request plan (method, https origin/path template, params, headers, optional body/contextHeaders/state/timeoutMs) plus optional per-step `language`; operation-level `language` applies to the final step only when it declares none. Prior-step outputs bind through a typed param `from` containing exactly one bounded `${stepN.body.<field-path>}` reference (earlier step only, JSONPath-lite field path <=24 steps, no default together, primitive scalar strict type/bounds/enum; missing/mismatch/ambiguous typed before fetch). Bounds: `RECIPE_LIMITS.steps = 3`.
- **Execution, grants, failure, budgets.** The worker runs steps sequentially and sends each intent with `stepIndex` over the RPC (`ProviderRequest.stepIndex` -> platform IPC `stepIndex`). The host re-validates each final intent URL/method/query/header/language/body against the selected step's plan pre-I/O through the same S9 grant machinery; substituted escapes deny typed with zero fetch for that step. Desktop transport policy mirrors `steps` and selects by required `stepIndex` (declared HEAD/POST/context/state per step); web and gateway stay GET-only per step (gateway compiles each step as its own reviewed GET alternative; `gateway/policy.json` untouched). Any step failure/cancellation/staleness/budget refusal aborts typed with no partial result; all steps share the 20-request/8 MiB/watchdog job budget (and stepped chapters count prior steps against the 20-request pass cap). Existing desktop transport still refuses POST redirects; no new network surface.
- **Continuation binding.** Explicit stepped `chapters` use a 7-part rc2-style token bound to the final step index plus a digest of prior canonical parsed outputs; host validates shape/binding/checksum/mode pre-worker and the worker verifies the prior-output digest after re-resolving prior steps before the final fetch. Wrong-step, legacy, cross-provider/digest/operation, tampered or changed-output tokens are `extensions.recipe.continuation.invalid`; non-step 5-part `rc2:` tokens and feed behavior are unchanged.
- **Evidence/residuals.** `multi-step.test.ts` (schema matrix incl ref escapes/cap/v1/forward/self, 2-step golden with final-step language mode, POST body-from-output, typed transport/cancellation/budget/timeout failures, stepped continuation wrong-step/digest probes), `recipe-multi-step-host.test.ts` (real loopback worker path-escape zero-fetch per step, desktop POST vs web GET-only per step, 20-request job cap across steps, shared byte budget typed limit, pre-worker continuation rejection), desktop transport policy + recipe-transport mirroring tests, `deferred-grammar.test.ts` inverted for steps with v1 rejection cases. Digest-golden fixtures unchanged; literal `replace` transform and S17 external adapters remain untouched.

## Literal replace transform (last S9 grammar deferral)

- **Landed v2-only transform.** `{ "name": "replace", "pattern": "literal", "replacement": "literal" }` is a strict descriptor (bare `"replace"` is rejected; v1 rejects the descriptor typed `extensions.recipe.invalid`) accepted in v2 JSON path/template and HTML map entries beside `path-segment`/`split`. Semantics: literal UTF-16 replacement of every non-overlapping occurrence left to right in one single pass, replacement appended literally with no `$`-pattern expansion and never rescanned; no regex, eval or network. Schema bounds: pattern 1–64 chars (`RECIPE_LIMITS.transformPatternLength`; empty pattern rejected at schema), replacement 0–1 024 chars (`transformReplacementLength`), shared input cap 16 KiB / output cap 8 KiB enforced by `extensions.recipe.limit.string` with the sibling `{transform,bound,limit,size}` details (size computed before building an over-cap output); non-string input yields `undefined` (`parse.missing` for required fields).
- **Enumeration audit.** Transform names live only in `packages/extensions-sdk/src/recipe/constants.ts` (`RECIPE_TRANSFORMS` gains `replace`, `RECIPE_TRANSFORM_STRING_NAMES_V2` intentionally excludes it), `schema.ts` (`transformDescriptorV2Schema`) and `transforms.ts` (`applyDescriptorTransform`); engine, worker, RPC, host grant/plan, desktop/web/gateway and extension packages do not enumerate transform names, so no other layer changed. No new network surface; digest-golden fixtures unchanged.
- **Evidence/residuals.** `replace-transform.test.ts` (schema accept/reject matrix incl string form/empty pattern/oversized pattern+replacement/strict extras/v1 rejection, all-occurrence and overlapping left-to-right, no-rescan and literal `$` replacement, unicode/emoji, non-string omission, exact 16 384/16 385 input and 8 192/8 193 output cap edges with typed details, v2 detail + HTML goldens), `deferred-grammar.test.ts` inverted for `replace` with v1 rejection. The S9 mapping/grammar deferral list is now empty; S17 external adapters, expiring locator refresh (transport stage) and `ProviderDetails` language typing remain separate follow-ups.

## At-home page locator refresh (S14b/S9 follow-up)

- **Typed expiry signal and TTL bounds.** `ProviderPage.locatorExpiresAt` / `ChapterPageImageMeta.locatorExpiresAt` carry an ISO-8601 UTC expiry into `chapter_pages.locator_expires_at`. MangaDex's documented `GET /at-home/server/{chapterId}` body carries only `result`, `baseUrl` and `chapter` (no expiry field or header; the API headers are rate-limit metadata), so the mapping uses a conservative **10-minute TTL from response receipt** (documented guarantee is 15 minutes; 5-minute safety margin), clamped to **1–15 minutes**. A response that does carry an optional `expiresAt` field (ISO string or epoch seconds/milliseconds; replay fixtures) overrides the TTL as the explicit typed signal. Refresh triggers **only** when that persisted timestamp is reached; MangaDex/platform page fetches surface no explicit expired-locator error code, so generic HTTP 403/404 remain ordinary typed page failures with no refresh and no retry loop.
- **Stable page identity and persistence.** Migration `0014_chapter_page_locator_expiry` adds `chapter_pages.locator_expires_at` (additive, NULL for existing rows), collapses legacy duplicate `(chapter_id, page_index)` rows keeping the earliest, and adds unique index `chapter_pages_chapter_index_uidx`. Page ids stay deterministic from release id + page index; refresh updates locator URL/expiry in place, preserves dimensions/row ids, inserts missing pages and removes orphan rows in one transaction. No backup/sync change: page locators remain device-local.
- **One bounded re-resolve per stale page per reader session.** A reader route session owns a `createPageLocatorRefreshSession` handler: each stable page key gets one attempt, concurrent callers share the in-flight promise (single-flight), and a settled success/failure is remembered for the session so remounts/retries cannot loop the pages operation. The app resolver additionally dedupes concurrent refreshes for the same chapter and calls `provider.getPages` through the existing provider context (origin/allowlist + rate gate + recipe worker grant plan, job budget/watchdog and rolling provider budget). Before and after I/O it revalidates the installed provider currency (enabled, checksum/digest, manifest/version/source/updatedAt and binding identity); a revocation or digest/binding change aborts `page.locator.stale` without persisting or continuing on old locators. The refresh replaces all chapter page locators through `replaceChapterPageLocators`; expired locators with no reader-session handler (background downloads) try once without refreshing.
- **Reader/cache UX.** `resolvePageObjectUrlOutcome` and prefetch resolve the persisted locator by stable page identity and refresh only on the cache-miss remote path; cache hits and downloaded pages never refresh. Success is transparent (same page bytes/store path and object URL handling). Refresh failure returns the existing `network` page-cache failure so the reader shows the generic typed page-failure alert (Retry/Skip/Back, distinct from S14c format states), with no stale-URL fallback or spinner. Refreshed bytes pass the same S14c image gate before storage/display; refused bytes are not stored.
- **Tests/evidence.** `packages/shared/src/locator-expiry.test.ts` (explicit ISO/epoch seconds/ms, malformed/null/absent fallbacks, TTL clamping, expired boundary), `packages/extensions/src/mangadex/mapping.test.ts` (TTL assumption, explicit override, clamped override, provider clock/TTL, stable id + expiry mapping), DB migration/chapter repository tests (`bundled-migrations.test.ts`, `chapters.test.ts`), `packages/cache/src/page-locator-refresh.test.ts` + `page-cache-store.test.ts` (single-flight/session bound, expired locator → refresh → gated bytes → display, cached page never refreshes, prefetch refresh, format refusal on refreshed bytes), `packages/extensions/src/recipe-runtime-host.test.ts` (rolling provider budget charged across a pages refresh), app integration `provider-locator-refresh.test.ts` (real SQLite + cache + refresh, concurrent chapter dedupe, generic 403 no refresh, expired + pages 403 no loop, disabled/digest-change abort), and desktop E2E `apps/desktop/e2e/locator-refresh.spec.ts` (pinned loopback fixture server rotating expired locators and generic image 403, no live network). No design-system, sync or backup changes.
- **Residuals.** MangaDex/platform page byte fetch has no distinct expired-locator error code, so expiry relies on the typed timestamp; recipe v2 `pages` mapping grammar is unchanged (transport-stage item) and recipe providers only carry expiry if their provider contract supplies it; S14b residual (prepare/token extraction) remains open.

## S15 cutover internal flows (legacy rows, revocation runtime)

- **Classification** (`packages/extensions/src/core/install-lifecycle.ts`): `official-bundled` (MangaDex code provider), `signed-trusted`, `signed-unverified` (first-use/unverified pin, or no recorded key binding), `unsigned` (pre-S13 and manual unsigned rows share one shape; also non-bundled code manifests) and `revoked` (stored digest or recorded key/fingerprint on the root or device lists; wins over every decision).
- **Unsigned rows are held by default** (owner decision b20322ad; proposal §6 runbook step 5 "non-runnable pending migration", L406). An undecided `unsigned` row refuses typed (`extensions.install.held`, `heldBy: default`). Signed rows (first-use pins, or signed before key bindings were recorded) keep S13 semantics and run until held. Confirming an unsigned recipe review is the explicit consent (L406 "explicit review and consent before activation") and records Keep for that digest; non-bundled code-manifest installs record nothing, so they start held (no runtime exists for them anyway).
- **Explicit flows.** Keep = run as is for the current digest (re-asks on a digest change; not delete); it also lifts a chosen hold but never a revocation. Hold = typed refusal until Keep, a verified reinstall or uninstall; the enable switch does not lift it; an unsigned update keeps it. Reinstall = the normal recipe review with `checkReinstallReview` (same provider id, `update`, verified authenticity incl. TOFU first-use) before confirm; success records key provenance and clears decisions. Uninstall forgets decisions and provenance. Nothing auto-reinstalls, trusts or deletes.
- **Seam.** Held/revoked rows are left out of the allowlist snapshot (S14b: main clears their partition and token slots, as for disable) and of recipe bindings. `resolveInstalledProvider` (search, detail, chapters, Discover, migration) and download start read fresh device state and throw the typed error; refused recipes keep an id-only mapping so empty-chapter page hydration, locator refresh and detail refresh report the refusal instead of a missing source; library update and the health network probe skip them. Stored pages never reach the seam. An unreadable trust/decision store fails closed for recipes only.
- **Storage.** One unmarked `app_settings` key `extensions.install.lifecycle` (device-only; not in backup). Restore preview adds `restore.legacy_unverified_reference` for unsigned recipe refs; restore creates no row, decision, provenance or trust record.
- **Residual (blocked):** signed external catalog, live/packaged cutover proof and bundled MangaDex retirement. Signed rows installed before this slice have no key provenance, so they read `signed-unverified` until reinstalled (digest revocation still applies).

## Bundled uninstall intent (S15 residual)

- **Intent record.** `extensions.install.lifecycle` gains a schema-defaulted `uninstallIntents` map keyed by provider id only (`{ uninstalledAt }`), so lifecycle states written before this slice still load. `uninstallInstalledProvider` records an intent only for `official-bundled` code providers (`isBundledCodeInstall`); recipe/community uninstalls keep none and leave other intents intact. Keying by provider id means an intent survives app and manifest version/digest upgrades for the same provider identity; a different/new bundled provider id has no entry and seeds normally.
- **Startup gate.** `installFirstPartyProviders` (the only first-party seed path: called by `LocalDbProvider` on every launch; desktop runs the same renderer bootstrap and its main process has no seed path) skips every manifest with recorded intent. An unreadable lifecycle store fails open for this seed, matching the S15 seam's non-recipe posture. Bundled MangaDex with no intent follows the same refresh path as before.
- **Reinstall clearing.** Any successful install of the same provider id clears its intent: `confirmExtensionInstall` (manifest URL / registry import) and `recordConfirmedInstall` (recipe confirm, verified or unsigned). Bundled MangaDex has no shipped manifest URL and recipes with id `mangadex` are refused by install policy, so today there is no practical in-app reinstall path for it: the intent is permanent until the app's local data is cleared. The bundled uninstall confirmation dialog now says so (en/es); the Extensions page has no removed/available listing surface, so a removed built-in simply has no row (no phantom row), and no restore affordance was added.
- **Device-only/backup.** The lifecycle key stays an unmarked device-only app setting (`appSettingSyncPolicy` = `device`), is never enqueued for sync, is absent from backup export (`shareableAppSettings` only normalizes the global settings blob), and restore never creates lifecycle rows; a restored profile on another device seeds the bundled provider normally.
- **Tests.** Unit (`install-lifecycle.test.ts`: legacy scope without `uninstallIntents` loads/defaults, bundled intent recorded and provider-id keyed, non-bundled uninstalls intent-free, confirmed install clears only its own intent, idempotent clear; `first-party-providers.test.ts`: startup skip matrix including version bump, new provider id, fail-open unreadable store), integration (`first-party-providers.persist.test.ts` on real sql.js: seed → uninstall → simulated restart with newer version still absent and new id seeds, normal install clears and survives restart, backup restore on fresh profile seeds), and E2E spot (`extensions-audit.spec.ts`: uninstall copy + reload keeps MangaDex gone).
- **Residual.** Bundled retirement stays blocked on the catalog; there is still no in-app restore-built-in affordance or removed-built-in listing (intent is cleared only by an explicit reinstall flow or local data reset).

## S20 internal release proofs (migration, rollback, backup, offline)

These are the S20 drills that need no owner device or hosted account. "Previous binary" means a
build from before S8 (journal at `0012`; every tag up to `v0.0.4-nightly.20261214.37`, including
`v0.0.3`). It is simulated rather than checked out. The native migrator code is unchanged since
#286, so it runs with a truncated migrations folder (`openNativeDatabase(path, { migrationsFolder })`,
which exists only for these tests). The old repository query shapes and the old app-settings
validator are replayed from frozen copies of `5908292f^`. Behaviour outside those shapes is not
claimed.

- **Upgrade (`packages/db/src/host/release-proof.test.ts`, drill 1).** A `0012` profile with
  library, category, chapters (a resolved one, a `0013` collision, a raw-less row), pages, progress,
  history, a legacy `preferredLanguages` blob and a legacy provider record is opened by this build's
  data host. Row counts are identical before and after. Releases are backfilled by the `0013` rules,
  every row is `und`, `locator_expires_at` is NULL, there are 15 journal rows, and
  `integrity_check`/`foreign_key_check` are clean. Library, progress, `getChapter` and settings
  answer through the host; the legacy list reads as `only [en, pt-BR]`. The chapter window shows the
  migrated rows under "all", `[und]` and `[en, und]`. It hides them under `[en]`, and the UI then
  shows S12's unknown-language notice, so they are not silently hidden.
- **Artifact (`apps/desktop/e2e/packed-app.spec.ts`, S20 test; drills 1, 3 and 4).** The packaged
  macOS app, offline, opens a `0012` `mangaverse.sqlite` that the spec wrote with the pre-S8 journal
  and drizzle hashes. The library renders, the detail page shows "2 chapters have unknown
  language", and the database ends at 15 migrations with backfilled releases, `und`, progress
  intact and integrity clean. The frozen v4 fixture (`backup-v4-pre-s8.json`) is then restored
  through the real Backup page (file input, preview, confirm, "Restore complete"). After a restart
  the restored title is present, and with app "all" plus provider "inherit" its `und` chapter is
  listed. Create backup gives `schemaVersion: 5`, the chapter as `und`/`releaseId: null`/raw id kept,
  progress 35, and no DNS/cache fields. Two planted canaries (an app-blob key and a provider
  `sessionCookie` that the restore leaves local) are absent. Only the OS save dialog is bypassed:
  the spec captures the Blob the page hands to `URL.createObjectURL`. The content-language change
  between launches is written to SQLite while the app is closed, not clicked.
- **Rollback (drill 2).** The previous binary's migrator applies nothing to a `0014` profile.
  drizzle compares only the newest `created_at`, and the web runner skips by hash
  (`bundled-migrations.test.ts`, S20 case). There is no throw and no schema change, integrity is
  clean, and the old column sets still read every row. The rollback floor, which is what the user
  sees on the old app:
  1. **Settings.** If S8 stored `contentLanguages: all`, or a tag such as `es-419`, the old validator
     rejects the whole blob. The old app then shows defaults for every app setting (explicit content,
     locale, motion, DNS and the rest), not just languages. The row is untouched until the old app
     saves app settings, which writes its old shape: the atomic choice is lost and the other values
     are whatever the old screen held. A lossless list (`only [ja, pt-BR]`) reads correctly.
  2. **Chapters.** Two releases at one number (for example `en` and `es`) can be retargeted by the
     old number-based refresh: the row the old lookup hits gets the other release's raw id and
     title. Integrity holds and nothing is deleted. Back on this build, the next refresh of that
     release by stable id restores it (the test proves this).
  3. **Backups.** A v5 file is rejected by the old app at `schemaVersion`. This is S11's
     frozen-v4-schema test, rerun here at unit level, not on a packaged old binary.
- **Defect found and fixed (`cd5befe3`).** Chapters written after `0013` with a raw id but no
  release were never adopted again: a restored v4 backup does this, and so does a previous binary
  after a rollback. Rule 3 only adopted raw-less rows, so the first online refresh inserted a second
  row for the same release and left the progress on the orphan. `upsertChapterMetadata` now adopts
  exactly one unresolved row under the mapping whose raw id equals the incoming release or raw id.
  That is `0013`'s backfill rule; several candidates are still not guessed. Regressions are in
  `chapters.test.ts` (sql.js and host) and in drills 2 and 3. All three fail without the fix.
- **Not proven here.** Web offline cold start on a migrated OPFS profile: only the desktop artifact
  ran offline on the migrated profile. A real old binary on real data. Windows/Linux packaged
  upgrade. Phone browsers, hosted accounts, the served profile and the unavailable-registry rehearsal
  are owner-side S20 items.
- **Open product question.** A pre-S8 profile that saved settings holds a `preferredLanguages` list
  (`['en']` by default). After the upgrade it is that `only` list, so offline, before a refresh
  re-tags chapters, its
  migrated `und` chapters (downloads included) are behind the unknown-language notice until the user
  widens the choice. Whether a local `und` row should match an explicit list is an owner decision.
  It is not changed here.

## Waiting on the owner

| Needed                                                                    | Blocks                                 |
| ------------------------------------------------------------------------- | -------------------------------------- |
| Redesign concept screens approved; redesign + QA landed (2026-12-19)      | —                                      |
| Two or three real recipe sources to test                                  | #217/#218                              |
| Supabase project                                                          | #225                                   |
| Code-signing decision                                                     | #215 (signed builds only)              |
| Vercel custom domain and Resend sender                                    | hosted web public launch / milestone 8 |
| Gateway policy/legal review (Worker deployed for the invite-only preview) | #231/#232                              |
| Legal advice before any public or gateway use                             | #232                                   |
| Confirm reference laptop and provisional budgets                          | #215 (final numbers only)              |

## Evidence to reuse

- Audit method: production build on a `localhost` origin, because MangaDex sends CORS only to `localhost`
  origins, using a real title such as `dev-md-5b6853e2-8173-43ad-afe5-f091da2e6089`.
- Measured: chapter open about 2.1s, page turns 15-708ms, 138 chapter rows mounted.
- Save-cost benchmark on synthetic data: export under 8ms and IndexedDB write 24ms at 128 MB on a fast Mac.
  This is why storage migration is justified by responsiveness, not save time.
- Research was partly done on a low-effort model, and some sources are secondary or vendor blogs. Verify
  anything a decision rests on.

## Cleaned up

- The stopped wave 1 worktrees and the `overhaul-wave-1` fanout are retired. Don't resume them.
- The old plan, recovery ledger and `superpowers/` phase docs were deleted as dead weight (#208). Nothing
  archived is current guidance; `docs/SPEC.md`, `docs/ARCHITECTURE.md` and `DESIGN.md` point here and
  lose on any conflict.
- Another session may use the main checkout. Leave it alone.
