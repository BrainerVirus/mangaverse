# A0 reader baseline - 2026-12-05

A0 head `209d9c63` (merged as `1f88e05a`). Measured after the reader repairs;
the UI changes do not touch the load, decode or scroll paths. The follow-up
removed test mocks and re-measured the long strip with a real raster page.

This is a baseline, not a budget. The 300 ms cached-open and 50 ms cached-turn
budgets belong to A3 (#401); nothing here claims them.

## Machine and build

| Item    | Value                                                                  |
| ------- | ---------------------------------------------------------------------- |
| Machine | Apple M4, 32 GB, macOS 27.2.1 (build 26B131)                           |
| Runtime | Node 25.9.0, pnpm 11.0.0, Playwright Chromium 156.0.8078.4             |
| Build   | production web build (`pnpm --filter @app/web build`, `pnpm start`)    |
| Profile | fresh browser context per run, onboarding completed without a provider |

## Fixture

Recorded MangaDex fixtures from `packages/extensions/src/mangadex/fixtures`
(`detail.json`, `feed.json`, `at-home.json`), served through Playwright routes.
The chapter is **Ch. 1 - The Summoner, 37 pages**.

- Cached-open and page-turn: every page host response is the fixture 1x1 JPEG
  (`TINY_JPEG` in `apps/web/e2e-production/helpers.ts`).
- Long strip: every page host response is the same generated **800x6000 8-bit
  grayscale PNG** (a real raster, ~19 MB decoded per page), so the strip has 37
  tall rows and the browser decodes real page images. The PNG is flat, so its
  file size is small; decode memory follows the dimensions.

## Cached open and page turn

Measured by the app's own `performance.measure` entries (`reader:chapter-open`,
`reader:page-turn`) in `reader-performance.spec.ts`. One cached open and 24
alternating turns (each turn lands on an already cached page).

| Measure                          | n   | p50     | p95     | max     |
| -------------------------------- | --- | ------- | ------- | ------- |
| Cached chapter open              | 1   | 11.1ms  | 11.1ms  | 11.1ms  |
| Cached page turn                 | 24  | 29.5ms  | 36.3ms  | 36.6ms  |
| Uncached open                    | 1   | 21.1ms  | 21.1ms  | 21.1ms  |
| Uncached open (120ms host delay) | 1   | 136.5ms | 136.5ms | 136.5ms |

A second run earlier on the same machine measured 11.5ms cached open and
27.0ms/36.2ms cached turn (p50/p95), so run-to-run variance is small at this
fixture size.

## Long-strip memory

Vertical mode, strip opened at page 1, then the strip scrolled to 25/50/75/100%
with 1.2 s to settle at each step. Two measurements:

- **JS heap** from Chromium CDP `Performance.getMetrics`
  (`JSHeapUsedSize`, `JSHeapTotalSize`). This excludes decoded images.
- **Renderer RSS** from CDP `SystemInfo.getProcessInfo` plus `ps -o rss=` for
  every renderer process. This includes decoded images, Chromium's renderer
  baseline and the page cache; it is a total, not a per-page figure.

| Step             | JS heap used | JS heap total | Renderer RSS | Rows mounted | Rows with an image | Tiles | Decoded page |
| ---------------- | -----------: | ------------: | -----------: | -----------: | -----------------: | ----: | ------------ |
| Library (before) |     18.9 MiB |      26.6 MiB |    250.1 MiB |            0 |                  0 |     0 | -            |
| Strip opened     |     21.3 MiB |      40.2 MiB |    326.1 MiB |            7 |                  2 |     7 | 800x6000     |
| Scrolled 25%     |     25.6 MiB |      44.3 MiB |    419.5 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 50%     |     15.2 MiB |      39.3 MiB |    465.5 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 75%     |     19.0 MiB |      39.3 MiB |    529.0 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 100%    |     22.3 MiB |      39.3 MiB |    572.3 MiB |            7 |                  2 |     7 | 800x6000     |

Mounted rows stay bounded (13 placeholders, at most 3 images) for the whole
37-page strip. The JS heap does not grow monotonically (15.2-25.6 MiB), but
renderer RSS rises from 250 MiB to 572 MiB because the page cache keeps decoded
800x6000 images; row unmounting does not release those decoded bytes. That is a
baseline for A3 (#401), not a pass.

Reproduce with `apps/web/e2e-production/long-strip-baseline.mjs` against a
production web build
(`PORT=5201 pnpm --filter @app/web start`, then `node apps/web/e2e-production/long-strip-baseline.mjs`).
Reproduce the cached numbers with `reader-performance.spec.ts` and the
long-strip flow in `reader-features.spec.ts`.
