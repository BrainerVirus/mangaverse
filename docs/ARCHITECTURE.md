# MangaVerse Rewrite Architecture

> Describes the code as it stands. Target architecture is in [the app overhaul spec](overhaul/spec.md), which wins on any conflict: no SSR, a data process with native SQLite on Electron, and TanStack DB over Drizzle.

## Architecture Summary

MangaVerse will use a monorepo with app shells and reusable packages. The web app is built with TanStack Start. The desktop app is built with Electron and reuses the same web UI and core packages, adding desktop-only capabilities through `@app/platform`.

The architecture is local-first: package APIs read and write local SQLite first, then provider calls, cloud sync, and background refresh update local state asynchronously. App features consume stable package APIs and must not reach into provider internals, raw database internals, reader internals, or platform internals.

## Monorepo Structure

```txt
apps/
  web/
  desktop/
packages/
  reader/
  extensions/
  extensions-sdk/
  db/
  cache/
  design-system/
  platform/
  shared/
docs/
  SPEC.md
  overhaul/
  ARCHITECTURE.md
  Design.md
```

## Application Boundaries

### `apps/web`

- TanStack Start app shell.
- Owns routes, root providers, SSR/streaming configuration, hydration, web-only PWA setup, and web deployment config.
- Uses TanStack Router file-based routing.
- Uses TanStack Query through route loaders and feature hooks.
- Does not own business logic that should survive app shell replacement.

