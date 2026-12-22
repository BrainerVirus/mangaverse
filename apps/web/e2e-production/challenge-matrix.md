# Adversarial three-engine sweep (#492)

For the supported browser window, build target and API fallbacks, see
[Web browser compatibility](../../../docs/browser-compat.md). This page describes the
test profiles, not a browser version floor.

`apps/web/e2e-production/challenge-*.spec.ts` drives the production build
(`pnpm build` + `pnpm start`, with the E2E Supabase/gateway stub env from
`playwright.production.config.ts`) and attacks the flows the owner exercises by
hand. Every spec ends with an idle stability watch: after a quiet settle, a
15–20 s window with zero document navigations, zero provider requests, zero page
errors and zero console errors (provider resource errors are counted separately
and may only be declared, never blanket-ignored).

## Engines and projects

| Project           | Engine                      | Profile                                         | Specs                                                                                                                                   |
| ----------------- | --------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `chromium`        | Chromium (desktop)          | 1280×720                                        | every `challenge-*.spec.ts`                                                                                                             |
| `chromium-mobile` | Chromium (Pixel 7)          | 412×915, mobile, touch                          | every `challenge-*.spec.ts`                                                                                                             |
| `webkit-mobile`   | WebKit (iPhone 14 Pro)      | 393×852, mobile, touch, service workers blocked | `challenge-smoke.spec.ts`, plus the `@webkit` tests of `mobile-shell.spec.ts`, `chapter-language.spec.ts` and `manga-card-hold.spec.ts` |
| `firefox`         | Firefox (desktop)           | 1280×720                                        | `challenge-smoke.spec.ts`                                                                                                               |
| `firefox-mobile`  | Firefox with phone viewport | 390×844, touch (no `isMobile` in Firefox)       | `challenge-smoke.spec.ts`                                                                                                               |

CI installs Chromium, WebKit and Firefox before the shards (`ci.yml`), so all
five projects above run there; locally the three engines come from
`pnpm exec playwright install webkit firefox`.

### WebKit/Firefox limits (proven in this sweep)

- Playwright WebKit cannot open an OPFS sync access handle inside a Worker on
  this host (`sync-access-failed: The operation failed for an unknown transient
  reason`), so the app correctly falls back to sql.js there. Real iOS Safari
  16.4+ takes the Worker path; that path is asserted on Chromium and Firefox.
- Once a service worker controls the page, Playwright WebKit does not route the
  app's provider `fetch` through `page.route` (it reaches the real network and
  gets a 403). The WebKit project therefore sets `serviceWorkers: 'block'`; the
  provider/shell/reader flows run on the fallback, and offline/service-worker
  behaviour is asserted on Chromium only.
- Firefox has no `isMobile` emulation in Playwright; the mobile project changes
  the viewport and touch flag only.

## Flow × engine matrix

