# MangaVerse Rewrite Specification

> Feature catalog. Direction, priority and platform decisions come from [the app overhaul spec](overhaul/spec.md), which wins on any conflict: Electron first, website later and invite-only, no native mobile.

## Purpose

MangaVerse is a local-first manga, comic, and webtoon reader: an Electron desktop app for Windows, macOS, and Linux, followed by an invite-only website. It replaced an Expo-first app: the rewrite kept the strongest product ideas while replacing unstable architecture with reusable packages, clear boundaries, safe extension loading, robust reader behavior, and a premium user experience.

The legacy Expo code was removed in the recovery (Phase 10.5); `apps/` and `packages/` are the implementation target. [`docs/overhaul/roadmap.md`](overhaul/roadmap.md) tracks current state.

## Product Goals

- Deliver a fast, polished, customizable manga, comic, and webtoon reader.
- Prioritize calm, reliable reading while making discovery, onboarding, library browsing, theme switching, and extension flows feel premium.
- Build reusable core packages that can survive app shell replacement.
- Support local-first usage on web and desktop, with cloud sync added after core local flows are stable.
- Keep third-party provider distribution separate from the core app to reduce legal and takedown risk.
- Provide deep power-user controls without overwhelming casual users.
- Use spec-driven development for all major implementation work.

## Target Users

- Casual readers who want to add a source, search, read, and continue later with minimal friction.
- Power users who want provider control, reader customization, migration tools, backups, tracking, and diagnostics.
- Desktop-first users who expect keyboard navigation, command palette, local files, fullscreen reading, and native import/export.
- Mobile web/PWA users who want fast reading and continuity without a dedicated native app.
- Extension authors who need a documented SDK, stable provider contract, test harness, and validation rules.

## Reference Products

- Mihon and Tachiyomi for reader settings, library organization, migration, backups, source/provider concepts, and power-user expectations.
- Paperback for iOS extension and scripting model inspiration.
- Suwayomi for cross-platform Tachiyomi/Mihon-compatible architecture ideas.
- `piro0919/react-comic-viewer` as a React-based reader reference, not as the feature ceiling.
- GSAP documentation for React-safe animation via `@gsap/react`, `useGSAP()`, timelines, and ScrollTrigger.

## Target Platforms

- Web app built with React and TanStack Start.
- PWA installability where browser support allows it.
- Electron desktop app for Windows, macOS, and Linux.
- Browser and desktop capability differences hidden behind `@app/platform`.
- Mobile web support is required; native mobile is legacy and not a primary rewrite target.

### Web browser support

Support evergreen browsers: the current stable release and roughly the preceding year of updates.

| Browser                  | Engine   | Supported surfaces                                |
| ------------------------ | -------- | ------------------------------------------------- |
| Safari                   | WebKit   | macOS, iPhone and iPad, including Home Screen use |
| Chrome and Chromium Edge | Chromium | Desktop and mobile where Chromium ships           |
| Firefox                  | Gecko    | Desktop and Android                               |