The deployed client explicitly uses Vite's `baseline-widely-available` target. This controls syntax
transforms, not runtime API availability. See the [web support policy](SPEC.md#web-browser-support) and
[capability audit](browser-compat.md) before adding a platform dependency.

### `apps/desktop`

- Electron shell.
- Owns main process, preload scripts, app menu, custom protocol registration, native file dialogs, window controls, and desktop packaging.
- Reuses the web renderer where possible.
- Exposes desktop-only capabilities through `@app/platform` APIs, not direct Electron imports in features.
- Opens no loopback HTTP port; IPC validated at the preload boundary is the desktop backend boundary.

## Package Boundaries

### `@app/shared`

Owns domain types and generic helpers used across packages.

Allowed contents:

- Domain model types.
- Result/error types.
- Constants.
- Logging interfaces.
- Validation helpers.
- Shared test fixtures.

Rules:

- Must not import from app shells or app features.
- Must not contain database, provider runtime, UI, or platform implementation details.

### `@app/db`

Owns all database schema, migrations, repositories, and data access APIs.

Responsibilities:

- Drizzle schema.
- SQLite migrations.
- Repository functions.
- Transaction helpers.
- Backup/export.
- Restore/import.
- Local-first persistence for library, identities, provider mappings, chapters, history, reader preferences, extension registry data, provider settings, global settings, theme preferences, migration history, tracking metadata, search history, recent reads, and cache metadata.

Rules:

- No raw SQL outside `@app/db` except tests or one-off migration internals inside the package.
- Feature packages call repositories or service APIs, not Drizzle tables directly unless explicitly exported as stable package API.
- Migrations must be append-only after release.

### `@app/platform`

Owns platform capability detection and adapters.

Responsibilities:

- Browser/PWA capability checks.
- Electron capability checks.
- File system abstraction.
- Deep link and custom protocol abstraction.
- Clipboard abstraction.
- Notification abstraction.
- Keep-awake abstraction where supported.
- Fullscreen abstraction.
- Install prompt abstraction.
- External link handling.
- Secure storage abstraction.
- SQLite driver selection and low-level storage capability exposure.

Rules:

- Features must not import Electron, browser-specific globals, or Node APIs directly.
- Desktop-only APIs must degrade cleanly on web.

### `@app/reader`

Standalone reader package for manga, comics, and webtoons.

- `@app/reader/core` is the Node-testable engine and defines the `PageSource` and `ProgressStore`
  contracts. It depends on shared domain types, not React, the DOM, cache, or the database.
- `@app/reader/react` renders a session from its data and callbacks. `@app/reader/ui` owns reader
  chrome and page presentation. The root re-exports the reader entries.
- Only `@app/shared` is a runtime dependency. React, `@gsap/react`, `lucide-react`, `@app/cache` and
  `@app/design-system` are optional peer dependencies (and dev dependencies for the package's own
  build and tests), so a consumer of `@app/reader/core` alone installs none of them; a consumer of
  the root, `react` or `ui` entry declares them itself, as `apps/web` does. The source boundary is
  enforced by the `packages/reader/src/core/**` `no-restricted-imports` override in `.oxlintrc.json`
  and by `tsconfig.core.json` (no DOM lib, no ambient types).
- The shared web/Electron renderer binds the ports to local repositories in `apps/web/app/features/reader`.

Responsibilities:

- Reader layout engine.
- Page/spread calculation.
- Tap zone engine.
- Gesture and zoom orchestration.
- Keyboard navigation.
- Page preloading and decode queue.
- Reader chrome state integration points.
- Reader diagnostics.
- Reader-safe animation hooks.

Rules:

- Must not depend on app shell routing.
- Must not know provider internals.
- Must receive chapter/page data through stable input types.
- Must isolate high-frequency interactions from global app state.
- Must keep gesture, zoom, tap-zone, and scroll systems deterministic and testable.

### `@app/extensions`

Owns provider UI and actions at its root, with two subpaths:

- `@app/extensions/core` (`packages/extensions/src/core`): the generic provider runtime described below.
- `@app/extensions/mangadex` (`packages/extensions/src/mangadex`): the built-in MangaDex provider. App code reaches it only through the registration seam, as `.oxlintrc.json` enforces.

`@app/extensions/core` owns installed provider runtime and capability-aware provider calls.

Responsibilities:

- Provider install/uninstall/update.
- Manifest validation.
- Capability negotiation.
- Provider permissions.
- Provider settings.
- Registry and installed-extension list import/export.
- Provider health checks.
- Provider request handling and rate limits.
- Error normalization.
- Extension logs.
- Runtime security boundaries.

Rules:

- Provider-specific hacks stay here or in a provider's module under `@app/extensions`, never in app UI or app features.
- Provider calls must return normalized domain data or normalized errors.
- Capability checks must drive UI availability.
- Exports contain metadata only (manifest URL, version, enabled, registry); never provider code. Imports preview manifests through the normal fetch/validation path and install only after explicit confirmation, skipping providers whose install-time manifest URL is missing.

### `@app/extensions-sdk`

Public SDK for provider authors.

Responsibilities:

- Provider manifest schema.
- Provider contract types.
- Capability declarations.
- Request helpers.
- HTML parsing helpers.
- Rate-limit helpers.
- Error helpers.
- Test harness and mock providers.
- Author documentation.

Rules:

- SDK must not depend on app shell internals.
- SDK must version contracts explicitly.

### `@app/design-system`

Shared UI primitives, themes, layout rules, shadcn/ui wrappers, and accessibility conventions.

Responsibilities:

- Design tokens.
- Theme tokens.
- Typography rules.
- Layout primitives.
- shadcn/ui wrappers.
- App shell UI patterns.
- Settings patterns.
- Empty/loading/error states.
- Dialogs, sheets, drawers, command palette.
- Focus and accessibility conventions.
- Reader UI rules.

Rules:

- UI work must consume design-system components where available.
- Raw one-off styling must be justified by a missing primitive or a feature-specific layout need.

### `@app/design-system/motion`

Shared motion module built on GSAP, at `packages/design-system/src/motion` inside `@app/design-system`.

Responsibilities:

- GSAP plugin registration.
- Shared animation presets.
- Route transition helpers.
- Entrance/exit helpers.
- Reduced-motion utilities.
- Timeline helpers.
- ScrollTrigger conventions.
- Reader-safe animation helpers.
- Animation cleanup helpers for React.
- Motion tokens consumed by the rest of design-system.

Rules:

- Must not contain business logic.
- GSAP code in React must use `useGSAP()` or an equivalent cleanup-safe wrapper.
- ScrollTrigger usage must be scoped and cleaned up on route/component unmount.

### `@app/cache`

Owns the page and cover cache: blob keys, cache entries, retention, blob locks, and object URL
lifecycle. Styled page and cover views belong to their reader and app consumers.

### App Features

`apps/web/app/features/*` (`backup`, `diagnostics`, `library`, `migration`, `onboarding`, `search`, `settings`, `storage` and `theme`) own feature-specific orchestration and UI built on stable lower-level package APIs. They are app modules imported as `@/features/<name>`, not packages. `theme` lives here rather than in `design-system` because it owns theme persistence and settings orchestration.

Rules:

- Feature UI receives data through props or feature-level hooks.
- A feature imports another feature only through its index (`@/features/<name>`), never its internals.
- Business logic belongs in feature services, domain packages, or a domain port, not in visual components.
- Features and routes never import `@app/db` directly. They reach local data through the domain port in `apps/web/app/data/**`; `.oxlintrc.json` rejects the import.

### App data ports

`apps/web/app/data/*` is the renderer's data boundary: one narrow barrel per domain (`reader`, `settings`, `library`, `manga-detail`, `search`, `theme`, `backup`, `storage`, `downloads`, `diagnostics`, `migration`, `onboarding`). A port re-exports the specific `@app/db` functions and types its domain needs, so the renderer keeps one import seam and can migrate incrementally. Ports are not a generic client and hold no business logic; the reader-settings read-modify-write and reset stay host-owned in the Electron data process. Test-only harnesses live beside the ports and are never imported by production code.

## Dependency Rules

- App shells may import all packages.
- App features may import `shared`, `cache`, `platform`, `design-system`, `design-system/motion`, relevant domain packages, and their own `@/data` ports; they do not import `@app/db`.
- `design-system` may import its own motion module and `shared`, but not app features.
- `design-system/motion` may import GSAP and generic helpers, but not feature, db, provider, or app shell code.
- `db` may import `shared`, Drizzle, SQLite driver abstractions, and validation helpers.
- `cache` may import `shared`, `db`, and `platform`, but not the design system.
- `extensions/core` may import `extensions-sdk`, `shared`, `db`, and `platform`.
- `extensions/mangadex` may import `extensions-sdk` and `shared`.
- The `extensions` root may also import `design-system`.
- `extensions-sdk` should stay independent from app shell, db implementation, and UI.
- `reader` may import `shared`; its React and UI layers may also import `cache`, `design-system`,
  and `design-system/motion` reader-safe helpers. It does not import `db`, app shell routes, or
  provider internals.

## Data Flow

### Local-First Read Flow

- Route loader or feature hook requests data through a feature service.
- Feature service reads local SQLite through its `apps/web/app/data` port, which re-exports `@app/db` repositories.
- UI renders immediately from local data where available.
- TanStack Query optionally triggers provider refresh or background sync.
- Provider results are normalized and written to local SQLite.
- Query cache and local subscribed state update the UI.

### Mutation Flow

- UI calls a feature mutation.
- Mutation validates input and applies an optimistic local update when safe.
- Database write is performed through the domain port in `apps/web/app/data`.
- Provider or sync side effects are queued or attempted asynchronously.
- On failure, optimistic update rolls back only where necessary and shows a clear recovery path.

### Reader Flow

- Manga detail or continue-reading flow resolves manga identity, provider mapping, chapter, and progress through package APIs.
- Reader receives normalized chapter pages and settings.
- Reader handles page layout, gestures, tap zones, zoom, preload, and progress events locally.
- The reader debounces progress events. The app's `ProgressStore` adapter writes the checkpoints.
- Reader never blocks navigation on persistence.

## Database Model

The initial Drizzle model should include:

- `manga_identities` for canonical internal manga records.
- `manga_provider_mappings` for provider/source mappings.
- `manga_titles` for canonical and alternate titles.
- `manga_people` for authors/artists.
- `manga_tags` and join tables.
- `library_entries` for user library state.
- `categories` and category membership.
- `chapters` normalized by provider mapping.
- `chapter_read_state` for read/unread and progress.
- `reading_history` for recent reads.
- `reader_preferences` for global and per-title settings.
- `extension_registries` and `installed_extensions`.
- `provider_settings`.
- `theme_preferences`.
- `app_settings`.
- `migration_jobs` and `migration_history`.
- `tracking_links`.
- `search_history` and saved searches.
- `cache_entries` and storage metadata.
- `sync_state` reserved for future cloud sync.

Important indexes:

- Library category and sort indexes.
- Provider mapping unique indexes.
- Chapter provider and number indexes.
- Read-state by manga/chapter indexes.
- History by read time.
- Search history by query/time.
- Cache metadata by provider, manga, chapter, and last access.

## Extension Runtime Model

The extension runtime should use a staged install process:

- Fetch manifest from user-provided URL or registry entry.
- Validate schema and app compatibility.
- Validate checksum/signature when provided.
- Show install confirmation with permissions and capabilities.
- Fetch provider code only after user confirmation.
- Store manifest, source URL, checksum, and install metadata.
- Load provider in the safest available runtime for the platform.
- Run health check.
- Enable provider only after successful validation.

Runtime safety layers:

- Manifest capabilities define what UI and APIs are enabled.
- Permissions are explicit and displayed.
- Provider code cannot access app internals directly.
- Requests pass through controlled request helpers for logging, rate limiting, headers, and cancellation.
- Broken providers can be disabled automatically or manually.
- Provider errors are normalized and isolated.

Browser sandboxing options must be resolved during implementation. The first acceptable implementation may use worker-based isolation with strict APIs, but the architecture must leave room for stronger sandboxing.

### Recipe worker runtime (S7)

Installed recipes are validated data, never code. Their parsing and mapping run in one app-owned module Worker (`apps/web/app/lib/recipe-worker/engine-worker.ts`) that imports only the pure interpreter from `@app/extensions-sdk/recipe`. One job is one operation call; the host creates its id, provider, reviewed digest, operation and instance generation, and the worker may only act inside that tuple.

The worker's sole capability is a bounded, versioned RPC (`packages/extensions-sdk/src/recipe/rpc.ts`): it posts a request intent (`method: GET`, URL, allowed header names, timeout, request id) and waits for a paired response. The host (`packages/extensions/src/recipe-runtime-host.ts`) owns the gate, the platform transport and every credential. Before I/O it re-checks the installation revision and digest, the operation, the declared domains, the request budget and the URL/header bounds; after redirects it re-checks the final host; before accepting a result it checks the tuple, generation and authorization again. Late, cancelled and stale replies are dropped. A wedged worker is terminated and the next job starts a fresh one, so one broken recipe cannot poison the shell or another provider. There is no inline fallback: if a worker cannot start, the recipe fails closed with `extensions.recipe.rpc.worker_unavailable`.

This worker is not a sandbox for downloaded JavaScript. It exists to keep untrusted recipe data and parsing off the UI thread while the transport remains the security boundary. A future code-provider sandbox is separate work (proposal §A.5 T5).

Parity is proven, not assumed (S7b). One checked-in fixture (recipe document, recorded body, golden result in `packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json`) runs as: the direct engine and the Node worker loopback (unit), the real provider-registry → host → module Worker path in unpackaged Electron against a local fixture transport, the shipped worker chunk inside the packaged app under the packaged CSP, and the shipped chunk in a real Chromium module Worker from the production web build. Web installs stay refused (S1); the browser harness proves the worker machinery only. Production `worker-src` is `'self'` only on both shells, and the worker chunk response itself carries a deny-connections CSP (`default-src 'none'; connect-src 'none'`); the dev-only loopback policy keeps its Vite `blob:` allowance. Idle footprint measured on the shipped caps (at most two workers, 60s idle termination, one active job per worker): a 592,777-byte chunk and about 3.08 MB used JS heap (7.47–7.73 MB total) for one loaded worker, read with `Runtime.getHeapUsage` from the worker's own CDP target after load+run; two idle workers are at most ~6.2 MB used and ~15.5 MB reserved heap, so the caps stay as shipped. Install-document validation (≤64 KiB) deliberately stays renderer-side with the review flow until S13 redesigns install/trust, and no clock/log/cache/token RPC kinds exist yet because no consumer does.

- The document is now discriminated by `schemaVersion`. A v1 document keeps its frozen path; a v2 document may declare an optional root `clearance` (`browser-session` challenge signals, mapped onto the generated provider manifest and passed into the host request client) in addition to an explicit GET request plan per operation, a language mode (`none`, `one`, `repeated` or `full-feed` with a local chapter filter), and may page a chapter feed. Before I/O the host rebuilds the allowed full origin, decoded path segments (rejecting encoded separators, dot segments and double-encoded traversal), query names and literal values (rejecting semicolons, CR/LF, raw whitespace/control and fragments), header names and language value count from the reviewed document; a request outside that plan fails as `extensions.recipe.grant.denied` without touching the transport, and redirect final URLs pass the same origin rules. The engine consumes the resolved `ContentSelection`, never a raw language array, and appends repeated values with `URLSearchParams`. A v2 chapter feed follows page/offset/cursor pagination for at most 20 requests and 2,000 raw rows, deduplicates by release identity, and returns `{items, complete, next?, reason?}` with a bounded continuation bound to provider/digest/operation and an integrity checksum; an over-bound token returns `continuation-too-long` with no `next`, and a malformed, bit-flipped or repeated cursor is a typed result, not an unbounded loop. The job budget is 20 requests and 8 MiB, plus a true sliding per-provider request/byte window in the host; successful and non-2xx bodies are read capped to the remaining budget and counted before outcome classification. The watchdog, cancellation, staleness and redirect checks are unchanged. The canonical digest still hashes the document only, so a v1 review pin is untouched by result, RPC or v2 additions. A v2 document may also declare explicit `browseLatest`/`browsePopular` operations (search-shaped pages with the same request/pagination/map/language grammar, GET-only) and `sections` referencing the matching declared operation; capabilities flow as `discovery.latest`/`discovery.popular` through RPC job allowlists, host grants, the typed `ProviderRequest.operation` gateway selection and the reviewed gateway plan compilation, and Discover renders only explicitly declared recipe sections (an undeclared section is absent, never a generic-search fallback).

S14b desktop transport v2 builds on the same plan without widening web or gateway policy. A v2 request may declare GET, HEAD or POST (bounded form/JSON or a pinned read-only named GraphQL query with typed variables); the worker can send the serialized body but main recreates the content type from the reviewed kind, revalidates the body shape and enforces method/origin/path/query/header/state grants against the per-install policy mirrored on the provider snapshot. Web and gateway paths stay GET-only and reject non-GET/body declarations before I/O. Main's pinned hop rechecks allowlist and addresses on every hop, preserves HEAD across redirects, refuses POST redirects instead of replaying or downgrading them, and strips context headers on every redirect plus credentials across origins. Context headers (`referer`, `origin`, `user-agent`) are derived main-side from the reviewed source URL (query stripped), validated target origin and truthful app identity, never trusted from the renderer. Host-only cookie/token slots are keyed by a per-install partition name `(providerId, digest)`, persisted only through S4 safeStorage sealing (memory-only when unavailable), rotated/cleared on digest change or revoke, and never exposed to the worker or renderer. For an operation declaring cookie state, each followed redirect hop's `Set-Cookie` is stored against that hop's own URL (exact host, path, Secure, expiry/removal rules) before the next hop, whose Cookie header is rebuilt from jar cookies matching its own URL; the existing cross-origin strip composes with previously stored cookies for the new origin, refused POST redirects capture nothing, and a per-chain header count cap plus per-cookie size bounds refuse overflow typed as `network.cookie-limit`. The host accounts request body bytes before I/O and HEAD response headers against the existing per-job and rolling provider budgets. Typed page-locator expiry is carried from the provider page contract (`ProviderPage.locatorExpiresAt`, backed by `chapter_pages.locator_expires_at` in migration `0014_chapter_page_locator_expiry` with a unique `(chapter_id, page_index)` stable page identity). The MangaDex at-home mapping uses its optional response `expiresAt` field when present and otherwise the conservative 10-minute TTL assumption (clamped 1–15 minutes, below the documented 15-minute base URL guarantee). Reader page reads check expiry only from that typed timestamp: one bounded re-resolve through the provider `pages` operation per stale page per reader session (single-flight per page and in-flight per chapter), reapplying origin/rate/grant/revision/digest checks through the existing provider path and its worker job/rolling budgets. Cached/downloaded page bytes never call refresh, refresh failure maps to the existing typed page-failure state, and refreshed bytes go through the same S14c admission gate; generic HTTP 403/404 responses never trigger refresh loops.

## Extension SDK Model

Provider authors implement a typed provider contract and manifest. The SDK validates provider shape and supports contract tests.

Provider methods should be optional by capability:

- `search`
- `advancedSearch`
- `browseLatest`
- `browsePopular`
- `getDetails`
- `getChapters`
- `getPages`
- `getRecommendations`
- `getRelatedTitles`
- `getTags`
- `login`
- `logout`
- `getDownloadInfo`

The app must never assume a method exists without checking provider capabilities.

### Provider clearance contract (D7, 2026-12-20)

`@app/shared` owns `ProviderClearanceRequirement` (`{ kind: 'browser-session', challenge: { statuses?,
bodyIncludesAny? } }`) and the pure detector `detectProviderClearanceChallenge`: a response is a challenge
when its status matches any declared status OR its decoded body contains any declared phrase
case-insensitively. At least one signal is required; validation bounds statuses to unique integers 300–599
(at most 12) and phrases to non-empty, control-character-free strings of at most 128 UTF-8 bytes (at most
12, no case-insensitive duplicates). The manifest validator carries an optional `clearance` field and the
strict v2 recipe schema accepts the same declaration (v1 stays frozen and rejects it); `recipeToManifest`
maps it onto the generated manifest.

`createProviderRequestClient` accepts the declaration and returns typed
`extensions.sdk.request.clearance_required` (`message: "This source needs a quick browser verification."`,
`retryable: true`, only a `status` diagnostic) before treating a match as success or `http_error`. A
nonmatching 403 stays `http_error`; a 429 still records its gate park before detection and keeps rate-limit
semantics; the client never retries automatically. The bundled MangaDex manifest declares status `403`,
the observed challenge phrases (`Bot challenge not passed`, `Browser verification`, `Powered by POWBlock`,
`/edge/challenge`) and `mangadex.org` for clearance redirects; `createMangaDexProvider` and the recipe
runtime host pass the declared clearance into their request clients. Recipe host failures keep the typed
transport code under `extensions.recipe.transport.failed` (`details.transport`).

Platform boundary: desktop holds the full toolkit (main-process direct requests from the user's IP,
declared browser-like headers, solve-once embedded browser window or optional user-configured desktop
helper compatible with common clearance-solver HTTP APIs, only clearance cookies and user agent stored in
the main sealed partition, one retry, failed/missing clearance typed unavailable). Web never solves or fakes
clearance: mobile browsers are the compatibility floor for all web features, desktop-web is the same PWA,
community recipes use direct GET only where CORS allows, the gateway serves bundled MangaDex only from its
shared IP (never the user's IP), and blocked/clearance-required sources show honest typed unavailable or
rate-limit UI with no browser extension or user-hosted server dependency.

Desktop backend shipped in slice 2: `provider-allowlist-sync` mirrors `manifest.clearance` into the
validated `ProviderNetworkRegistration`/`ProviderAllowlistEntry` snapshot (invalid clearance fails closed);
main `PROVIDER_NETWORK_REQUEST` detects a challenge for a provider with a declaration (never on 429), calls
the injected sandboxed `provider-clearance-window` solver once for the original authorized URL, stores only
allowed-domain clearance cookies (including browser parent-domain cookies) and the captured browser user
agent in the sealed `ProviderSessionStore` partition, retries the original request once with a fresh
bounded deadline, replays stored clearance cookies/UA on later requests, and clears them on digest rotation
or revoke. A missing solver, solver failure/close/timeout, or second challenge returns typed
`network.clearance-failed` (non-retryable, provider-unavailable) with no cookies/body exposed. The window
factory is sandboxed, context-isolated, preload-free and uses a temporary in-memory partition; the global
navigation guard permits only a registered clearance webContents to navigate to the provider's declared
HTTPS hosts, while popups and all other contents keep the app-only guard.

Slice 3a adds the optional desktop-only helper selection: `provider-clearance-helper` implements the same
`ProviderClearanceSolver` seam with a single bounded POST to `<helperBase>/v1` (only `cmd`, original
authorized URL and `maxTimeout`; content-type header only), bounded JSON response parsing, declared-domain
cookie filtering and UA validation. `provider-clearance-settings` validates the URL through shared app
settings (HTTPS anywhere or loopback HTTP only, no credentials/query/fragment), selects helper over the
embedded browser solver when enabled, persists the URL in main's sealed secure-storage model
(`provider.clearance-helper.url`), applies runtime updates over the validated `CLEARANCE_HELPER_SET` IPC
channel and never retries through the browser after a helper failure. The renderer's device-only
`clearanceHelperUrl` setting is applied on hydration and saved through the desktop Settings section; sync
and backups exclude it. The helper is absent on web (no helper/solver support, detection only), and the
web unavailable presentation (slice 3b) is not shipped yet.

## Provider Capability Model

Capabilities are structured data, not booleans scattered through UI. Capabilities should describe support, filters, limits, auth requirements, content warnings, and known restrictions.

Example categories:

- Discovery capabilities.
- Search capabilities.
- Metadata capabilities.
- Chapter/page capabilities.
- Auth capabilities.
- Content rating capabilities.
- Recommendation capabilities.
- Download/cache capabilities.
- Tracking capabilities.
- Reliability limitations.

## Security Model

- Third-party provider distribution is separate from the core app.
- Provider install requires explicit user action.
- Manifest validation is mandatory.
- Permissions and capabilities are visible before install.
- Provider code cannot import app internals.
- Desktop APIs are not available to provider code by default.
- Electron renderer must not expose broad Node access.
- Preload scripts expose narrow, typed APIs.
- External links open safely through platform abstraction.
- Sensitive tokens use platform secure storage where available.
- Provider authentication is isolated per provider.
- Logs must not leak credentials.
- Cloud sync is opt-in and must not upload provider secrets without explicit rules.

## Reader Architecture

Reader should be split into small systems:

- Reader state model.
- Page source adapter.
- Layout engine.
- Spread engine.
- Tap zone engine.
- Gesture/zoom engine.
- Keyboard and wheel navigation.
- Preload/decode queue.
- Progress persistence adapter.
- Reader chrome controller.
- Diagnostics collector.
- Reader-safe motion adapter.

High-frequency state such as pointer movement, zoom transforms, scroll position, and active gesture data should not live in global Zustand stores. Persisted state should be debounced or committed at stable checkpoints.

Tap zones must be computed against the visible reader interaction layer, not raw image dimensions. They must account for chrome overlays, zoom state, scroll mode, and disabled navigation modes.

## Motion Architecture

`@app/design-system/motion` registers GSAP plugins once and exports safe helpers. React components use `useGSAP()` with a scope ref. Event callbacks that create animations must be wrapped with `contextSafe()` or package helpers that provide equivalent cleanup.

Motion categories:

- Route transitions.
- Content reveal.
- Microinteractions.
- Feedback/success states.
- Theme transitions.
- Command palette transitions.
- Reader-safe chrome transitions.
- ScrollTrigger experiences outside the reader.

Reader-safe motion is restricted to chrome opacity/position, page transition options that do not break gestures, and low-cost state feedback. ScrollTrigger must not control core reader scrolling unless explicitly designed and tested for webtoon mode.

## TanStack Start And Router Architecture

- Use TanStack Start for web app framework.
- Use TanStack Router file-based routes.
- Use validated search params for filters, search, settings subsections, and provider selectors.
- Use route loaders for critical local data.
- Use `defaultPreload: 'intent'` for navigation where appropriate.
- Keep route files thin; route files compose feature screens and loaders.
- Code-split large feature screens and settings sections.

## React Compiler

`apps/web` enables React Compiler through Babel in `vite.config.ts` for the client and SSR builds. Write components to the compiler rules (no ref reads during render, no prop/state mutation) instead of opting out; an intentional exception gets a narrow `"use no memo"` directive with a reason. Workspace package `dist` output is compiled too, so package components must stay compiler-safe.

## TanStack Query Architecture

- Use query key factories or typed query options per package.
- Local-first data should be loaded from SQLite through repositories.
- Provider calls should use Query for cancellation, retries, stale times, and caching.
- Optimistic updates must snapshot previous data and rollback when needed.
- Provider refresh queries should support partial failures.
- Search aggregation should run providers in parallel and update results incrementally.
- Use `networkMode: 'offlineFirst'` or `always` only where behavior is understood and tested.

## Zustand Architecture

Use Zustand for client/UI state that is not naturally server/provider state:

- App shell state.
- Command palette state.
- Temporary filters before commit.
- Reader chrome visibility when local to shell.
- User preference cache hydrated from DB.
- Theme selection state.

Avoid putting provider response data, database rows, or high-frequency reader interaction state directly in global stores.

## Desktop Shell And Backend Boundary

The production Electron app loads a client-only shell from the privileged `app://` protocol. The protocol handler serves files only under the built client root, refuses traversal and symlinks, falls back to `index.html` for extensionless deep routes, and sends the CSP on every response. No Nitro server is forked and no loopback port is opened; development still uses Vite's server for HMR, production does not.

IPC validated at the preload boundary is the desktop backend boundary. The former local Express service was removed: nothing used its HTTP, and an IPC boundary needs no open port. A data process, when it lands, is reached over typed RPC rather than HTTP.

## Cloud Sync Architecture

Cloud sync is a later phase. Supabase is a candidate, not an initial dependency of local correctness.

Sync principles:

- Local data remains source of immediate UI truth.
- Sync uses explicit `sync_state` metadata.
- Conflicts are detected and surfaced.
- Provider distribution remains separate.
- Installed extension lists may sync as metadata, but provider code and credentials require separate explicit policy.
- Reader progress and library changes should sync incrementally.

## Migration From Current Codebase

Use the current app as source material for:

- Feature inventory.
- Existing settings names and behavior.
- Current provider contract lessons.
- Existing database table ideas.
- Known reader problems, especially tap zone reliability.
- Current themes and visual language candidates.

Do not preserve unstable code solely for parity. Move behavior into new packages only after writing package contracts and tests.