| Flow (spec)                                                                         | chromium | chromium-mobile | webkit-mobile | firefox | firefox-mobile |
| ----------------------------------------------------------------------------------- | -------- | --------------- | ------------- | ------- | -------------- |
| First run, guidance, shell 390/320 (`challenge-smoke`)                              | yes      | yes             | yes           | yes     | yes            |
| Signed-out sign-in prompt; signed-in failure Retry once (`challenge-smoke`)         | yes      | yes             | yes           | yes     | yes            |
| Reader turn/resize/resume (`challenge-smoke`)                                       | yes      | yes             | yes           | yes     | yes            |
| Discover fixture + detail save (`challenge-discover`)                               | yes      | yes             | —             | —       | —              |
| More sheet, dark mode, diagnostics export, backup export (`challenge-shell`)        | yes      | yes             | —             | —       | —              |
| Browser restart, tab takeover, offline library, offline download (`challenge-data`) | yes      | yes             | —             | —       | —              |
| OTP happy/wrong-code (`challenge-sync`)                                             | yes      | yes             | —             | —       | —              |
| Returning-profile focus churn (#491 probe, `challenge-loop`)                        | yes      | yes             | —             | —       | —              |

## Headline findings, re-verified after #491/#490 (rebased on `00327fd2`)

| Finding                                    | Before (base `cf2d6b1f`)                                               | After (`00327fd2`)                                                                                                                                                                          | Gate                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Focus/visibility churn refetch loop (#491) | 125 provider requests in the churn (first sweep probe)                 | chromium and chromium-mobile: 5 requests on first visit, 5 on reload, **0** during 12 churn rounds and 20 s idle; error survives                                                            | `challenge-loop`: churn adds 0 requests, error stays visible |
| iOS install guidance card (#490)           | floating rounded card, 226 px tall at 390, long storage-mechanics copy | flush strip on all five projects: 0 px radius, left 0 / right = viewport, one action row, 13 px under actions; height 148 px at 390 and 172 px at 320 (touch), 140/164 px (desktop pointer) | `challenge-smoke` iOS guidance: geometry at 390 and 320      |

## Full runs at HEAD

Every run is the production build served by `node .output/server/index.mjs`,
one worker, all five projects, with the E2E Supabase/gateway env baked in at
build time (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GATEWAY_URL`) and passed to the
server.

| Run                                                    | Result               | Notes                                                                                                                                                                                                                                                            |
| ------------------------------------------------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ffae4bab`, 30.6 min                                   | 344 passed, 2 failed | The two failures are the `manga-card-geometry` detector false positive above.                                                                                                                                                                                    |
| `c67a8435`, 39.7 min                                   | 338 passed, 8 failed | Two are the same detector. The other six (4 sync, 2 gateway) hit the no-`Email` sign-in form: the served bundle was the turbo cache restore without the env vars (`#499` trap), made by a repo check after the explicit build. The six are not product failures. |
| same six, after an env-explicit rebuild (`--force`)    | 7 passed (54.2 s)    | `challenge-sync` ×2, `gateway-routing` ×3, `sync-signin` ×2: green with the env in the bundle, so the six above are environment, not product.                                                                                                                    |
| `c67a8435`, env bundle, second full attempt            | aborted at 86/346    | The shared server was killed externally (`ERR_CONNECTION_REFUSED` on 5185, no server stderr); other agents' servers were live on this host. Not a test failure.                                                                                                  |
| `c67a8435`, env bundle, env-sensitive subset (6.2 min) | 45 passed            | `loading-shell`, `design-audit`, `shell-glass-settings`, `advanced-routes`, `challenge-shell`, `challenge-smoke` on chromium + chromium-mobile, i.e. every settings/heading surface `c67a8435` touches.                                                          |

Verdict at `c67a8435`: no product failure in the sweep; the only red assertions
are the `manga-card-geometry` detector. `#499` remains open: the production E2E
must not depend on a build that a later turbo task can replace without the env.

## Core Web Vitals (owner gate)

Production build (`pnpm build` with the E2E env above, `node .output/server/index.mjs`)
on `127.0.0.1`, signed out, `*mangadex*` blocked so the provider path settles to its
inline errors deterministically. Chrome 158 (headless). Gates: Perf ≥ 90, A11y ≥ 95,
Best Practices ≥ 95, LCP < 2.5 s, CLS < 0.1, TBT < 200 ms.

- **Targeted**: `npx lighthouse@13.7.0`, 3 runs per cell, median by Performance.
  Mobile is the default (simulated slow 4G: 150 ms RTT, 1.6 Mbps, 4× CPU, Moto G
  Power screen); desktop is `--preset=desktop`. `/` runs on a fresh profile
  (redirects to `/onboarding`). The other routes run on a profile with onboarding
  finished, with the service worker, Cache Storage and HTTP cache cleared before
  each run (a returning user on a cold transport).
- **Breadth**: `npx @unlighthouse/cli@0.20.0` (bundles Lighthouse 13.6.0), using the
  same throttling (pinned, because Unlighthouse's own local preset has no CPU
  slowdown). Same returning-user profile, with
  `clearStorageTypes: ['service_workers', 'cache_storage']`. It crawled 5 routes from
  `/` (nav links). A second `--urls` pass covered the 13 static routes the crawler
  cannot see (settings, advanced, backup, storage, theme, onboarding, provider page,
  design system). `/manga/$id` and `/reader/$chapterId` need saved data and were not
  measured.

Targeted, before → after this slice's fixes (median of 3):

| Route       | Mode    | Perf    | A11y     | BP  | SEO      | LCP (s)    | CLS   | TBT (ms) |
| ----------- | ------- | ------- | -------- | --- | -------- | ---------- | ----- | -------- |
| `/` (fresh) | mobile  | 74 → 78 | 100      | 100 | 90 → 100 | 16.4 → 5.9 | 0     | 29 → 61  |
| `/` (fresh) | desktop | 84 → 98 | 95 → 100 | 100 | 90 → 100 | 2.9 → 1.2  | 0     | 0        |
| `/library`  | mobile  | 75 → 80 | 98 → 100 | 100 | 90 → 100 | 15.9 → 5.4 | 0     | 30 → 31  |
| `/library`  | desktop | 85 → 98 | 93 → 100 | 100 | 90 → 100 | 2.8 → 1.1  | 0     | 0        |
| `/discover` | mobile  | 100     | 100      | 100 | 90 → 100 | 1.5 → 1.1  | 0.017 | 14 → 31  |
| `/discover` | desktop | 95      | 96 → 100 | 100 | 90 → 100 | 0.4 → 0.3  | 0.139 | 0        |
| `/settings` | mobile  | 100     | 100      | 100 | 90 → 100 | 1.4 → 1.1  | 0     | 15 → 14  |
| `/settings` | desktop | 100     | 95 → 100 | 100 | 90 → 100 | 0.4 → 0.3  | 0     | 0        |

Unlighthouse, 18 routes × 2 devices, before → after the heading fix: A11y 99 → 100
on average (the only failing audit was `heading-order`: 9 routes on both devices,
18 of 36 route-device runs, plus `/library` in the targeted before pass), Best
Practices and SEO 100 everywhere, mobile Perf 91 on average (10 of 18 routes pass every gate), desktop
Perf 99 (17 of 18 pass). On the routes both tools measured with the same profile
(`/library`, `/discover`, `/settings`), Perf and LCP agree within 1 point and
0.1 s. Mobile `/discover` CLS reads 0.017 in the targeted run and 0.033 in
Unlighthouse, both under the gate. The fresh `/` run (78, 5.9 s) and Unlighthouse's
returning-profile `/onboarding` (80, 5.4 s) differ by the first-visit database
setup.

Fixed in this slice: public assets are precompressed (Nitro
`compressPublicAssets`, gzip + brotli, so the entry chunk goes over the wire as
657 KB instead of 2.7 MB); a meta description (`meta-description`); the sidebar ⌘K
`kbd` uses `text-sidebar-accent-foreground` (`color-contrast` 3.35:1 → 9:1);
`EmptyState` renders `h2`, and `CardTitle` takes a `level` (default `3`, for cards
under a section `h2`). `SettingsSection` and the `/advanced` and `/extensions`
card grids, which sit directly under the page `h1`, pass `2`
(`heading-order`).

Still missing the gates (out of this slice's scope):

| Audit                      | Where                                                                                                                                          | Actual            | Root cause                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `largest-contentful-paint` | mobile `/`→`/onboarding`, `/library`, `/search`, `/storage`, `/backup`, `/theme`, `/advanced/diagnostics`, `/extensions/mangadex` (Perf 78–81) | 5.3–5.9 s         | The LCP element renders on the client after the single entry chunk (`index-*.js`, 2.7 MB raw / 657 KB brotli, about 63% unused on first load per `unused-javascript`) downloads and runs. Routes whose LCP text is in the SSR HTML (`/settings`, `/discover`, `/advanced`) pass at about 1.1 s. Fix: route-level splitting of the entry chunk and SSR of the static headers. |
| `cumulative-layout-shift`  | desktop `/discover` (signed out, provider failing)                                                                                             | 0.139 (0.104 min) | Each section's six-card skeleton row collapses into a shorter inline error `Alert`, so the sections below move up. Mobile is 0.017 because they are off-screen. Fix needs a design call: reserve the row height or keep the skeleton footprint for the error.                                                                                                                |

## Other findings

### `manga-card-geometry` is a detector false positive, not cover bleed

`manga-card-geometry.spec.ts:254` (390px at 1.5x, "cover colour in the border
ring", 1 px) and `:291` (1440px at 1.25x, "cover colour on the bottom edge",
205 px) are the only red assertions in the full sweep (`2 failed`, `344 passed`,
`ffae4bab`). Rerun alone on this host (`--project=chromium`, 24.8 s): `2 failed`,
`2 passed`, the same two assertions with the same numbers. So they are
deterministic here, not a random flake.

The counted pixels are the app's own page background, not the cover. The fixture
cover is `rgb(255,100,0)`; a pixel dump of the failing card shows every one of
the 205 bottom pixels is `rgb(250,239,215)` — the warm `--background` cream,
chroma 35, above the spec's fixed `> 28` "tinted" threshold — sampled inside the
card's 18 px rounded bottom corners, where the page background is legitimately
visible inside the card's bounding box. The `edges` failure is the same
background at a subpixel-rounded edge (1 px). The attached card screenshot shows
the title plate covering the cover's bottom edge with no orange in the bottom
band. Counts are identical with this slice's product changes reverted, so no
product path is implicated.

Classification: local-only spec-harness false positive (an existing spec, kept
out of this slice's editable set and not chased). Proposed follow-up title:
`test(web): manga-card-geometry counts the page background as cover bleed at fractional DPR`.

**Fixed (#529).** The detector now counts only cover-coloured pixels: a pixel
must be red-dominant in the fixture cover's own hue
(`r ≥ 200`, `r − g ≥ 80`, `r − b ≥ 100`, `g ≤ 160`, `b ≤ 110`), so the warm
`rgb(250,239,215)` page background inside the rounded corners is no longer read
as bleed. The geometry assertions keep their original sample regions and zero
threshold. Proof: chromium is green at both failing cases (390px@1.5x and
1440px@1.25x); a throwaway mutation that removes the title plate
(`[data-card-plate]{background:none}`) makes the same detector fail with 1317
and 1227 cover-coloured pixels in the bottom band, so a real bleed still goes
red.

## Final validation run

The full production suite ran at the merged head `7992decb` (all five projects,
350 tests, 30.9 min): **348 passed, 2 failed**, both the `manga-card-geometry`
detector false positives above. The `challenge-*` flows and the cross-engine
smoke are green, and `test`/`lint`/`typecheck`/`format:check`/`knip`/`doctor`
pass at the same head.

## Production E2E environment (#499)

Vite inlines `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `GATEWAY_URL` at build time,
so the served bundle must be built with them. `@app/desktop` depends on
`@app/web`, and every `turbo run test|lint|typecheck|build` that reaches desktop
runs `@app/web#build` through its `^build` edge under that invocation's ambient
env. A repo check therefore builds/restores the **env-less** `.output`; the old
`E2E_WEB_SERVER_COMMAND=pnpm start` path then served it and the sync specs failed
on a missing sign-in form for environment reasons, not product reasons.

Turbo does hash the declared build env (env-less and env-ful `@app/web#build`
have different hashes), so the defect was the config trusting whatever `.output`
was on disk. `playwright.production.config.ts` now always runs
`e2e-production/serve-production.mjs`, which:

1. builds `@app/web` and its dependencies through turbo with the E2E env pinned
   (unless `E2E_SKIP_BUILD=1` or a custom `E2E_WEB_SERVER_COMMAND` says the
   artifact is prebuilt), so it can only restore the env-ful cache entry; and
2. preflights the built `.output` for the three inlined values and exits with a
   message naming the missing env before starting a server.

CI keeps its prebuilt artifact (`E2E_WEB_SERVER_COMMAND: pnpm start`) and now
gets the same preflight; a no-env artifact fails loudly instead of producing
mysterious missing-section failures.

## Host mode

The browser data host exposes `globalThis.__mangaverseDataHost` (`owner` /
`relay`, absent on the sql.js fallback). Specs assert `owner` wherever the
behaviour depends on the Worker host (offline reload, downloaded reader,
restart) and report the role for the rest. On Playwright WebKit the smoke asserts
the documented fallback (`null`); the sync spec runs on the deliberate
`localQuickOnboarding` fallback and asserts the role is absent.