[Baseline Widely Available](https://web.dev/baseline) is the default bar for required web features.
Adopt a platform feature only for a concrete performance or UX benefit. Anything below the bar must be
a progressive enhancement with a working fallback; no core flow may depend on a single engine.
Electron has its own bundled Chromium; the web support window does not change it, but shared web code
must meet the web policy. See the [feature audit and production test coverage](browser-compat.md).

## Required Stack

- React latest stable version available to the project.
- React Compiler where compatible with dependencies and build tooling.
- TypeScript throughout apps and packages.
- TanStack Start as the web framework.
- TanStack Router for routing.
- TanStack Query for remote/server-state and provider-call caching.
- Zustand for client-side UI and preference state.
- Drizzle ORM for SQLite schema, migrations, and typed queries.
- SQLite as the local database.
- Browser SQLite through WASM for web/PWA.
- Electron desktop SQLite through a native or Node-compatible driver chosen during implementation.
- Electron desktop capabilities over validated IPC and typed RPC; no loopback HTTP service.
- shadcn/ui for accessible UI primitives and component composition.
- GSAP, `@gsap/react`, timelines, and ScrollTrigger for motion.
- Monorepo package layout.

## Product Principles

- Reading comes first.
- Discovery should feel exciting.
- Power-user features should be available but not visually overwhelming.
- Motion should guide, not distract.
- The reader must stay calm, fast, and stable.
- Settings should be deep but organized.
- Provider complexity should be hidden until needed. User-facing copy consistently refers to the catalog place as the **Store** and individual sources as **Shop / Shops** across all locales, keeping technical identifiers (`providerId`, `recipe`, `manifest`) confined to Developer mode, Diagnostics, and internal schemas.
- The app should feel premium on mobile, web, and desktop.
- Accessibility is not optional.
- Every visual effect must have a purpose.

## Core User Flows

### Onboarding

- User launches the app for the first time.
- App explains local-first storage, extension safety, content responsibility, and optional cloud sync later.
- User chooses theme, reading defaults, language/content preferences, and initial source setup.
- Reading starts with automatic per-title mode detection and includes the keep-screen-awake
  preference. Ready summarizes the choices and illustrates the selected tap direction.
- Onboarding is required (setup has no skip action); every choice stays editable later in Settings (there is no replay).

### Landing & Sign-In

- A signed-in reader who opens `/` or the installed web app starts at Discover and never sees the landing page, not even while the app starts. A preserved deep link still wins.
- A web visitor lands on a top-aligned hero with one action card; the hero never moves when the sign-in step, error, keyboard or viewport changes.
- An invite is a link, `/invite#<token>`, that works once, for 7 days, until the account's first sign-in. Its page names the invited address and expiry; only its button uses the link, because mail scanners open links. An empty device goes straight in; one with a library sees the upload preview first. A visitor who is already signed in goes to the app and the link stays unused.
- An invite link that was used, replaced or has expired, or whose account is disabled, always gets the same answer and one way out: sign in by email. A server that cannot answer is a retry, never a dead link.
- A failed sign-in service request offers a retry without clearing the address. Rejected codes
  keep every slot visibly invalid, including filled slots.
- On the invite-only hosted web build the card opens directly into focused sign-in: email → neutral 6-digit email code (paste/autofill, Enter, invalid state, resend, use a different email), with no public sign-up and no dead local-reading button.
- Local-first builds keep "Start reading locally" available and offer invited sign-in only as an option; a build without sync explains itself instead of showing a dead sign-in form.
- The first sign-in preview shows what will upload to the account and offers explicit choices (keep local only, upload library, or for another account keep unsynced / remove local data), with a wrapping footer at every width.

### Install A Shop

- User opens the store, on the phone's bar or in the sidebar, and picks a shop.
- App downloads the shop recipe and checks its signature, version and app compatibility against the signed catalogue.
- A shop for all readers installs at once. A review comes first when the shop is for adults, or when an update needs more than before (new sites, permissions or content, or another key).
- An add link opens that shop in the store. An address the store does not know installs nothing and is not contacted.
- A shop becomes available only after it passes every check.

### Search And Add Manga

- User searches globally across enabled providers or within one provider.
- App shows fast local UI feedback, provider-specific loading states, partial failures, retry actions, and attribution.
- User opens a result, reviews details, chooses provider mapping if needed, and adds to library.
- If a matching manga identity exists, the app attaches a provider mapping instead of duplicating the library item.

### Read Manga

- User opens a manga and starts or continues a chapter.
- Reader loads with last progress, page preloading, error recovery, and reader-specific settings.
- User navigates with tap zones, keyboard, gestures, wheel, or controls depending on platform and mode.
- Reader persists progress, read state, and resume position without blocking interactions.

### Customize Reader

- User changes global reader settings from settings or reader controls.
- User can override settings per title.
- App clearly distinguishes inherited global values from per-title overrides.
- User can reset overrides by scope.

### Migrate Provider

- User starts single-title or batch migration.
- App searches target providers, scores matches, and shows a review screen.
- User confirms selected matches before changes are applied.
- App preserves reading progress, library state, categories, tracking links where possible, reader settings, and user overrides.
- App reports warnings, skipped items, and rollback options where feasible.

### Backup And Restore

- User exports a backup file containing library, categories, progress, read states, settings, provider content-language overrides, safe source references, identities, and migration history.
- User imports a backup file; previous schema versions stay readable and a newer-version file is refused explicitly rather than truncated.
- App validates backup format and shows restore preview with conflicts, refused settings fields and missing provider warnings.
- Restore writes only host-allowlisted settings fields (shareable app preferences and provider content selections); credentials, health, rate limits, executable recipe content and local installation records never restore from a backup.
- Safe source references are export-device annotations: preview shows provider warnings from them, and restore neither persists them nor creates installs or bindings from them.
- Destructive restore requires explicit confirmation.

### Optional Cloud Sync

- User signs into a cloud account after local flows are stable.
- App syncs library, progress, settings, identities, and installed provider list metadata where safe.
- Sync does not require bundling third-party providers in the core app.
- Conflict resolution is explicit and safe.

## Functional Requirements

### Reader

The reader package must be standalone and usable outside the app shell.

It must support:

- RTL manga paging.
- LTR comic paging.
- Vertical/webtoon scrolling.
- Single-page mode.
- Double-page/spread mode.
- Smart spread detection.
- Cover-page handling so covers do not break spreads.
- Fit width, fit height, contain, cover, and original-size modes.
- Desktop keyboard navigation.
- Mobile touch navigation.
- Configurable tap zones.
- Tap zone debug overlay.
- Tap zones that remain reliable with zoom, scroll, overlays, and reader chrome.
- Pinch-to-zoom.
- Double-tap zoom.
- Pan while zoomed.
- Reader-safe page transition animations.
- Optional thumbnails or filmstrip.
- Page indicator.
- Fullscreen mode.
- Reading progress persistence.
- Next/previous page preloading.
- Image decode/preload queue.
- Error states for failed images.
- Retry support.
- Global reader settings.
- Per-series reader settings.
- Accessibility-friendly controls.
- Chapter transition screen.
- Next and previous chapter loading.
- Resume from last page.
- Mark chapter as read or unread.
- Mark previous chapters as read.
- Optional page cache.
- Low-memory mode.
- Reader performance diagnostics.
- Stage-tier reader errors and completion: chapter and page failures stay on theme-independent stage panels with stage buttons; loading and hydrating share the same halftone panel sketch; pending/hydrating/error headers use the same two-line series-over-chapter control as the chrome; chapter actions is a phone bottom sheet and an md+ 380px popover anchored under the More button (View and Page tiles at every width, collapsible Diagnostics, no Cancel); the end-of-chapter card names the next chapter (eyebrow, title, 48×68 cover thumbnail, page count, "Read Ch. N") with Back to chapter, Mark read & close, Close reader and a caught-up state at the last chapter.

### Reader Settings

Reader settings must include:

- Reading mode: Auto (title choice, page shape, provider tags, then the default), RTL manga, LTR comic, vertical/webtoon.
- Page layout: Auto (spreads in landscape, single in portrait), single page, double page, smart spread.
- Spread offset: cover alone or offset by one, per title.
- Wide pages: in double and smart spread layouts, a landscape page takes a spread of its own, shown as one page (isolate, the default) or split into its two halves across the spread. Pages without known dimensions pair as before.
- Max strip width: Auto (stored as 100: full width on phones, about 70% on wide screens) or an explicit 40-99%.
- Page number and chapter transition screen visibility.
- Fit mode: Auto (screen when paged, width in strips), width, height, contain, cover, original.
- Tap zones and tap zone overlay.
- Navigation direction.
- Page transitions.
- Background color.
- Spacing between webtoon pages.
- Image smoothing.
- Preload ahead and behind.
- Prefetch budget presets.
- Keep-awake where supported.
- Fullscreen behavior.
- Keyboard shortcuts and shortcut editor.
- Mouse wheel behavior.
- Reader chrome visibility.
- Gesture sensitivity.
- Double-tap zoom level.
- Pinch zoom sensitivity.
- Webtoon page gap.
- Long-strip optimization.
- Low-memory mode.
- In-reader changes apply to this title or all titles, chosen in the quick panel. The quick
  panel's controls (scope, reading mode, layout, fit, strip gap, background and keyboard hints)
  use stage-only surfaces and colours independent of the app theme; disabled options explain why
  they are unavailable, and changing the scope keeps the panel geometry stable.
- Reset per-title overrides.
- Reader diagnostics.

### Extensions Core

The extensions runtime must provide:

- Universal provider API.
- Provider metadata and manifests.
- Provider capabilities.
- Provider installation, uninstallation, and updating.
- Provider health checks.
- Provider settings.
- Provider permissions.
- Provider version compatibility.
- Search, advanced search, browse, details, chapters, pages.
- Recommendations and related manga when supported.
- Tags, genres, languages, and content ratings when supported.
- Rate limiting and request handling.
- Error normalization.
- Extension logs.
- Security boundaries.
- Capability negotiation.

Provider capabilities must include support for search, advanced search, latest, popular, details, chapter list, page list, recommendations, related titles, tags, languages, NSFW/content rating, authentication, anti-bot limitations, downloads, tracking integration, official API mode, and scraping mode.

### Extensions SDK

The SDK must support official API providers and scraping providers through the same standard contract.

It must include:

- TypeScript types.
- Manifest schema.
- Capability declarations.
- Validation helpers.
- Request helpers.
- HTML parsing helpers.
- Rate-limit helpers.
- Error helpers.
- Test harness.
- Mock provider examples.
- Provider author documentation.
- Version compatibility rules.
- Recommended extension project structure.

### Extension Installation

Sources come from one place: the store, which shows the signed MangaVerse catalogue ([`source-catalog.md`](source-catalog.md)). Links (`mangaverse://install-extension` and `/providers/add`) only open a source that is in it.

Safety requirements:

- Do not bundle third-party source extensions by default unless explicitly approved.
- Install only what the catalogue lists and its signatures prove. Say "Verified publisher" only when that check passed.
- Show capabilities, sites, languages and content before install, and ask when an update needs more.
- No registries, publisher keys or addresses typed by a reader. Developer mode, on desktop only, installs a recipe file from this computer after a full review.
- Support pausing, disabling and revoking a source.
- Keep provider distribution separate from the app shell.
- Sources installed before the store keep working. Those that are not in the catalogue get no updates.

### Provider Settings

Provider settings must support:

- Enable/disable provider.
- Content languages: inherit the app choice, an explicit ordered list, or every language.
- NSFW on/off.
- Excluded tags.
- Included tags.
- Content rating filters.
- Region or locale when supported.
- Authentication settings when supported.
- Provider-specific options.
- Provider-specific rate limits where appropriate.
- Provider-specific default sort where supported.
- Provider-specific search behavior where supported.

Settings must affect search, browse, recommendations, updates, library refresh, migration search, and related title discovery. Unsupported settings must not be shown as available.

### Content Languages

- The app stores one atomic content-language choice: `all` languages, or a canonical ordered list (`only`). It is never inferred from the interface language.
- A provider setting is `inherit`, `all`, or its own list. `inherit` follows the app choice and is never stored as a copy of it.
- Precedence is a temporary search filter, then an explicit provider choice, then the app choice. A search filter applies to that query only and never rewrites a saved preference.
- `all` means every verified translation, including languages a source adds later. An unknown language (`und`) is a real value, not English and not a wildcard.
- A provider's declared languages narrow an explicit list; a list with no overlap shows a typed no-match with the available choices instead of broadening the request.
- The reader's chapter sheet previews the title's chapters in each of the reader's content languages. Previewing saves no choice; opening a chapter in a language outside the effective choice sets the title's chapter language to it.
- Chapter lists filter by the effective choice, matching a base tag to its script/region variants (`pt` covers `pt-BR`, `pt-BR` covers only itself). A bookmarked chapter or download stays addressable after the choice changes.
- Existing saved language lists are read as the `only` choice they meant, canonicalized and in order; the new field is the only one written afterwards.
- Settings → App edits the app choice with the same picker as first-run setup (All / Only cards and a searchable multi-select with chips, a 32-language cap and inline validation); onboarding's Languages step shows each language's native name beside its localized name, the option list has a match-count header while filtering, and removing a chip names the localized language; a mode switch saves at once, chip edits save when the combobox closes or the field is left, and an empty `only` list is never saved. The App settings choices sit flat inside the Content card (no nested card) and switch rows keep the switch inline beside the label from phone widths up. Search shares the same language list.

### Theme appearance and pet

- Settings → Theme exposes a Light / Dark / System color mode (`appearance`; System follows the device) as one shared radio-row control (panel of three rows with live theme swatch, one-line explanation and radio seal, 62–66px targets, arrow-key roving selection, labels visible at every width, shared with onboarding) and no duplicate Dark mode switch (fixed-mode legacy presets disable it), and a pet picker: Follow theme (`auto`, the default) or one of the seven theme pets. Selecting a theme tile uses the Inner Seal (tile tint + inset primary hairline + check seal inside the preview) without changing the tile box, and app scroll edges are neutral black cast shadows in light and dark. An explicit pet overrides the theme's pet wherever the app shows a pet (onboarding, status and empty surfaces). It also exposes the status-page illustration style and animation concept (below). Shared cover frames, placeholders and skeletons use the approved 2:3 cover ratio.
- Both settings are optional, persist locally, sync with the theme preference and are included in backups. Older backups without them stay valid; an unknown stored or imported pet falls back to `auto` and an unknown appearance is ignored.

### Recipe v2 contract

- Recipe documents are discriminated by `schemaVersion`: v1 keeps its frozen GET-only validation and results, while v2 adds explicit per-operation request plans, declared language modes and paged chapter feeds. Both are validated before any request and share one canonical document digest.
- Each v2 operation declares its language mode. `none` sends no parameter; `one` sends exactly one resolved language and refuses `all` or a longer list; `repeated` sends bounded repeated query values (for `all`, the document's declared canonical languages); `full-feed` omits the parameter for a documented complete feed and filters mapped chapters locally by canonical language and alias.
- The host checks the operation's method, full origin (https, default port, no credentials), decoded path shape, query names/literal values (no raw/decoded semicolons or CR/LF, no raw whitespace/control, no fragment), headers, body and language value count before I/O. A request outside the plan is a typed grant refusal and makes no network call; the same URL rules apply to redirect final URLs.
- Desktop only: a v2 operation may declare `HEAD` or `POST` with a bounded body (`form`, `json` or a pinned read-only named `graphql` query with typed variables; no mutations, subscriptions, batching, introspection or caller-chosen content type). Body fields are declared from typed params or literals and the host validates/canonicalizes the body before I/O; request and response bytes count against the job and rolling budgets, and `HEAD` counts response headers only. Web and the gateway remain GET-only end to end and refuse a declared non-GET, context-header or state-slot operation regardless of capability declarations.
- A v2 operation may declare host-owned context headers (`referer`, `origin`, `user-agent`) by name only; main derives the value from the reviewed source URL without query/fragment, the validated target origin or the truthful app user-agent, never from worker-supplied literal headers. Credential headers (Cookie/Authorization) are never recipe literals: they come only from isolated host-owned slots declared per operation. Desktop main enforces the same method, URL template, query, header, content-type/body and state grants per installed recipe beside its allowlist/SSRF/address checks; web direct and gateway paths reject every non-GET or body request before any network call.
- Desktop redirect rules are explicit: GET follows up to five hops with allowlist/address revalidation; HEAD keeps HEAD (never downgraded to GET) and has no body; POST never follows a redirect or downgrades to GET. Context headers are stripped on every redirect and credentials on cross-origin redirects before reauthorization.
- Host-only session/token slots are isolated per installed provider partition `(providerId, digest)`: cookies match exact hop host/path/expiry/secure rules (declared cookie capture stores every followed redirect hop's `Set-Cookie` against that hop's URL and rebuilds each next hop's Cookie header from jar matches; refused POST redirects capture nothing, undeclared operations capture nothing, and per-cookie size plus a 16-header per-chain cap refuse overflow typed as `network.cookie-limit`) and tokens inject only into the declared credential header; state survives restart only through S4 safeStorage sealing (memory-only when the OS store is unavailable, never plaintext). A digest change or uninstall/revoke rotates/clears the partition and its slot contents, and responses never expose `Set-Cookie` or raw slot values.
- A v2 chapter feed follows page, offset or cursor pagination within 20 requests and 2,000 raw rows per pass, deduplicates by release identity across pages and returns `{items, complete, next?, reason?}`. Continuations bind provider id, recipe digest and operation with a truncated-hash binding and integrity checksum and are validated by the host and worker before any request; a repeated cursor stops with a typed reason; a partial transport failure keeps mapped rows with a retry continuation; an over-bound token returns `continuation-too-long` with no `next` instead of an invalid RPC result. An explicit cap never permanently disables a provider.
- A job may make at most 20 requests and receive at most 8 MiB (successful and non-2xx bodies counted before outcome classification, read capped to the remaining budget); the host also accounts a true sliding per-provider request/byte window whose events decay independently as they age out. The host watchdog, gate, cancellation, staleness and redirect checks still bound the work, and blocked/cancelled/stale jobs emit no writes.

### Library

The library must support:

- Grid, list, and compact layouts.
- Categories.
- Sorting and filtering.
- Search within library.
- Continue reading, or titles to start while nothing is in progress.
- New chapters, without the titles already in Continue reading.
- Reading status.
- Favorites.
- Per-title progress.
- Unread chapter counts.
- Last read chapter.
- Last updated time.
- Publication status, release pace, first year, audience, final chapter, score and followers, each only
  when the source supplies it.
- Cover management.
- Duplicate/title matching across providers.
- Unified manga identity model.
- Bulk editing.
- Bulk category assignment.
- Bulk migration.
- Custom covers.
- Pinned categories.
- Failed update report.
- Library update queue.

When the same manga exists on multiple providers, the user should see one library item with multiple provider mappings. The user must be able to choose a default provider and switch providers from the manga detail page.

### Manga Identity Model

The universal identity model must support:

- Internal app manga ID.
- One or more provider mappings.
- Provider manga IDs.
- Canonical title.
- Alternative titles.
- Authors and artists.
- Description.
- Cover.
- Tags.
- Status.
- Content rating.
- Language.
- Default provider.
- Preferred chapter source.
- Tracking links.
- User overrides.
- Merge/unmerge state.

### Manga Detail Page

The detail page must support:

- Cover, title, alternative titles, author, artist, description, tags, status, content rating.
- Provider/source indicator.
- Provider switcher when multiple mappings are attached.
- Add/remove from library.
- Start reading and continue reading.
- Chapter list sorting and filtering.
- Read/unread state.
- Download/cache state if supported.
- Tracking status if supported.
- Recommendations and related titles if supported.
- Migration action.
- Provider settings shortcut.
- Per-title reader settings.

### Search And Discovery

Search must support:

- Global search across enabled providers.
- Provider-specific search.
- Advanced filters where supported.
- Language filters.
- Include and exclude tag filters.
- NSFW/content rating filters.
- Sort options where supported.
- Capability-aware UI.
- Empty, loading, error, and partial failure states.
- Deduplication when possible.
- Provider attribution.
- Independent retry for failed providers.
- Recent searches.
- Saved searches.
- Browse latest, popular, tag, provider.
- Full lists without a dead end: every section opens a full list, and when a provider's own list ends, its paged list goes on below.
- New chapters grouped by when they came out, from the last hour to the year, where the provider gives dates.
- Recommendations and related manga where supported.

Slow, broken, or limited providers must not break the full page.

### Migration

Migration must support:

- Single-title migration.
- Batch migration.
- Target provider search.
- Match confidence scoring.
- Manual review before apply.
- Preservation of progress, categories, favorite/library state, tracking links where possible, reader settings, and user overrides.
- Warnings for downloaded chapters and provider-specific data that may not migrate cleanly.
- Preflight continuity: downloaded chapters stay saved and readable offline on the old source mapping (never deleted), and the last-read chapter is compared with an equivalent target chapter where one exists; read state remains on the old chapter.
- Post-migration verification against the local library and a destructive undo confirmation from the result and history.
- Backup recommendation before major migrations.
- Summary before apply.
- Report after apply.
- Rollback where feasible.

Large migrations must never silently replace library state.

### Themes

The app must ship with visually distinct themes:

- Minimal light.
- Minimal dark.
- Vercel-inspired monochrome.
- Sakura.
- Cyberpunk.
- AMOLED black.
- Warm paper.
- High contrast.
- System theme.

The theme system must support design tokens, light/dark variants, accent colors, radius scale, typography scale, surface colors, reader backgrounds, persistence, theme previews, future custom themes, animated theme switching, and per-theme motion intensity where appropriate.

### Motion

Motion must be part of the design system, not decorative afterthought.

GSAP should be used for:

- Onboarding.
- Route transitions.
- Library grid reveal.
- Manga card hover/focus interactions.
- Reader chrome show/hide.
- Reader mode transitions.
- Theme switching.
- Extension install confirmation.
- Empty states.
- Search result reveal.
- Settings panel transitions.
- Desktop command palette.
- Webtoon scroll enhancements where appropriate.
- Provider install flow.
- Migration review flow.
- Backup/restore success states.

Motion constraints:

- Reader performance must not be compromised.
- GSAP must not interfere with scroll, gestures, tap zones, zoom, or page preloading.
- Avoid excessive animation during reading.
- Respect `prefers-reduced-motion`.
- Every animation must provide orientation, feedback, continuity, hierarchy, or delight.
- Animation logic must be isolated from business logic.
- Shared motion patterns live in `@app/design-system`, with motion at `@app/design-system/motion`.

### Backup And Restore

Backups must include:

- Library.
- Categories.
- Reading progress.
- Read/unread chapters.
- Reader settings.
- Provider content-language overrides (host-allowlisted selection only).
- Safe source references for installed providers (no recipe, approval, health or credentials).
- Theme settings.
- Shareable app settings (including locale and content-language choice); device-local DNS, cache and low-memory settings stay local.
- Tracking metadata where feasible.
- Manga identity mappings.
- Migration history where useful.

Backup/restore must support manual export/import, validation, restore preview, conflict handling, destructive action warnings, and optional automatic backup if feasible.

### Tracking

The architecture must allow tracking services later without hardcoding one provider. Future tracking may include read chapter sync, score/rating, reading status, start/finish dates, re-read count, external links, and provider-to-tracker matching.

### Offline And Cache

The app should support:

- Recently read chapter cache.
- Optional manual chapter download/cache where feasible.
- Clear cache.
- Storage usage page.
- Per-provider cache size.
- Failed image retry.
- Cache corruption handling.
- Documented PWA limitations.
- Documented desktop file system advantages.

Offline is a state, not a page: local surfaces (Library, downloaded chapters in the Reader, Settings,
Backup) never block or change layout without a connection. A quiet "Offline" chip beside the page
title (a soft badge with a 6px icon gap) and in the sidebar footer is the only global cue; network actions (Discover, source search,
sync, downloads) explain themselves in place, keep cached content visible and run queued work
automatically on return, with a debounced (about 3s) polite announcement and no takeover. A fully
saved chapter read offline names "Downloaded · Offline" in the reader chrome metadata.

Status pages share one `StatusPage` pattern wearing the active theme's pet (Sumi fallback; a
root crash before a saved non-default theme applies wears the default Hanko Pop pet, Pon) and a
single `h1` that receives focus: route errors inside the shell are polite status regions with
Retry reloading data then clearing the boundary and Back to library; the root crash is chromeless
with `role="alert"` and hard-reload recovery; 404 offers library search plus Back to library and
Go to Discover; empty library and no search results wear the pet decoratively at the same
280/340/380px art sizes and lead outward (the first-run library offers Go to Discover and Restore
a backup)
(no-results names the query, suggests a near recent search and offers wider scope / clear search);
an invite link that no longer works (`/invite`) is chromeless sign-in recovery. Motion is Peek &
Blink by default (transform and opacity only), static under reduced motion, paused offscreen.
Settings → Theme → Status pages lets the user pick the error-page illustration style (Sumi & the
Theme Pets by default, Broken Koma, or Hanko-kun Seal) and the animation concept (Peek & Blink by
default, Panel Slide, or Stamp Impact) with a live preview. The style only changes the error pages
(500, crash, 404, expired invite); empty states and onboarding always keep the active theme pet.
Both choices persist locally, travel in backups and sync, and old backups restore to the defaults.

Discover loading mirrors the real browse grid: preview sections request two rows at the widest
column count (16 titles) and render the auto-fill browse grid (148px phone / 168px tablet-desktop
minimum tracks: 2 columns at 390, 3 at 834, 6 at 1440), clamped to exactly two rows of real
`MangaCardSkeleton` cards (2:3 covers) so loading and loaded geometry match; provider and section titles are
real, skeletons are decorative, one polite loading status names the provider, and all-sections
failure is one page-level ErrorState. A short, nonempty result keeps the two-row reservation so
later sections stay in place.

### Desktop

Electron desktop must support:

- Custom protocol links for extension install.
- Native file import/export where possible.
- Better storage handling where possible.
- Keyboard-first navigation.
- Command palette.
- Window controls that fit the design system.
- Fullscreen reader.
- External link handling.
- Local backup files.
- Diagnostics.
- Desktop-only capabilities over validated IPC and typed RPC, not an HTTP service.

### Web/PWA

Web/PWA must support:

- Installability where supported.
- Browser-safe storage.
- Manual extension URL import fallback.
- Protocol handler support where supported.
- Clear messaging when browser capabilities are unavailable.
- Responsive layout.
- Mobile gestures.
- Desktop browser keyboard shortcuts.
- Progressive enhancement.

Critical flows must not depend solely on browser protocol handlers.

## Local-First Performance Requirements

- Startup must be fast.
- Local reads should come from SQLite or local cache first.
- Remote/provider calls should hydrate local state asynchronously.
- App should feel instant through optimistic updates, prefetching, and cache-aware navigation.
- TanStack Router should use intent preloading where useful.
- TanStack Query should use explicit query keys, sensible stale times, cancellation, and optimistic updates.
- Long lists must be virtualized.
- Large feature areas must be lazy-loaded.
- Reader rendering must be isolated from app shell rerenders.
- Page preloading must be intelligent and memory-aware.
- Provider calls must be tracked for latency and failure.
- Extension parsing must not block the main thread when avoidable.
- Database indexes must support common library, chapter, identity, search history, and provider mapping queries.
- Low-memory mode must reduce preloading, thumbnails, cache pressure, and animation intensity.

## Accessibility Requirements

- Keyboard navigation.
- Screen-reader-friendly labels.
- Visible focus states.
- Reduced motion.
- Sufficient color contrast.
- Large touch targets.
- Clear error messages.
- Keyboard-accessible reader controls.
- Dialog focus trapping.
- Escape-to-close where appropriate.
- Non-color-only status indicators.
- High contrast theme.
- Focus must not be obscured by sticky chrome or overlays.

## Testing Requirements

Testing strategy must include:

- Unit tests for pure packages.
- Integration tests for DB repositories.
- Contract tests for provider SDK.
- Reader interaction tests.
- Tap zone tests.
- Reader mode tests.
- Migration tests.
- Search aggregation tests.
- Theme tests.
- Accessibility tests.
- Basic E2E flows.

Critical flows to test:

- Add provider.
- Search provider.
- Add manga to library.
- Open manga details.
- Start reading.
- Continue reading.
- Change reader mode.
- Use tap zones.
- Switch provider for manga.
- Migrate manga.
- Backup.
- Restore.
- Change theme.
- Reduced-motion mode.

## Platform Constraints

- Browser storage quotas vary by browser and device.
- PWA protocol handler support is limited and cannot be required for install flows.
- Browser extension sandboxing is weaker than a native process sandbox unless workers/iframes and strict manifests are used.
- Desktop can provide better file system and SQLite behavior than web.
- Electron increases bundle/security surface, so desktop APIs must be explicit, minimal, and isolated.
- Provider scraping may break due to site changes, anti-bot systems, or legal risk.
- Cloud sync must not assume provider code or source distribution is centralized.

## Open Questions

- Which Electron SQLite driver should be used for desktop: `better-sqlite3`, `sqlite3`, libSQL, or another option?
- How strict should browser extension sandboxing be in the first implementation: worker-only, iframe plus worker, SES-style compartment, or trusted bundle execution with manifest limits?
- Should extension packages be plain JS bundles, JSON manifests plus scripts, WASM, or a hybrid?
- How much provider code should be allowed to execute locally?
- What signing/checksum model is realistic for community extensions?
- How should provider authentication secrets be stored on web vs desktop?
- How should global NSFW preferences combine with provider-specific preferences?
- What confidence scoring rules should duplicate manga detection use initially?
- What merge/unmerge UI should be used for ambiguous identities?
- How much offline chapter caching is realistic in browser storage?
- How should restore handle missing providers or unavailable extension registries?
- How should broken providers be quarantined or disabled automatically?
- How should motion scale down for low-performance devices beyond reduced motion?
- How should the reader handle extremely long webtoon chapters without excessive DOM and memory usage?

## Acceptance Criteria

- Documentation exists for product spec, plan, architecture, design, and agent instructions.
- Agents are instructed to read the right documents before implementation.
- The next implementation phase targets a client-rendered React and TanStack Router shell, Electron, Drizzle, SQLite, shadcn/ui, GSAP, and local-first architecture.
- Package boundaries are explicit and prevent UI/features from reaching into provider, database, reader, or platform internals.
- Extension safety and provider distribution separation are documented.
- Reader requirements exceed the current implementation and directly address tap zone reliability.
- Motion requirements are integrated into the design system and constrained for reader performance.
- Performance, caching, prefetching, optimistic updates, and local-first behavior are first-class requirements.
- Cloud sync is documented as a later phase after local correctness.
