# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/). The desktop app's version is the `version` in
`apps/desktop/package.json`, and a release tag must equal it (`v0.1.0`).

## [Unreleased]

### Added

- `/backup` now contrasts manual on-demand backup snapshots with live account sync status (automatic cadence, last-synced time, pending changes, and a direct link to Sync settings, or device-only storage guidance when signed out) (#1000).
- Promoted MangaDex 0.1.3 (revision 2), Flame Comics 1.1.0, and Dynasty Scans 1.1.0 to the production gateway policy.
- v2 recipes can now extract embedded JSON payloads from HTML pages (`jsonScript`), substitute per-item fields in JSON templates (`values`), and filter JSON item lists (`itemFilter`), unlocking direct CDN covers and full Discover sections on Next.js sources such as Flame Comics.
- Drafted nightly gateway policy entries for Flame Comics 1.1.0 and Dynasty Scans 1.1.0.
- First-session blocking sync screen featuring the active theme mascot, live progress bar, GPU confetti celebration on completion (respecting reduced motion), and graceful offline retry/continue recovery, paired with a one-time sync configuration prompt sheet when sync has not yet been set up.
- Dedicated User Profile view (`/profile`, accessible from Settings and the mobile More sheet) showing the reader's active mascot identity, sync/encryption status, live library snapshot, connected devices, and an owner-only Admin Panel entry, alongside enhanced user summary metrics and status/email filters on the Admin Panel (`/advanced/invites`).

### Fixed

- Idle route preloading now pauses whenever a web app update is waiting or applying, and retiring Service Workers abort released upstream fetches cleanly so accepting an update reloads reliably.
- Profile hero card now keeps email addresses and sync status badges readable on single lines across phones and desktop, and the one-time sync setup prompt closes immediately when navigating away from home routes.
- Mobile edge-swipe back and forward gestures now suppress competing View Transitions reliably, History row swipes no longer trigger clipped or duplicate `view-transition-name` errors, and aborted View Transitions recover cleanly without failing navigation.
- Primary shell routes now warm gently on idle and on touch/pointer-down, eliminating cold-start lazy-chunk delays and blank jumps on first mobile tab visits, and hierarchical routes settle with GPU-composited `push`/`pop` transitions (without double-animating over active cover flights).
- Cover-travel transitions stop polling layout/computed styles on every animation frame, and first Reader open defers initial filmstrip thumbnail hydration while serializing thumbnail downscales behind full-page decodes to keep 60–120fps smooth.
- Covers that share a memory-cache key with another card on the same page (such as Discover hero and section rails) no longer get stuck as placeholders when the sibling populates the memory cache between render and effect.
- Web gateway resource plans (`cover` and `page`) now accept bare numeric asset cache-buster timestamps (such as `?1359562508`), fixing cover loading on sites like Dynasty Scans.
- Expanded Discover sections no longer snap scroll back when page 2 loads, Most read cards now have the library heart button, Discover poster cover fades stay above arriving cover art during swipes, and app error states render the crafted themed status scene instead of a raw red alert box.
- Nested Settings pages (Backup, Storage, Theme, and Advanced tools) now show the Back button to Settings, Settings no longer repeats an Advanced row under the Advanced section, and mobile edge-swipe back no longer replays cover or route-enter animations after the swipe completes.
- Mobile Shop details now open as an iOS-style bottom sheet with interactive swipe-down dismissal instead of a full-screen side drawer, solid bottom sheets across the app support interactive drag dismissal and smooth internal stack transitions, Title Detail chapter controls use tighter vertical rhythm, line tabs morph smoothly across width and position on GPU transforms with gentle panel arrival, `lint/css-conventions.mjs` guards against layout-property CSS transitions, and remaining page/section failure states across Storage, Diagnostics, Theme, and Migration render crafted illustrated error scenes.
- Hardened local SQLite and Drizzle usage against database edge cases: added `busy_timeout = 5000` and `secure_delete = ON` on native connections, upgraded `withTransaction` to `BEGIN IMMEDIATE`, fixed outer-`db` leakage in `initializeAuth`, made `upsertMangaIdentity` atomic in one transaction, enforced `PRAGMA foreign_key_check` before `COMMIT` with guaranteed `DETACH` during snapshot imports, and added migration `0024_fk_indexes` so every foreign-key column across all tables is indexed.
- Hosted web no longer prompts signed-in or signing-in users with local-only/offline choices (`Keep local only`, `Local library · works offline`, and local-first landing/onboarding copy stay desktop-only), and empty-device web sign-ins complete directly without an unnecessary upload prompt.
- End-of-chapter "Mark read & close" now awaits durable read-state persistence before closing both the completion dialog and the reader (keeping the reader open if saving fails).
- Manual backup export now attaches the download link and defers `URL.revokeObjectURL` so iOS Safari does not cancel blob downloads, and `/backup` export/restore page errors render the crafted themed `ErrorState` instead of raw destructive alerts.
- Long virtualized chapter lists (e.g. 295+ chapters) now bind their scroll parent and rounded scroll margin reliably even after async loads, use higher overscan without blocking `flushSync` scroll commits, and recover with fallback rows instead of rendering blank gaps on fast mobile scrolls.

## [0.2.3] - 2026-12-31

### Added

- A cover now travels: from its card, a History row or Continue reading to the title page or the reader, and back to its place. Buttons answer while it moves; with reduced motion, or in a browser without view transitions, the page just changes.
- A title opens with its cover and name at once, while the rest is still loading.
- The reader's chapter sheet turns between your content languages as a 3D drum: swipe it on a phone, or pick a language by name. A chapter opened in another language keeps Next and Previous in it.
- Discover's full lists no longer stop at the first page: every title a shop sends is shown, and when a shop's list ends its other titles continue under "More from" the shop. "Most read" has "See all" too.
- New chapters are grouped by when they came out (last hour, today, yesterday, weekday, last week, month, year), with chips to jump between them, for shops whose recipe gives dates. Recipes can now declare `latestChapter` and `latestChapterAt`.
- Promoted MangaSushi, Olympus Scanlation, and Flame Comics to the production gateway policy.
- Drafted nightly gateway policy entries for MangaSushi, Olympus Scanlation, and Flame Comics.
- declarative clientFilter search support with diacritic-insensitive token matching, relevance ranking, local pagination, and bounded in-memory TTL catalog caching for static-index v2 recipes (#951).
- compact sticky glass section header with Back button and truncated title while scrolling Discover expanded section lists (#949).
- GPU-composited enter/exit animation for the bottom reader deck and mobile page timeline performance optimizations (#948).
- Scrolling fast through a chapter no longer asks to retry pages: a page that came on screen while it was still waiting in the background line stayed at its end, and the next page turn could cancel it. Now it goes to the front.
- The whole chapter loads quietly after the pages around you, so jumping ahead finds them ready. Data saver and low-memory mode load only what they did before.
- The next chapter gets ready as soon as the one you read is fully here, instead of near its end, and twice as many of its pages wait for you.
- Saved covers and pages show at once instead of waiting for the app to note that you saw them.
- Covers and pages show as soon as they arrive on the web instead of waiting to be saved, also when the device is full.
- A cover that failed tries again after 2 seconds instead of 10.
- A page that failed to load comes back by itself once its site answers again, and after a fast scroll the pages on screen load before the ones you passed.
- Covers load a full screen ahead while you scroll, the ones on screen go first, and covers you scrolled past no longer hold up the line. Early loading did not work before, because the app scrolls inside its own area.
- reviewed, strictly bounded POST operation support (empty, form, and JSON bodies plus XMLHttpRequest header) across the recipe SDK, web gateway plan compiler/Worker, platform transport, and recipe/policy CLI tools to unlock Madara shops such as MangaSushi (#950).
- Automatic language-based installation of verified default official Store shops (`weebcentral`, `mangapill`, `mangagoku`, `asurascans` for English; `zonatmo`, `ikigai`, `apollcomics`, `olympus` for Spanish) through the signed-recipe verification path once signed in, online, and a verified catalog is saved on the device—respecting adult-content settings, platform and host-version compatibility, and never reinstalling shops the reader explicitly uninstalled—alongside audited language-ranked default Home shop selection in Discover (`resolveHomeProviderId`) that always preserves explicit user choices.
- Extended recipe schema v2, web gateway policy plans, recipe provider runtime, and Discover integration to support optional `browseTrending`, `browseRecent`, `browseTopRated`, `browseFinished`, and `browseGenre` operations alongside `sections.{trending,recent,topRated,finished,genres}`, letting recipe-based shops offer the full Discover experience (Spotlight hero, rails, finished cover wall, and localized "Browse by genre" tiles) with strict genre parameter validation and backwards compatibility for existing recipes.
- Titles say more about themselves. Covers show whether a title is ongoing, completed or on hiatus; the title page names the author, how often a new chapter comes out, the year it started, its score and its followers; About adds the audience, the last chapter, the time you have left at your own reading speed, and genres that open more titles like it. Search has chips for ongoing, completed and hiatus titles. Only what the shop provides is shown.
- Automated CI gateway policy signing and Cloudflare KV (`policy:active`) publishing for both nightly (`gateway-nightly`) and production (`gateway-production`) via `.github/workflows/gateway-policy.yml` and non-interactive `scripts/gateway-policy.mjs sign --key-env <VAR> --channel <nightly|stable> --yes [--out <file>] [--no-write-policy]`, and drafted Weeb Central, MangaPill, TmoManhwa and ZonaTMO into `gateway/policy.nightly.json` (revision 5) (#804).
- Resumable readable-to-encrypted account migration (#764 E5): existing unsealed accounts can now enable end-to-end encryption from Settings → Sync or onboarding, encrypting every synced collection (including held collections, per-field settings, and deletion tombstones) in bounded batches, verifying every copied row via `pull_sealed` before atomically deleting readable rows and locking the readable store (`finish_sealing`), retrying on concurrent older-app writes (`SG007`), refusing to drop oversized near-1 MiB records, and surfacing `SG006` as an update-needed sync status.
- End-to-end encrypted account protection and device opening (#764 E4): required 7×4 recovery code save step (copy, `.txt` download, and confirmation), opening data on a new device via a 5-minute single-use transfer code or recovery code, starting over with a 7-day waiting copy that an open device can cancel, renewing the recovery code, and rotating the encryption key after a lost device.
- Chronological reading history at `/library/history` with title search, resume links, single/multi-select and time-range clearing, and session-only Incognito mode that pauses recording reading history and chapter progress (#764).
- Per-account byte limit on the encrypted sync store (`sync.sealed_records`, default 32 MiB, counting waiting copies) enforced inside `sync.push_sealed` with SQLSTATE `SG009`, while still permitting deletions and non-increasing replacements and keeping local reading and saving unaffected (#879).
- Added four GET-only, web-compatible v2 source recipes (Weeb Central and MangaPill in English; TmoManhwa and ZonaTMO in Spanish) with sanitized offline replay fixtures, EN/ES nightly shop listings, unsigned web gateway descriptors, and offline replay and gateway validation tests (#804).
- The reader opens a chapter wheel at the current chapter. Scroll or drag to browse, then tap a chapter or press Enter to open it (#893).
- invites are now a link: open it, press Come in and you are signed in, with no code to type. It works once and for 7 days, only until the first sign-in, and the owner can email it or send it by hand (#764).
- Developer mode (desktop and nightly web, under Advanced): validate local recipe files (install unsigned local recipes on desktop after review, or run live GET-only test requests through the nightly web gateway for allowed sites), show draft sources in the nightly store, and inspect the last 50 redacted recipe requests and responses in memory (#788).

### Changed

- Non-MangaDex image hosts can now fetch up to 12 covers or pages at once (stepping down to 6 on a rate limit), and simultaneous cover cache reads share one database scan per tick.
- The app has its own icons, drawn for MangaVerse as one set, and each one makes a small move when you point at its button or press it: the bin opens its lid, the arrow leans its way. They follow the theme's pen and stay still with reduced motion.
- On the store street, the sign with a language hangs over its first shop and stays in view while you walk past its shops, so it is never cut on a phone. Without a connection, a line on the pavement says so and covers no shop.
- Settings are a quiet list now: only names and their answers, and a short line only where a choice has a cost. On phones the choices open from the bottom of the screen, here and in every other list of choices. On a computer the groups stand on soft panels in two columns, thin lines part the rows, and the list beside an open page is a small sidebar. Updates shows only in the desktop app, where it does something.
- The basic settings were made again: the languages you read are tags, with yours one tap away and none meaning every language; the app's language lists each one in its own name; the space for covers and pages is a slider over real sizes that says what is in use and applies when it is let go; and reader settings open with a small page that shows each choice at once.
- Every list of choices marks the chosen one with a check on the right, on phones and computers.
- On phones the languages you read, the search language and the actions for selected titles open from the bottom of the screen, instead of a list that could be wider than the screen. The languages list has a Done button.
- On phones the library filters, a title's preview and a shop's error details open from the bottom of the screen too, not from the side.
- The edge of a scrolling list is the same dark shadow as the page's; it no longer fades to white.
- App settings put the language, space for covers and shortcuts together under "This device", and the reader settings of one title show only what differs from your other titles.
- The web gateway's daily limit per account is flexible: past a share of 10,000 requests a reader goes on while 40,000 are left for the four others (`DAILY_KEPT_FOR_OTHERS`). One account may use 80% of a source's pace instead of half.
- The web gateway asks its limiter once for most pages and twice for a new cover instead of up to four times (one more on MangaDex). Pictures have their own pace on every source but MangaDex (`IMAGE_RPM`, `IMAGE_BURST`), also when a shop serves them from its own site, and no longer count toward how many requests a source gets at once. Nightly runs faster paces first, to be measured.
- History is a plain list made for touch: tap a row to go on reading, swipe left to delete, swipe right for the title page and hold for every action. Deleting and clearing a time range offer Undo, chapters read in a row share one line, and wide screens show the last seven days beside the list.
- Place History in the primary navigation bar (Discover, Library, Search, History) and move Store into the mobile More sheet.
- outbound recipe, provider, and gateway fetches now send a standard web-browser User-Agent and kind-appropriate Accept/Accept-Language headers while preserving gateway header-injection blocks and imageReferer rules (#943)
- Unified the reader's top-left `ReaderBackPill` into a single persistent control that keeps showing the series title and chapter for a brief intro peek after a chapter opens (cancelling immediately on tap, scroll, or page turn), then smoothly GSAP-morphs down to the round exit button and expands smoothly back in place whenever center-tap chrome opens (snapping instantly under reduced motion).
- Installed web PWAs now run throttled background service-worker update checks on visibility resume, reconnect, and a 30-minute visible interval (while preserving ask-first W9 reader safety), paired with an upgraded floating glass `UpdatePrompt` card featuring an applying state and reduced-motion-safe entrance; the Store now silently refreshes stale catalogs on visit and visibility resume, quietly auto-applies verified non-escalating shop updates (`needsReview: false`) without touching review-required updates, and displays a calm `Web & Desktop` platform badge on dual-platform shops across all 10 locales.
- Sped up cover loading and perceived responsiveness across web and desktop: bounded the hot in-memory cover LRU cache to 250 entries (64 in low-memory mode) with clean revocation on shop-cache clear and disk eviction, bypassed `IntersectionObserver` gating on Frame 1 for already-hot covers in `CachedCoverImage`, coalesced concurrent cover resolutions and parallelized decode-capability probes in `cover-cache-store`, raised the per-host byte-fetch scheduler to 6 concurrent requests / 25ms spacing, and updated the web gateway to emit `private, max-age=86400, stale-while-revalidate=604800` for public covers while excluding upstream `Set-Cookie` responses from edge caching.
- Hardened the web entry-budget guard to fail closed on zero matched entry chunks and run on `build:vercel-static`, kept the recipe schema chunk off first-visit web loads, and started the Safari/sql.js fallback's `loadLocalProcedures` in parallel with SQLite startup (#910).
- Aligned user-facing copy across all 10 locales (`en`, `es`, `de`, `fr`, `id`, `it`, `ja`, `ko`, `pt-BR`, `zh-Hans`) to use the **Shop / Shops** and **Store** metaphor consistently across navigation, Onboarding, Discover, Search, Library, Manga Detail, Migration, Settings, Store, shop details, empty states, and toasts, while keeping technical terms (`providerId`, `recipe`, `manifest`) in Developer mode, Diagnostics, and internals (#913).
- The source store is now on for everyone on web and desktop, replacing the legacy Extensions screen in navigation, onboarding, and `/providers/add` links while keeping installed source settings pages reachable (#788).
- Theme editor header actions now stack cleanly below the title and description on phones so the description keeps full readable width (#871).
- Small things answer when you touch them: hearts fill, changed numbers roll digit by digit, sliders follow the finger and settle on their step, and switches spring a little. Less motion turns all of it off.
- Cover grids on phones now use 8px outer margins matching their 8px gap, and holding an unsaved title now displays its synopsis in the peek sheet (#840).
- Hanko Pop looks like a printed cover: stamp red and sunflower on neutral paper instead of cream on cream, lighter ink edges, and a deeper black at night. A focused text field shows one bold outline instead of three, the search field on computers has no second box around it, and the clear cross of a search field follows the theme.
- Library shelves now show chapter counts on All saved covers, use lighter card/cover outlines, consistent shelf heading sizing and compact unread badges, and open a plain five-row held-title sheet (Continue reading, Download, Mark as read, Share, Remove from library) on phones (#840).
- Failed cover recovery now preserves `storage-full` errors on web, stops retrying covers that hit full storage without fanning out, and keeps scheduling host recovery checks even if a retry rejects (#840).
- the daily source health check in recipe repositories now tests each web-enabled source through the nightly web gateway (search, details, chapters, pages and one page image), reporting gateway refusals separately from upstream outages while keeping gateway credentials isolated to the check step (#899).
- The daily shop check (`recipe:test --image`) downloads a cover too, so a shop whose chapters work but whose covers do not is reported.
- raised the app version to `0.2.2` and drafted the nightly gateway policy for Asura Scans `1.1.0` alongside `1.0.0`, so builds that support multi-path recipes can update without breaking `0.2.1` clients (#894).
- the web app now downloads a third less JavaScript on the first visit, keeping route code, database procedures, migrations and recipe runtime off the initial bundle (#777).
- The web app's start goes straight from the splash to a complete Discover, with no empty page in between, and a start that hangs offers a reload after a few seconds instead of staying on the splash.
- Every screen now uses the whole window: settings, storage, backup and diagnostics put their cards in columns, Discover and the library show more titles in a row, setup, empty and error pages stand side by side, and the reader's bottom bar is as wide as the top one. On very large screens the content stops at 2400px and stays centred. Phones stay as they were (#840).
- A title page looks the same at every size: the cover is art behind the title, Back, Share and the menu sit on it, and wide windows list chapters in two to four columns. Favorite is in the title's menu, and your reading progress is in its About tab (#840).
- Discover offers twelve MangaDex genres on wide windows, up from six (#840).
- a change made on one device is now sent about two seconds later instead of within five minutes, and going back to the window picks up what changed on your other devices (#764).
- The test site is at nightly.mangaverse.moe, with its own accounts, sync and gateway, and its sign-in emails come from noreply@mangaverse.moe (#862).
- The library opens on what to read: one title to continue, up to three with new chapters, then everything you saved; empty shelves are gone. Search and Filters are icons beside the title, and order, layout, saved views, Select titles, Updates and Activity are in the filter sheet. On phones, pull down to check for new chapters; wider screens have a button for it (#773).
- on phones, themes are now two columns of tiles with a Theme editor row, sheets from the bottom are solid with a handle, and the reader's settings button opens a short View sheet with Show tap zones and Settings. The page strip marks the current page in the theme's colour (#840).
- On phones, each part of Discover now has its own shape: new chapters as a short list, the most read as a numbered chart, genres as tiles, finished series as a wall of covers, then the other sections (#775).
- Covers show the readers' score and how many chapters there are, when the source gives them (#776). On the web, MangaDex scores and new chapter numbers wait for a gateway policy update.
- On phones, Discover opens with full-width covers you can swipe, each with its title, Open and a heart to save it, and the next section showing below (#771).
- on phones, the title page opens with taller cover art behind the header, fading into the page, with Share and the menu on the art, a larger title, and a heart that shows whether the title is saved (#840).
- Scrolling the theme editor with a finger over a slider no longer changes the colour. In the languages sheet, Tab stays inside it, and going back in the browser keeps the language just chosen.
- a chapter is now one row, whatever languages it comes in: "Chapter 12" in your app's language, the languages it exists in and its age, newest first (#840).
- each chapter row has a download button that shows whether it is saved, waiting, downloading or stopped. Hold a chapter, or right-click it, for its other actions. A chapter saved in any language opens from that copy and says it is offline (#840).
- the chapter language list shows only the languages the title has, with their short codes, and a title in one language shows it as plain text (#786, #840).
- a title's offline badge now sits on its cover, and a chapter's download state on its quiet line, so neither moves the page when it appears.
- Covers are now posters: the art fills the card with the title inside it, so more titles fit on screen. The heart means "in my library" everywhere and saves in one tap with Undo, Favorite is now a star, and holding a cover opens a large preview with its main actions. List and compact rows have the heart too (#770).
- installed sources now follow the signed source catalogue: it can add source families without an app update, approve releases for the web, pause or revoke a source, and offer updates without asking each source's site. Nothing changes until a catalogue is published. The web app now refuses to install a recipe it could never run (#788).
- the app now remembers on this device when a source stops responding, so the coming source store can say since when (#788).
- New logo: a reader peeking over an open book. It replaces the temporary gold M and red seal in the app, the browser tab, the installed web app and the desktop app. Inside the app it wears the theme's pet and colours, and the browser tab icon takes the theme's colours. An icon already on a Home Screen may stay the same until it is removed and added again (#787).
- The reader's controls on phones are now one deck at the bottom, within thumb reach: title, chapters and language, settings and exit, a filmstrip of pages, and the previous and next chapter. The phone More menu is gone; its actions are in reader settings. Chapters opens a list with the title's languages instead of leaving the reader, and the reader's top bar on wider screens has equal padding on every side (#774).
- the chapter language button now sits with Sort and Download, the unread count moved into the filter, and titles without a language choice no longer leave a blank line.
- on phones (<600px), tapping Theme inside the More bottom sheet now opens a second page in the same sheet with Back navigation, all themes and color modes, and a capped scrollable desktop/tablet popover; also straightens More row dividers, removes the Default theme badge, and wraps page header actions.
- Hosted gateway now caches covers at the edge for 24h, emits browser Cache-Control headers for cacheable metadata/covers, answers CORS preflights at the edge, and raises burst/concurrency limits to prevent 429s during Discover browsing.
- Web routes reviewed releases of ManhwaUS, Asura Scans, ApollComics and MangaGoku (1.0.1 with cover Referer) through the gateway and marks unsupported recipes as desktop only.
- Improved client local-first perceived speed: pause and auto-resume queued image fetches on short transient 429s (`<= 10s`) with higher per-host pacing (`5` concurrent / `60ms` spacing / `4` prefetch workers), avoid pinning transient rate-limited pages in `failedPages`, add a 200-entry in-memory cover object-URL LRU cache, memoize provider cover referer lookups, throttle `touchCacheEntry` SQLite writes to 5-minute windows, batch chapter-list persistence into a single SQLite transaction (`upsertChaptersBatch`) without wiping existing page rows, parallelize `getDetails` and `getChapters` in `fetchProviderMangaDetail`, debounce reader cache eviction, and warm the next chapter at 75% reading progress.

### Fixed

- The update card at the bottom of the screen no longer hides the top scroll fade on tablets and computers, retrying a failed cover-cache size save resends the requested size, and slider holds stay isolated per pointer type.
- A shop that gives only the day of a chapter, without the hour, shows it under that day for every reader. It could land one day early west of Greenwich. A chapter called "Chapter 12 #3" counts as chapter 12.
- The Motion and Transparency switches read as off while both were fully on.
- The shadow at the top of a scrolled page no longer stands beside a pinned search bar, Discover title or notice, and the lines between the sidebar's sections show in every theme.
- One lost request for a background part, such as the default-shops check or the command palette, no longer replaces the whole app with "Something went wrong". The part is asked for again, and the page stays.
- The installed web app and `/` now open at Discover for a signed-in reader, with the logo on the theme's canvas on phones while it starts, instead of flashing the landing page and an empty page on the way to Library.
- Automatic version bump for manual production web promotions (X.Y.(Z+1)-web.YYYYMMDD.<run>) and per-build /sw.js stamping so installed PWAs detect updates on every deploy.
- Preserved release IDs during library update checks, forwarded POST requests in Developer Page recipe tests, refined Discover sticky header pointer/focus behavior, and hardened client-side search against standalone combining marks.
- lock shell viewport height and overscroll containment on mobile web and iOS PWA so the bottom navigation bar stays pinned to the bottom edge (#947).
- iOS Safari no longer auto-zooms when focusing search or text inputs on mobile (#946).
- touch scrolling on mobile web grids, rails, and chapter lists no longer accidentally opens manga or chapters (#945).
- Store and Settings Y-axis scroll lockups and Settings control flickering on iOS Safari (#944).
- Home/Discover load failures, spurious cancelled detail refresh errors, and slow/failing covers on web shops (#941).
- Fixed recipe-based chapter loading and page-locator refresh (`ensureProviderChapterPages` and `refreshProviderChapterPageLocator`) to send `chapter.providerChapterId` instead of the release-keyed app chapter id when calling `provider.getPages`, fixing HTTP 404 failures when opening Asura Scans chapters in the reader while keeping page ids keyed on the stable `releaseId` (#942).
- Accepted benign raster MIME aliases (such as WebP or PNG bytes served with `Content-Type: image/jpeg` by CDNs) in `gateImageBytes()` by normalizing to the sniffed MIME when both sides are safe supported raster formats while keeping JXL, SVG, unsupported AVIF, and corrupt-byte refusals strict; replaced harsh red error boxes on manga detail covers, detail load failures, and chapter/related load failures with calm cover-initial placeholders, silent background transient retries with reconnect/focus recovery, and `ThemedStatusPage` status surfaces.
- Discover now pins a single calm outage banner at the top of the feed instead of overlaying it on whichever failed section comes first, so partial section recovery never moves the note or its Retry button off screen (#795).
- Discover hero 512px cover upgrades now fetch at background priority without retrying after a 429 ahead of small covers on the same host, and short landscape viewports (such as 568x320) lower the hero minimum height so the primary action stays above the fold (#836).
- Going Back from a title detail page to Search now restores the scrolled position accurately instead of briefly squeezing the grid into one column and shifting upward, and library list row height estimation now matches the measured 134px row height (#812).
- Fixed four UI race conditions surfaced by mobile and cross-engine E2E runs: pending navigation-sheet picks now cancel immediately on `onBeforeNavigate` and primary tab/rail clicks (#909); Search renders its "Searching shops…" status below existing results so typing at 200% text no longer jumps WebKit's scroll position (#897); `TabsContent` hides outgoing panels immediately via `data-ending-style:hidden` so descendant transitions cannot hold stale panels in layout and collapse scroll under a tap (#890); and phone drawers wait for their entry slide animation to finish before attaching GSAP `Draggable` (#791).
- Early theme picks before SQLite hydration now merge only changed fields into the stored settings row instead of overwriting saved theme or pet preferences with defaults or stale browser values, and newer synced or restored theme rows now apply live without a reload when no local save is pending (#835).
- Restored the saved theme's brand colours and active logo pet in `theme-boot.js` before first paint so the prerendered landing page no longer flashes the default pet before hydration, and clarified `DESIGN.md §7.7` to scope simplified small-size marks to icon files (#800).
- Wheeling to zoom again from an already-zoomed page and resizing the reader within 150ms now keeps the new wheel step instead of reverting to the previously committed zoom, and the desktop E2E specs (`live-collections`, `sync-settings`, `packed-app`) now reuse the shared SQLite busy-timeout helper (#832).
- Accepting a web app update now also releases hanging requests made by the accepting page's own dedicated Web Workers (such as the data-host Worker's SQL files) without touching other tabs' Workers (#875).
- Updates "Read next new" now breaks translation ties by language preference rather than event id; the library digest now honours per-source and per-title language choices before the app setting; changing content or app language now refreshes library digest and Quick Look caches; and the Settings theme row and sidebar label now redraw when the device switches between light and dark mode (#884).
- Invite administration now fails closed on a malformed gateway `disabled-users` KV list instead of overwriting earlier blocks, stores per-user revocations atomically under `disabled-user:<userId>` (read by the gateway alongside the legacy list) so concurrent disable/enable changes cannot lose an entry, and reads owner and Cloudflare settings from `.env.local` in `manage-invites.mjs --hosted` (#856).
- The web gateway now rewrites upstream `405` responses to `502` and the web client serializes and locks its initial `POST` probe so an upstream source cannot downgrade requests to the legacy `GET` query fallback; gateway docs and comments now note the 30-day Durable Object SQLite restore window (#859).
- Public invite link lookups (`/api/auth/invite`, `/api/auth/redeem` and `/accounts/invite`) now enforce bounded per-IP and global rate limits (`429` with `Retry-After`, hashed client keys with no raw IPs stored or logged) (#883).
- single-language sources whose chapter feeds omit a per-chapter language field (such as Asura Scans, ManhwaUS, MangaGoku and ApollComics) now infer their single declared language instead of marking chapters as unknown (`und`), and already-cached `und` chapters from single-language sources list immediately under the source's language and heal in SQLite without guessing for multi-language sources (#912).
- Images from sources that keep them on their own host load faster once the gateway is updated, and failed source requests are logged with their HTTP status.
- with content languages set to All, Start reading, the next chapter, quick look and chapter titles now use the app's language when a chapter has it, then English, instead of whichever language came first (#880).
- the Theme row in Settings now names the color mode on screen when the mode is System (#881).
- unread and offline counts on library cards, Continue and quick look now count a chapter once, whatever languages it comes in, and a chapter read in one language stays read in the others (#857). A chapter with a saved copy also shows when another copy is downloading, paused or failed, and its menu can cancel, resume or retry it (#860).
- the "added to library" message no longer covers the reading button (#840).
- Screen readers now say a title once on its card, instead of again when the cover loads.
- on phones, the search field now takes the full width, with Filters and Save search on a row below it, and the pinned bar no longer lets covers show through (#839).
- A cover that cannot load now shows a lettered card and returns by itself.
- on Discover, tapping "Read ch. 1" on another title, or leaving the page, no longer waits for the title tapped before. Titles whose source has no chapters are asked for again after five minutes, not on every swipe (#869).
- on phones, moving focus to a control near the bottom of the screen now scrolls it clear of the navigation bar.
- a theme picked while the app was still loading is no longer replaced by the old one.
- a mouse-wheel zoom is kept when a page finishes loading or the window resizes.
- zooming while a page was still loading no longer resets when the image arrives.
- Going Back to the library right after opening a title now returns to where you were instead of the top (#770).
- Removing a title no longer warns that its progress and favorite are gone at once: they come back if you undo or add it again before closing or reloading the app (#770).
- install checks, diagnostics and backups now use the app's real version instead of a fixed placeholder.
- The "L-shaped" tap layout can open the reader controls again: its centre was covered by page-turn zones (#774).
- The installed web app (iPhone and iPad Home Screen, Android, desktop) keeps every route in its own window instead of opening browser bars, with its own icons and a status bar colour that follows the theme. An existing Home Screen icon has to be removed and added again (#765).
- the sign-in code buttons no longer stay disabled after a very fast reply, and an opening settings section no longer scrolls under a tap.
- the chapter list no longer jumps down when the chapter language button appears, and a cover opened on a slow device travels all the way from its card instead of starting near the end.
- make line tabs scrollable to prevent mobile overflow across translations, keep the Library toolbar glass layer inside its bounds under Reduce Transparency, clamp long Discover and title-page headings, fall back gracefully when a source lacks a Trending section, balance reader top bar padding with safe areas, and fix German/French copy and the onboarding swipe note.
- Raise recipe chapter/page item caps (`2,000` chapters, `1,000` pages, `100,000` selector nodes, `4 MiB` response body) so long single-page HTML series (such as ManhwaUS's `secret-class`) load cleanly, stop data-size/runtime limit errors from permanently disabling a recipe provider, raise recipe default RPM/worker pool limits, and floor MangaDex `browseTrending` timestamps to UTC midnight with 500-chapter feed pages.
- Exclude network wait time from the recipe engine's 1,500 ms synchronous CPU budget so gateway and mobile requests are bounded by `request.timeoutMs` instead of aborting on slow networks, and ship the 5 official recipe family public keys in the built-in trust root so installing Asura Scans alongside MangaGoku/Remanga succeeds as verified without a false key-substitution error.
- Persist web schema repair flushes and reconcile pre-upgrade snapshots written by older tabs during fallback merge.
- route MangaDex covers and reader pages through the gateway, keep loaded titles and queued covers across rate limits, replace loud transient errors with exact-geometry placeholders and a calm inline note, and align client pacing with short gateway burst holding.

### Added

- pnpm catalog:setup-keys creates the catalogue signing keys and the protected publishing environments in one step.
- pnpm recipe:test runs a source recipe end to end and can record and replay its responses.
- a daily check for recipe repositories opens an issue when a source stops working and closes it when the source works again (#808).
- groundwork for the provider store: a signed source catalogue format that the app verifies before trusting.
- groundwork for the provider store: the sync server can store the signed source catalogue and hand it to signed-in accounts, with a script to publish it.
- The first time a reading mode is opened, the reader briefly shows what each part of the page does when tapped. The first tap already works and hides it, and reader settings can show it again (#774).
- Each title can have its own chapter language: a chip on the title page names the language and its chapter count, and opens a picker (a bottom sheet on phones) with the saved languages, the ones the source can load and All languages. The list, the unread count, Continue, the reader's next chapter and update checks follow the choice, which is saved with the library and included in backups and sync. A chapter that exists in several languages can also be opened in another one from its menu.
- Discover and Search keep their last results on this device: a reload shows them at once and refreshes behind them, and they stay for up to 24 hours when a source rate-limits or is down. They are capped in number and size, left out of backups and sync, and forgotten when the account session changes or storage is cleared. The gateway likewise answers with its last metadata copy (up to 24 hours old) when a source refuses or fails (#766).
- Installed recipe providers now check for signed updates on /extensions, show an update badge and summary card, and support one-tap updates (with explicit review when domains, permissions, flags, or trust state change).

## [0.2.1] - 2026-12-20

### Fixed

- existing web OPFS and IndexedDB snapshots now run bundled migrations when first opened and when reloaded from another tab, fixing the v0.2.0 reader error `table chapter_pages has no column named image_referer`; the additive upgrade preserves local rows, an idempotent repair also recovers a migration ledger that recorded 0019 without the matching column, and concurrent upgraded tabs normalize their merge base so settings/provider rows are not dropped after a compare-and-swap conflict

### Added

- web gateway official-family policy (G1a) — signed policy entries and host allowlist for Manhwaus, Asura Scans, ApollComics, and MangaGoku, policy-derived origin Referer and per-provider User-Agent on outbound requests, wildcard-tail resource path templates, and 3-minute W6 metadata cache covering JSON and HTML browse/search/detail/chapters responses

## [0.2.0] - 2026-12-20

### Added

- providers can opt in to sending their site's Referer for cover images too (recipe root imageReferer: origin) - covers for hotlink-protected sources like MangaBox sites now load in the library instead of failing with 403
- providers can declare that their page images need the site's own Referer header (recipe option imageReferer: origin) - hotlink-protected image CDNs like MangaBox sites now load in the reader and downloads instead of failing with 403
- providers can now be added from a link - static registry pages open a review screen (domains, permissions, languages, publisher fingerprint) in the web app, and desktop deep links land on the same review; the link fingerprint pins the publisher key at install and a changed key is refused; community recipes now run on web over direct GET requests only, never through the gateway
- web nightly channel: the `web-nightly` job in `.github/workflows/nightly.yml` deploys `main` HEAD to the separate Vercel project `mangaverse-web-nightly` (`https://mangaverse-web-nightly.vercel.app`) on the existing 04:17 UTC schedule or a manual `force` dispatch, using the pinned prebuilt Vercel CLI flow with a scoped `VERCEL_TOKEN`, green-CI gating and post-deploy probes; the nightly Vercel project (Production env values set) and GitHub variables are configured, the scoped `VERCEL_TOKEN` secret and first workflow runs remain owner-gated (see `docs/vercel-deploy.md`)
- explicit production web release workflow `.github/workflows/web-release.yml`: release tags (`v*`, excluding `v*-nightly.*`) and manual `workflow_dispatch` promotion of a verified `main` commit deploy `mangaverse-web` through the same prebuilt Vercel flow, with ancestry and green-CI verification; `scripts/probe-vercel-web.sh` shares the post-deploy probe between both channels
- gateway multi-origin CORS allowlist: `GATEWAY_ORIGIN` accepts a comma-separated list of exact http(s) origins, echoes only allowlisted request origins and fails closed on invalid entries; the Worker is deployed with both `https://mangaverse-web.vercel.app` and `https://mangaverse-web-nightly.vercel.app`
- Discover rails on touch and desktop: horizontal snap rails replace clamped two-row grids, near-end prefetch loads the next provider page with four skeleton placeholders, failures keep loaded titles with Retry, and one-result sections render a single normal row with no phantom empty rows
- MangaDex language and webtoon discovery: the Spanish selection covers Peninsular and Latin American Spanish, selected-language titles/descriptions are preferred, curated Spanish webtoon rails (`spanish-webtoons`, `spanish-webtoons-new`) require `es`, and desktop search/detail adds the `hasAvailableChapters` filter
- onboarding completion syncs per account: a signed-in account's completion is a shareable `onboardingCompleted` field in its own `app_settings` record (`onboarding:<accountId>`), new tabs/browsers wait briefly for the sync pull and skip onboarding, guest completion transfers on first sign-in, account switches stay isolated, and offline failures fall back locally
- content-blocker notice: a cosmetic bait/neutral-control probe detects selective hiding without network requests or CSP risk and shows a localized, accessible, dismissible notice explaining MangaVerse has no ads and how to disable/allowlist the blocker for the site; it stays out of landing, onboarding, reader and Electron

### Changed

- provider policy update (owner decision, 2026-12-20): anti-bot workarounds are allowed for personal use — browser-like request headers and a solve-once clearance step per declared domain on desktop, with failed clearance still surfacing as provider unavailable; recipe providers are now user-installable on web as GET-only direct fetches (never through the gateway), and distribution moves to public family recipe repos with static registry pages and one-click `mangaverse://install-extension` links carrying a publisher-key fingerprint
- production web no longer auto-deploys from `main`: `vercel.json` sets `git.deploymentEnabled.main = false` (pull-request and branch previews still deploy), so production deploys only through `web-release.yml`; `scripts/check-vercel-config.mjs` and its tests guard the setting, the pinned prebuilt deploy steps, read-only permissions and the shared probe coverage
- scroll-edge cast shadows are 24px on every viewport with a 4-stop eased falloff and 20% light / 40% dark neutral black tokens; the duplicate phone `--bar` reservation and media query are removed (the nav padding already clears the bar), so the phone bottom fade is 24px instead of 96px/130px with a safe-area inset, while `scroll-fade-y` list masks and onboarding `data-no-bottom-fade` stay unchanged
- entry performance: shell barrel imports and lazy providers split out ~33% of the entry bundle (3.65 MB to 2.44 MB decoded), the 151 KB full display-font CSS chunk is no longer loaded, the sign-in skeleton matches the real gate metrics, and gateway auth cache misses collapse into one session verification per session
- reader chrome: Split Plates' top row has 6px padding inside the top plate, pending and hidden-chrome round exits share the same 18px anchor, the custom background swatch previews the saved/selected color with the translated hint in the sheet, and Spanish reading-mode labels wrap instead of truncating
- provider and settings localization: Discover section titles resolve by stable id, provider install previews localize capability/permission/limitation labels, `/advanced` index and owner Invites copy, theme preset names/descriptions and `(copia)` duplicate names, and the skip-to-content link are translated across all 11 catalogs

### Fixed

- MangaDex rate limiting — smooth gateway quotas with metadata cache and 429 attribution, gateway-first web API calls with classified retry horizons, viewport-gated paced cover/page fetches, and reader prefetch/download backoff
- clicking reading-mode controls in the reader settings sheet no longer turns the page underneath; the single-page pairing regression test now waits for the settled layout instead of a transient frame
- a provider install that hit a storage error right after writing the source no longer reports failure for an installed source, and retrying completes the publisher pin; the community-recipe policy message now reads desktop-or-web with GET-only on web in all languages
- mobile shell overflow: phone pages never leak scrolling to the window or show blank page area under the bottom nav (document height equals the viewport and `window.scrollY` stays 0 on settings, advanced, extensions and backup routes); tablet landscape rail nav scrolls internally with bottom utilities reachable; the command palette fits landscape phones with an internal 44px-row scroller; onboarding steps stay contained
- mobile content overflow: manga chapter list, detail and Quick Look geometry stay within the 393px viewport, and Spanish diagnostics filter tabs sit in a horizontal scroll strip instead of overflowing the page
- reader background color: the Custom swatch visibly reflects the chosen color, the reader sheet explains what Background color changes, and draft/commit/persist behavior is covered on desktop and phone
- Settings → Sync signed-in layout: spacing between the status actions and the `Signed-in devices` heading is restored

## [0.1.0] - 2026-12-19

### Changed

- redesign-options-2 owner choices: onboarding uses the Step-local masthead (no sticky header bar, texture band or duplicate step text; in-flow wordmark masthead, one body step label, required setup with no Skip action, sticky footer with a six-segment progress rule on its top edge and Back / Continue); Appearance is one panel of Light / Dark / System radio rows with live theme swatches, explanations and radio seals in onboarding and Settings → Theme Color mode; selected theme tiles use the Inner Seal (8% primary tint, inset 1.5px primary hairline, 22px check seal inside the preview) with zero box growth; and every app scroll-edge fade is a neutral black cast shadow in light and dark (40px, 34% light / 62% dark, reserving the phone bottom bar; onboarding keeps its no-bottom-fade sticky footer), while the app navigation surface stays as shipped
- design QA follow-up pass on the reader and app surfaces: stage-neutral chapter error alert, torn-panel/halftone page failure with "Page N didn't load" and a reason, shared halftone placeholder art and consistent two-line series-over-chapter back pill, phone bottom-sheet / md+ 380px anchored chapter actions with tiles at every width and collapsible Diagnostics, and an end-of-chapter card with eyebrow, next-chapter title, 48×68 cover, page count, white "Read Ch. N" primary, outlined actions and caught-up seal; chrome divider, top plate inset/padding and 15px title per the book; library empty-state actions (Go to Discover with compass + Restore a backup) and 280/340/380 art, soft count/Offline badges and a 6px chip gap, divided phone More rows with a single-line theme value, default Pon pet on a startup root crash, inline settings switches with flat content-language choices, single 44px labelled Color mode control without a duplicate Dark mode switch, and shared 2:3 covers/placeholders/skeletons
- design QA pass on the app shell and pages: the sidebar and tablet rail wear the theme edge and the tablet rail keeps expand and commands at the bottom; Settings shows the theme's display name and the Extensions provider row lays badges inline with the switch at the end; the offline chip and sidebar footer no longer duplicate each other; empty library reads "Your shelf is empty" with Go to Discover first; the 500/crash page offers Copy error details with a short ID, a chevron on Technical details, the seal wordmark and no sign-in bypass on hosted builds; the manga detail page loses the gap above the synopsis, shows chapter and source counts and uses a 2:3 cover; soft badges replace heavy bordered ones in the touched surfaces
- design QA pass on the reader stage and shared controls — the quick settings sheet now uses separate stage tiles for scope, reading mode (18px icons) and layout, fixed 20/22/24px stage radii, a near-solid `rgb(16 16 18 / .94)` no-sheen fill, one 20px header/body/footer inset with a 44px close in the title row, reserved two-line scope help that never jumps, 14px section rhythm, 68px Fit tiles, 34px swatches with the custom colour inside the radio group, configured key-hint rows with 24px keycaps, and a full-width outlined More settings row; selected controls and swatches keep visible dark-offset focus rings and keyboard focus scrolls swatches into view; disabled Layout dims as one group and Strip gap is no longer labelled twice; reader sheets and chrome fade opacity only, reader tooltips and dialogs use a 1px white/10 hairline and fixed shadow, and plates keep a fixed 24px radius in every theme
- `RadioCard` drops the floating radio circle for a selected tint/ring with a corner check badge (and stacks a horizontal icon+text child below 240px card width); `SegmentedControl` gains the stage tile tone without a trough or moving indicator; `NavRow` text starts left inside button rows
- served web app is live on Vercel at https://mangaverse-web.vercel.app — dependency-complete Cloudflare-free output, sign-in broker and not-found Node functions, security headers/SPA rewrites, preview-only Vercel Authentication, and automatic Production deploys from `main`; root `"type": "module"` keeps the transpiled API functions runnable (guarded by `check-vercel-config`); the Cloudflare gateway Worker is deployed and `GATEWAY_URL` is set (signed-in MangaDex fetch verified); Cloudflare Pages remains documented as an alternative; custom domain and Resend sender remain later owner-gated steps
- sources installed before signature checking existed start paused with clear Keep or reinstall choices, and revoked sources stop immediately while your downloaded chapters stay readable
- chapter pages whose download links expire while reading now quietly get fresh links once, instead of failing to load
- sync now matches reading progress by the chapter's stable release identity even when a source's raw chapter ID changes, carries provider language selections on the first upload, propagates deleted settings and uninstalled-source selections as ordered tombstones, and keeps each account's sync bookkeeping isolated on a shared device
- on desktop, sources can now make the signed-in requests their pages actually need, with each source's cookies kept in its own sealed compartment; redirect chains carry each hop's cookies only to matching hosts and paths, refused POST redirects store nothing, and runaway chains fail with a typed cookie limit; the web version stays read-only by design
- provider recipes and gateway source plans are now verified against publisher signatures before use, with key rotation, revocation and downgrade protection built in
- backups now record each chapter's stable release and language plus your content-language choices, older backups still restore safely, and newer backups are refused cleanly by older versions instead of losing data
- chapter lists and provider searches now honor your content-language choice everywhere, with a clear message when a source has none of your languages, and continuing a series stays in the same language
- the gateway now enforces your reviewed source plans itself with shared per-account limits that hold across all servers, and turning a source off stops it everywhere immediately
- chapters are now tracked by their stable release identity instead of chapter numbers, so reordering, retitling or a source renumbering no longer mixes up reading progress, and chapter languages are finally recorded and filterable
- content languages are one choice — every language, or an ordered list — that each source can inherit or override, with a chapter list that filters by the language you actually chose; lists saved before this change keep their meaning
- provider recipes now run in a background worker behind a strict checked interface, so a misbehaving source page load can no longer freeze or crash reading, and installed recipes are verified by the same fingerprint at install and at run time
- when a sign-in expires mid-chapter you return to the same page after signing back in, a network hiccup no longer looks like being signed out, and signing out on one tab closes the reader on the others
- backups preview in a fact list with a docked restore bar and inline retry on failure, onboarding shows step progress, and the sign-in page gets a single card with clearer field errors
- on phones the reader controls sit in two rows at the thumb, quick settings and help use the dark reading surface in every theme, and pressing ? lists all keyboard shortcuts
- search gets a sticky pill bar, filters in a phone sheet or wide-screen column, a proper language picker, removable summary chips for active filters, and one-stop keyboard navigation through results
- the library leads with an Up next rail and an updates digest, category and status filters become chips, selecting titles summons a floating action bar, and the whole grid is one keyboard stop
- extensions get a two-pane layout on wide screens, one Add source menu, and fuller install previews showing permissions, languages and checksums
- settings get a two-pane layout on wide screens with live summaries, clearer rows, and retry buttons when something fails to load
- Discover leads with a featured pick and horizontally scrolling shelves per provider, with one clear retry when everything fails to load
- manga pages lead with the cover and a clear Continue button that stays within thumb reach, with chapters, about, sources and related in tabs
- manga covers sit in themed frames with source, status and progress inside the card; long-press and hover menus give quick actions everywhere
- page changes, navigation pills and loading placeholders now move with subtle, weighty motion that respects reduced-motion settings
- page padding follows phone/tablet/desktop sizes consistently, and cover grids (with their loading placeholders) line up at every width
- tablets get a compact icon rail instead of a squeezed sidebar, phones keep the bottom bar, and cover grids fit three across sooner
- dialogs are consistently sized, phones get bottom-drawer dialogs, destructive confirmations can't be dismissed by tapping outside, and the bottom bar no longer covers dialogs
- switches, radio cards, alerts and progress bars use the theme's borders and a contrast-safe fill; content-rating badges get their own caution colour; touch inputs are full 44px targets
- sign-in credentials are stored sealed on desktop and behind a secure cookie on web instead of in the local database; library data and sync behavior unchanged
- animations now share one timing scale with proper reduced-motion support in the app setting; grid reveals are quicker and capped
- settings pages are about a tenth shorter, theme choices sit two abreast on phones with a clear current-theme label, and switch rows toggle from their label text
- library list and compact rows no longer hide titles under their badges, long titles stay inside the row, and grid badges no longer overlap on phones; manga details show provider names and labelled source IDs instead of raw IDs
- search results start higher on phones, fewer squeezed rows, and long queries no longer run off the edge; Discover sections use tighter spacing
- sign-in fits the screen on phones (long addresses no longer overflow the dialog), and onboarding theme choices are two abreast
- phone tab bar, More sheet and command palette surfaces now use the glass theme treatment with a clearer active tab
- bulk selection checkbox now shows a partial-selection state, and library/migration checkboxes use the shared design-system control
- the website now starts with sign-in; create an account invite to use the app on the web. Desktop is unchanged.
- settings pages are tighter and cleaner, with simpler divided lists instead of stacked boxes.
- first-load is dramatically faster on phones (under a second to the welcome screen) and page layout no longer shifts while loading.
- mobile notices are now compact full-width banners with plain language and an Add to Home Screen button.
- signing in to sync now uses a one-time code emailed to you instead of an invite-code password. Accounts remain invite-only.
- a provider that cannot be reached is marked Unreachable until it answers again, and background failures toast once per provider with a Details view.
- a provider that cannot be reached now explains why in plain words, with Retry and Copy details.
- the settings, theme, migration, backup, storage, diagnostics, extensions and search surfaces now share the shipped liquid-glass tokens at 1440 and 390 in both themes: sheets dock flush with 24px glass corners, the search field is the approved pill, and skeleton, select and switch motion resolves to its end state under reduced motion.
- the reader chrome now floats on inset rounded glass plates with neutral control hovers; the reading stage and gestures are unchanged.
- the manga detail now glows with a blurred enlargement of its cover, lifts the cover on the liquid glass elevation, and uses a coral play action.
- the library now floats its search and filters on a glass toolbar, uses pill search and layout controls, and shows coral reading progress and unread badges.
- the app now uses the playful liquid glass foundation - coral primary actions, larger corners, pill buttons and a soft colour wash behind the shell.
- Reader settings now show global, title and effective values, with a scoped quick panel,
  compact mobile chrome and host-owned writes.
- glass surfaces now have richer depth and edge light, especially the bottom bar and sheets.
- Discover and Search are cleaner and faster to scan, with a simple sign-in prompt when you are signed out.
- buttons and form fields use each theme's border, shadow and press feel; field borders now meet contrast guidance in every theme
- cards and settings sections are tighter (16px instead of 24px) and carry each theme's border and shadow; badges read as stamps
- dialogs, sheets, menus and toasts use each theme's border, shadow and texture; empty and error states gain screentone texture

### Added

- the reader chrome and settings sheet follow the Split Plates design — a top plate and a separate bottom plate with flat controls, a plain series/chapter title with metadata, a borderless Single/Double/Strip view toggle, no gradient, symmetric phone bars, and a rebuilt stage-toned settings sheet with scope first, Fit tiles, conditional Strip gap, Background swatches, sticky header/footer and a phone bottom sheet
- the web landing and sign-in are rebuilt as Hero + Action Card — a top-aligned themed hero beside one action card, five illustrated covers in the hero, a focused invite-only email-code gate ("Email me a code" stays full-colour, a 44px email field with a mail icon, paste/Enter submit, invalid OTP and server error alerts, container-query OTP and recovery row), a cleaner upload preview with wrapping long-address copy, and container-based entry actions
- Settings → Theme → Status pages: choose how error pages (404, 500, crash recovery, expired invite) are drawn — Sumi & the Theme Pets (default), the new Broken Koma manga-page art or the new Hanko-kun Seal — and how they move (Peek & Blink by default, Panel Slide or Stamp Impact), with a live preview; empty states and setup keep your theme pet, motion stays still with reduced motion, and both choices persist, back up and sync
- Settings → Theme now has a Light / Dark / System color mode and a theme pet picker (Follow theme, or pin Pon, Sumi, Kiri, Onimaru, Momo, Kon or Kiko) with live previews; both persist across reloads and are included in backups and sync, and Settings → App content languages use the same All / Only language picker as setup
- status and empty pages now use full theme-pet illustrations with gentle Peek & Blink motion; offline is a quiet indicator with in-context messages instead of a blocking page; Discover loading skeletons follow the real responsive grid (2/3/6 columns) with no layout jump
- the manga detail page now follows the Canvas Hero + Sticky Cover design — hero on the canvas with page-level Back, a theme-edged cover (placeholder when missing) and frosted-only halo, actions beside the title on tablet and under the cover in a sticky desktop column, line section tabs whose glass surface appears only while stuck, a one-row chapter toolbar without the duplicate heading, and a matching loading skeleton
- the first-run setup is rebuilt as the Focused Flow wizard — chromeless layout with a floating action bar, the seven real themed appearance tiles with Light/Dark/System, reading defaults, a real multi-select content-language picker, inline desktop source setup, theme pets on Welcome and Ready, and no onboarding replay (finished setups go straight to the library)
- the app navigation now follows the theme-driven Ink Spine design — textured theme rails, a raised active tab with the theme edge, primary seal and 5px spine, a Jump to… command field, a 7-theme menu with appearance control, Ctrl/⌘\ collapse, and a restyled phone bar and More sheet with overflow-safe theme labels
- each of the seven themes now brings its own self-hosted display typeface and its own pet mascot (Pon, Sumi, Kiri, Onimaru, Momo, Kon, Kiko), with shared redesign primitives and smoother popups; the theme model supports following the system appearance and choosing a pet (controls arrive with the redesigned screens)
- migration continuity wizard: choose source and target, select titles, review a preflight (offline downloads stay on the old source, last-read comparison where a target chapter exists, and what will change), then verify the local library after applying and undo from the result or history; the bulk Migrate… entry and Choose another source hand-off keep working and progress is reflected in the URL
- smart shelves: save a Library filter as a live rule-based shelf (title text, categories, status, favorites, providers, unread chapters and reading progress; all/any rules and exclusions), apply it from Library chips over the whole live library with URL state and Clear shelf, edit rules from Settings → Smart shelves with a live match preview, and round-trip versioned predicates in v5 backups while staying local-only
- a failing source now lists the library titles it affects, with a Choose another source action from the source detail, update digest and Updates inbox
- Library → Updates: a durable local release inbox that groups new chapters found by user-triggered update checks by day, with Read next new, Mark all read, per-row Dismiss, per-provider failures with Retry, and an unseen-count badge on the Library nav item; release events stay on this device, are included in backups, and never sync or check in the background
- right-click or Shift+F10 on a chapter row opens its action menu, and Settings now shows your storage size and offline titles
- an opt-in Library Activity recap with this week's or this month's chapters read, series and new titles — local only, with no time tracking
- offline badges on title cards, up next and detail, and a Storage summary showing how many titles are ready offline with a Retry missing pages action
- Quick actions on every manga card overflow menu (Library, Search and Discover): Open title, Quick look, Favorite, Reading status choices, Categories, Download next unread, Open source, Add to library and Remove from library (confirmed); provider-only Search and Discover results now save their manga snapshot when added from the card menu
- Quick Look preview: press Space on a focused Library, Search or Discover-expanded card to preview the title in a docked 360px pane from 1280px (or a right sheet below) with cover, facts, reading status, progress, offline state, Continue, Add to library and the three latest chapters, without leaving the grid; arrows move the preview, Escape closes, and Enter or click still opens details
- Accessibility setting to suspend single-key keyboard shortcuts (such as /, ?, G then L and reader letter keys) while keeping Ctrl/Command shortcuts working
- the command palette can resume recent titles, open a title from your library, check for updates and show keyboard shortcuts; new shell shortcuts (/, G then L/D/S, ?) with a shortcuts help dialog
- save the current Library filters as a named view chip; views stay on this device and are included in backup files
- Indonesian, Japanese, Simplified Chinese and Korean interface languages, completing the ten-locale catalog roster with lazy-loaded catalogs, zh-Hans/zh-CN/zh-SG resolution and localized picker labels
- Portuguese (Brazil), French, German and Italian interface languages, with lazy-loaded catalogs and a language picker that follows your choice
- localized core-produced extension and failure copy at the web boundary: capability and permission labels, health-check labels and reasons, activity log messages, install/registry warnings, the core AppError catalog (including the provider rate-limit save error and manual publisher-key errors), redacted failure summaries and cover image-format messages, keyed by stable codes/enums with English fallbacks preserved in the packages
- localized the provider settings validation errors and the package design-system dialog, error and empty-state chrome, with Spanish provider capability counts agreeing in the singular and the Suggestive rating named consistently
- complete Spanish translations for the extensions package's providers page, provider detail and operations sections, settings form, install preview, recipe and registry dialogs, publisher key trust prompt and manual key entry, with the web wrappers providing catalog labels and the package keeping its English defaults
- complete Spanish translations for the reader package's chrome, progress rail, back pill, quick settings sheet, chapter actions and transition, diagnostics panel, shortcuts help, loading/error/offline/empty gates and page-image failure states, with the web wrapper providing catalog labels and the package keeping its English defaults
- complete Spanish translations for Search's filters, sort, tags, saved searches and provider notices, the shell navigation and command palette, Updates, Invites, the web loading, error and not-found pages, the theme gallery, and the design system page, with language names, command sections and failed-nav toasts resolved from stable codes or locale-aware formatters instead of English text
- complete Spanish translations for the theme editor (guided and advanced panels, contrast checks, JSON diagnostics and hints, export, delete confirmation) and the shared dialog, sheet, combobox, rail, show-more, file picker, tag field and tab-overflow controls, with theme validation hints chosen by stable issue codes instead of the validator's English text
- complete Spanish translations for Backup & Restore, Migration, Diagnostics, the event log, the app notices (local save and database banners, update, install and data-import prompts), toasts and the shared error and empty states, with failure copy, network-cause phrases and restore/migration preview issues chosen by their stable codes instead of the English text
- complete Spanish translations for the reader settings page, reader route and Storage downloads surface, with reader vocabulary (setting labels and descriptions, reading modes, layouts, fit names and shortcut actions) resolved through catalog descriptors keyed by stored values
- complete Spanish translations for the library and manga detail surfaces (list, shelves, updates digest, bulk edit, categories, chapter rows, merge/split dialogs, cards and error fallbacks), with content-rating glyphs, related-title copy and paused-download icons keyed by stable values instead of English labels
- complete Spanish translations for Discover and the Extensions web routes (feed states, connection check, provider session prompt, install/import/key/error fallbacks), with Spotlight matched by its stable section id instead of an English title
- complete Spanish translations for sign-in, onboarding and every settings screen, with an automated check that all languages stay in sync
- users can manually enter a custom publisher's public key (publisher ID, key ID, base64url 32-byte Ed25519 public key), preview its grouped fingerprint computed by the same core derivation before anything is recorded, and explicitly trust it out of band; the dialog refuses private key material, unknown fields, substitutions with both fingerprints shown, and revoked keys, treats official-root keys as a no-op, and keeps trust device-only
- custom signed registries now record a first-import publisher key fingerprint on this device and keep it pinned for continuity, show a grouped fingerprint for explicit out-of-band verification kept separate from import/install confirmation, refuse key substitution and revoked keys (including revoked rotation-chain keys), and follow signed key rotations without a second prompt; official root keys stay pre-trusted and unsigned manual recipes stay unverified without recording trust
- content language selection now previews a typed no-match with the source's available languages before provider settings save, provider install and onboarding continue; Search shows the same typed state for a saved selection or temporary language filter without writing preferences, provider query caches are scoped by effective selection and approval revision, pending library update checks re-resolve selection at run time, and downloads outside the selection stay available with their count shown in Storage
- recipes can now chain up to three ordered requests in one operation: later requests can use typed fields from earlier responses, every step is grant-checked before fetch, all steps share the same request/byte/time budget, and paged chapter continuations bind the step and prior outputs (single-step recipes are unchanged)
- recipes can now declare their own Latest and Popular sections, which appear on Discover only when the source actually provides them
- v2 recipe mappings can now perform a bounded literal text replacement, swapping every non-overlapping occurrence in one pass without regular expressions or `$` expansion; older recipes and their results are unchanged
- recipes can now pick the first matching entry, sort results, take pieces of paths and text, and target page elements with richer selectors — all with strict size limits, and older recipes are unchanged
- page and cover images are now checked by their actual bytes against the browser or desktop build's measured decode support: AVIF and the standard formats render, JPEG XL is refused with a clear typed message instead of a broken image, mislabeled or unsupported bytes are never stored or downloaded, and pre-existing stored pages with lying or unsupported metadata are excluded from cached/download completion and refused typed at resolution without issuing a URL
- recipe v2: a discriminated document format with per-operation GET request grants, declared one/repeated/full-feed language modes, paged chapter feeds with validated continuations and release dedupe, and bounded per-job and rolling provider request/byte budgets, while v1 recipes keep their exact results and digests
- MangaDex's code provider now sends its reviewed operation key through the platform transport so the web gateway selects the matching plan directly; untyped legacy callers keep deterministic inference and a typed mismatch is refused instead of widened, and an invalid operation key on the provider fetch seam fails closed before any request
- the MangaDex recipe example is migrated to v2 with per-operation language modes (repeated search filter, full-feed chapter filter) and the reviewed gateway policy entry follows its manifest version and recomputed digest; the frozen v1 recipe stays pinned for parity
- a devices list in sync settings where each sign-in can be revoked individually, taking effect everywhere that session is used
- themed combobox with typeahead and removable chips, glass popovers, and arrow-key navigation for large cover grids
- floating action bars for selections and sticky actions, sized dialogs with sticky footers, safer destructive confirmations, and bottom-drawer dialogs on phones
- horizontal cover rails with paging controls, overflowing tab strips for many providers, and filter chip groups with single or multiple selection
- themed form-field kit with error wiring, settings rows, save-status announcements, navigation lists and fact lists for settings and detail screens
- themed dropdown and context menus with keyboard support, a phone action sheet variant, and keyboard-shortcut key hints
- app language following your system or a chosen language (English and Spanish in this release), with dates, numbers and lists formatted for your locale
- Storybook stories for the remaining design-system components (layout, state, feedback and theme components)
- file picker/dropzone, progress bar and meter design-system components (Storybook stories included)
- checkbox (with indeterminate state), radio group and textarea design-system components, plus an Input story in Storybook
- segmented one-time-code input and chip token input design-system components (Storybook stories included)
- seven manga themes, each with light and dark: Hanko Pop (the new default), Sumi & Tone, Sumi Glass, Gekiga, Shōjo Bloom, Neon Yatai and Mecha Draft. Each theme sets its own corner radius, edge width, shadows, glass and texture, and passes WCAG AA contrast in both modes. Existing themes and custom themes keep their look; the reader stage is unchanged.
- a welcoming start page for new web visitors, with a clear path to start reading or sign in.
- sync now also runs periodically and when you return to the app, from one scheduler per device. Fixed: edits from a device with a wrong clock no longer lose to earlier edits from other devices.
- sync sign-in and syncing now work on desktop as well as web.
- the web app now works fully offline with an installable shell, keeps its library in a worker-backed local database shared safely across tabs, and stores downloaded pages on this device to resume.
- web requests can route through an invite-only Cloudflare gateway that only fetches owner-approved recipe hosts, with rate limits and a daily budget stop.
- opt-in invite-only sync sign-in with an upload preview, per-account sync status, sign-out, and delete-my-sync-data.
- install a provider recipe from pasted JSON, a file or a URL after reviewing its domains and version, update it with a change review, and disable it without affecting other providers.
- Check connection on a provider failure, which tests the network and the source and suggests what to try (DNS, VPN, or the site in a browser).
- a desktop DNS resolver setting (system, Cloudflare, Google, Quad9 or custom DoH) with an automatic fallback to system DNS, and a Try Cloudflare DNS suggestion when a provider cannot be reached.
- A nightly release channel (`nightly.yml`) with unique pre-release tags, installers, checksums
  and attestations. Stable remains a manual `vX.Y.Z` release.
- Cross-platform install/update/uninstall scripts with one command contract: `install.sh` for
  macOS/Linux and `install.ps1` for Windows. They verify `SHA256SUMS`, install per-user without
  admin, write a receipt, preserve library data on uninstall and support `--purge-data`.
- A portable Windows x64 ZIP target for the script installer.
- In-app nightly updates without a signing account: a script-installed nightly checks GitHub
  Releases and hands the update to a staged copy of the bundled installer after the app quits.
- invite sign-in management for the owner (list, invite, resend, disable, remove).

### Fixed

- the web shell opts out of browser auto-translation (`notranslate`) so Google Translate DOM rewrites can no longer crash a React update with `NotFoundError` (`removeChild`) during sign-in
- requesting another sign-in code inside Supabase's 60-second per-address cooldown now says to wait a moment instead of claiming the hourly email limit; the hourly project limit stays separate
- Setup now shows compact theme previews, illustrated reading choices including Auto, a keep-screen-awake switch, native and localized language names with a match-count header and a tap-zone guide. Sign-in offers a retry when the service fails and marks rejected codes clearly. Landing and Discover reserve space while fonts and previews load, and the first frame applies the saved theme's display face and edge width so nothing shifts through hydration.
- display-font swaps, the manga detail's late source line and its cover morph no longer move the page: the saved theme's display face now starts loading when the app boots and is preloaded from the head (local files only, also in the desktop app), the source line keeps its height until its name arrives, and the cover morph stays in flow, so slow devices see no layout shift
- on a phone the manga detail heading now comes first in reading order, ahead of the cover and actions, with the same visual layout
- the reader's transient status message now clears itself after a few seconds and on chapter change, staying above the phone chrome instead of covering the page forever
- clicking the current page in the navigation (for example Discover again) no longer crashes to the error page on the static served-web or desktop build; root recovery pages reload cleanly and stale root routing hints fall back to first-visit defaults
- Discover loading rows show as many placeholder cards as the loaded preview and expanded page will hold (6 per section rail, 24 per full grid), avoiding a layout jump when titles appear
- the reader ignores keys while composing text, Cmd/Ctrl+B no longer fires in text fields or open dialogs, and the shortcut recorder ignores bare modifier presses and lets Tab move focus
- screen readers now announce search results, list updates, save status and loading states in your chosen language
- uninstalling the built-in source now sticks — restarting the app no longer brings it back
- the background provider-unreachable toast and its Details sheet are fully translated instead of mixing an English prefix and Details button with translated cause text
- a failed Migration target search no longer shows the provider's raw error text; the row shows the classified failure copy, keeping app-written reasons such as a missing or search-less provider
- settings section headings are now valid, screen-reader-friendly markup with identical appearance
- the current theme tile shows a proper Current badge, and theme previews no longer place block elements inside buttons
- keyboard focus rings no longer paint a white halo on dark themes, switches are full-size touch targets, and two unused styles were removed
- reader controls show a clear white focus ring on the dark reader bar (the page-layout buttons had only the browser's faint default), the page-layout labels are larger, and the phone page slider no longer runs into the bar's rounded end
- language-token fields and sign-in code boxes now use the same theme border as other inputs, so search filters and code entry match the rest of the app
- theme borders in six light/dark modes now meet contrast guidance on every surface, and checkboxes are rounded squares instead of circles in Hanko Pop
- sign-in code entry is now six digits that must be complete before verifying, and search tags and preferred-language fields are chip inputs that save on blur or Enter
- desktop release builds now ship with account sign-in configured instead of silently compiling it out, and served web builds fail loudly on missing configuration instead of silently disabling the account gate
- community extensions can no longer enable web access from a settings toggle — the sign-in gateway now serves only bundled MangaDex on web, and extension installs are checked against their reviewed manifest before anything runs
- provider tabs no longer flash before the sign-in prompt on Discover and Search.
- signing in on several devices or tabs no longer breaks provider loading on the others.
- the quick search palette no longer reappears after the window changes size.
- a theme change made while the app is still loading now saves reliably instead of being forgotten when loading finishes.
- closing the mobile More menu no longer flashes back open for a moment.
- finishing setup on Safari no longer bounces you back to the welcome screen.
- a device could no longer resurrect data deleted from another device by sending an in-flight sync.
- signed-in web users on modern browsers now reach providers through the gateway (token seeding worked only on the fallback path), and sign-in rate-limit guidance now says up to an hour.
- tapping an item in the mobile More menu no longer flashes the next page underneath the closing menu.
- Discover no longer reload-loops when a provider refuses requests; failed sections now settle on one error with Retry.
- on the website, provider requests refused by MangaDex are now retried through the gateway automatically when signed in.
- pages or covers fetched on desktop could occasionally be reclaimed before being recorded, showing as missing images.
- a spurious 'No handler registered' error when opening the reader in builds without an update feed.
- secondary text in the Cyberpunk and Warm Paper themes now meets WCAG AA contrast.
- a nested Select in the command palette closes on the first Escape without closing the palette.
- Title settings can be reset from the quick panel again, and the phone back pill leads with the
  chapter number on narrow screens.
- The reader now shows a not-found state for a chapter that is not on this device, runs the
  settings sheet's exit transition, exposes the mode switch's pressed state to assistive tech,
  and keeps the mobile chrome compact instead of three rows.
- mobile Safari first-load flicker, floating bottom bar, and unreadable notices — bottom bar now sits flush and notices are readable.
- when this device is out of storage, saving now says so clearly and offers Manage storage instead of a generic save error.
- signed-in web browsing now loads through the gateway when a provider blocks direct requests.
- navigating on phones no longer flashes a blank page.
- the app no longer paints the wrong theme colors on the first frame.
- browsing on phones no longer flashes empty cards or pulsing covers.
- signed-in browsing on phones keeps working after other tabs change your library.
- replaying setup no longer sends you back into setup, and the languages field keeps what you type.
- signed-in users on Safari no longer see provider errors after their tabs are restored.
- notices and detail sheets no longer flash when dismissed on phones.
- a brief wrong screen no longer flashes between the start page and setup.
- dropdown lists no longer flash back open when closing.
- reader controls no longer double-flash when hiding, showing, or opening settings.
- confirming text with some keyboards no longer loses your place while typing.
- search results no longer flicker away while typing.
- setup buttons no longer overlap the content while scrolling.
- tapping Send code twice quickly no longer sends two sign-in codes.

### Security

- sync account markers and generation can no longer be forged or tampered with by a signed-in client, and oversized sync batches are rejected cleanly.
- remote extension manifests now require HTTPS, and logs redact codes, emails and secret-shaped tokens in free text.
- the web app now sends strict security headers (content security policy, clickjacking and transport protection) on every page.

## [0.0.3] - Unreleased

Third unsigned preview. Fixes Discover density and the repeated "source isn't responding"
error.

### Fixed

- Discover shows five rows from MangaDex: Latest updates, Trending this month, Popular,
  Recently added and Top rated. Trending uses the most-followed titles created in the last
  30 days; the extra rows use the official order parameters.
- MangaDex's rate gate now reflects its documented 2 requests/second pace (120 rpm) instead of
  the old 40 rpm, and Discover tolerates a 10s gate wait. Five section previews no longer queue
  past the interactive bound.
- A live MangaDex record with an empty description map no longer fails the whole page as an
  invalid payload; empty optional descriptions are treated as absent. This removes the spurious
  "source isn't responding" / "Couldn't load more" failures.
- Discover section skeletons use the same viewport columns as the rendered prepopulated grids,
  so placeholders no longer appear oversized.

### Known limitations

- Not code-signed or notarized: macOS Gatekeeper and Windows SmartScreen warn on first launch.
- No auto-update. Install a newer release by hand.
- Windows and Linux installers are built in CI but their install-and-launch proof is manual.
- Multi-window concurrent settings writes and quit-before-flush durability remain unverified.

## [0.0.2] - Unreleased

Second unsigned preview. The app-flow audit fixes the Windows-reported navigation, reader,
Discover, settings and UI state-machine failures.

### Fixed

- Reader close returns to the origin list, and detail Back no longer reopens the reader.
- Reader settings persist by scope: a reset cannot be recreated by a delayed save, a title edit
  cannot rewrite a stale global row, and the reader and settings page serialize the same rows.
- Reader strip fit modes (width, height, contain, cover, original) are honoured, wide pages are
  reachable, and explicit shape/direction choices persist.
- Discover keeps a failed section visible with its own Retry, preserves loaded results when a
  later page fails, bounds 429/timeout waits, recovers from a failed settings read, and classifies
  TLS/DNS/refused/reset failures instead of collapsing them into an unknown error.
- MangaDex stops before the 10,000-result window and keeps Latest/Popular distinct; Default sort
  now orders search results.
- Search query/filters and Library filter/sort/layout survive Back and reload; the main column
  restores its scroll position.
- Migrate from a title carries that title's id and source; an unmapped title is disabled with an
  explanation instead of an enabled no-op.
- Long Select lists keep their last options reachable; bulk status is disabled with no selection.

### Known limitations

- Not code-signed or notarized: macOS Gatekeeper and Windows SmartScreen warn on first launch.
- No auto-update. Install a newer release by hand.
- Windows and Linux installers are built in CI but their install-and-launch proof is manual.
- Multi-window concurrent settings writes and quit-before-flush durability remain unverified.

## [0.0.1] - Unreleased

First installable build of the Electron desktop app: an **unsigned early preview**, published as
a GitHub pre-release. See [`docs/release.md`](docs/release.md) for install notes and how to
open an unsigned app.

### Added

- Desktop installers: macOS Apple Silicon (`.dmg`, `.zip`), Windows x64 (NSIS `.exe`), Linux
  x64 (`.AppImage`, `.deb`). There is no macOS Intel build.
- Local-first library, reader and MangaDex provider running entirely on the device: native
  SQLite in a data process, pages cached as files and served over `page://`, the app UI served
  over `app://` with no open network port.
- App icon, `mangaverse://` deep-link registration, and a release pipeline that publishes
  `SHA256SUMS` and a build-provenance attestation next to the installers.

### Security

- Navigation is limited to the app origin (links to http and https open in the system browser;
  `<webview>` is refused) and browser permissions are denied except the reader's fullscreen and
  a sanitized clipboard write from the app itself.
- Packaged builds flip the Electron fuses `runAsNode`, `NODE_OPTIONS` and `--inspect` off and
  enable embedded ASAR integrity validation and load-from-asar only.

### Known limitations

- Not code-signed or notarized: macOS Gatekeeper and Windows SmartScreen warn on first launch.
- No auto-update. Install a newer release by hand.
- Windows and Linux installers are built in CI but their install-and-launch proof is manual.
