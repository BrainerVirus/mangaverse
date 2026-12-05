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
with 1.2 s to settle at each step. Chromium CDP `Performance.getMetrics`
(`JSHeapUsedSize`, `JSHeapTotalSize`). The JS heap does **not** include decoded
image memory; the image dimensions and mounted-row counts are reported beside it.

| Step             | Heap used | Heap total | Rows mounted | Rows with an image | Tiles | Decoded page |
| ---------------- | --------: | ---------: | -----------: | -----------------: | ----: | ------------ |
| Library (before) |  19.7 MiB |   27.6 MiB |            0 |                  0 |     0 | -            |
| Strip opened     |  24.0 MiB |   43.2 MiB |            7 |                  2 |     7 | 800x6000     |
| Scrolled 25%     |  28.4 MiB |   43.5 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 50%     |  32.2 MiB |   44.3 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 75%     |  36.0 MiB |   48.0 MiB |           13 |                  3 |    13 | 800x6000     |
| Scrolled 100%    |  15.9 MiB |   50.3 MiB |            7 |                  2 |     7 | 800x6000     |

Mounted rows stay bounded (13 placeholders, at most 3 images) for the whole
37-page strip; used heap moves between 15.9 and 36.0 MiB and drops when rows
leave the window, with no monotonic growth. Reproduce the cached numbers with
`reader-performance.spec.ts` and the long-strip flow in `reader-features.spec.ts`.
