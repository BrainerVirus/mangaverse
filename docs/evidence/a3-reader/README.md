# A3 reader budgets and release proof - 2026-12-06

A3 (#401) on the owner-confirmed reference laptop. The owner confirmed this
machine is the reference (Workit decision `969e2f04`, 2026-12-06), so the
300 ms cached-open and 50 ms cached-turn budgets are measured here rather than
staying provisional.

## Machine and build

| Item    | Value                                                                              |
| ------- | ---------------------------------------------------------------------------------- |
| Machine | Apple M4, 32 GB, macOS 27.2.1 (build 26B131)                                       |
| Runtime | Node 25.9.0, pnpm 11.0.0, Playwright 1.64.0 / Chromium 156.0.8078.4                |
| Base    | `origin/main` at `635fd26e` (A2 follow-ups merged)                                 |
| Web     | production build (`pnpm --filter @app/web build`, `node .output/server/index.mjs`) |
| Desktop | packaged `MangaVerse-0.0.3-arm64.zip`, ad-hoc signed after fuses                   |
| Profile | fresh browser context, onboarding completed without a provider                     |

## Fixture

Recorded MangaDex fixtures from `packages/extensions/src/mangadex/fixtures`
(`detail.json`, `feed.json`, `at-home.json`), chapter **Ch. 1 - The Summoner,
37 pages**.

- Paged budgets: every page host response is a generated **800x1200 8-bit
  grayscale PNG** (`apps/web/e2e-production/raster-page.ts`). The recorded 1x1
  JPEG is still used by other specs; it made decode and paint nearly free, so
  A3 measures the budget on a real raster.
- Long strip: every page host response is the same generator at
  **800x6000** (~19 MB decoded per page), matching the A0 baseline so the two
  runs compare.

## Cached open and page turn

Measured by the app's own `performance.measure` entries
(`reader:chapter-open`, `reader:page-turn`) in `reader-performance.spec.ts`:
five cached re-opens and 24 alternating turns, each turn landing on an
already-displayed page and waiting for the reader's measure.

Two runs on the reference machine:

| Measure                         | Run | n   | p50     | p95     | max     | Budget |
| ------------------------------- | --- | --- | ------- | ------- | ------- | ------ |
| Cached chapter open             | 1   | 5   | 13.2ms  | 18.1ms  | 18.1ms  | 300ms  |
| Cached chapter open             | 2   | 5   | 15.2ms  | 17.7ms  | 17.7ms  | 300ms  |
| Cached page turn                | 1   | 24  | 25.8ms  | 33.7ms  | 35.9ms  | 50ms   |
| Cached page turn                | 2   | 24  | 25.7ms  | 34.4ms  | 36.6ms  | 50ms   |
| Uncached open                   | 1   | 1   | 22.1ms  | 22.1ms  | 22.1ms  | -      |
| Uncached open                   | 2   | 1   | 21.7ms  | 21.7ms  | 21.7ms  | -      |
| Uncached open, 120ms host delay | 1   | 1   | 140.7ms | 140.7ms | 140.7ms | -      |
| Uncached open, 120ms host delay | 2   | 1   | 143.8ms | 143.8ms | 143.8ms | -      |

Both budgets pass with margin on this fixture: cached open is ~5% of 300 ms,
cached turn p95 is ~70% of 50 ms. No product change was needed; the measured
causes listed in #401 (priority loading, decode cancellation, preload bounds,
tall-page tiling, strip virtualisation, display downscale) were already inside
budget on this build.

The spec keeps reporting p50/p95 and hard-fails only at the 10x CI regression
bound, because shared CI runners are not the reference machine.

## Long-strip memory

`apps/web/e2e-production/long-strip-baseline.mjs`, vertical mode, opened at
page 1 then scrolled to 25/50/75/100% with 1.2 s to settle. JS heap excludes
decoded images; renderer RSS includes them.

| Step             | JS heap used | JS heap total | Renderer RSS | Rows mounted | Rows with image | Tiles | Decoded page |
| ---------------- | -----------: | ------------: | -----------: | -----------: | --------------: | ----: | ------------ |
| Library (before) |     19.1 MiB |      27.1 MiB |    254.1 MiB |            0 |               0 |     0 | -            |
| Strip opened     |     25.1 MiB |      41.7 MiB |    335.3 MiB |            7 |               2 |     7 | 800x6000     |
| Scrolled 25%     |     23.5 MiB |      42.0 MiB |    402.6 MiB |           13 |               3 |    13 | 800x6000     |
| Scrolled 50%     |     27.4 MiB |      42.3 MiB |    468.9 MiB |           13 |               3 |    13 | 800x6000     |
| Scrolled 75%     |     31.3 MiB |      45.5 MiB |    539.9 MiB |           13 |               3 |    13 | 800x6000     |
| Scrolled 100%    |     15.3 MiB |      45.8 MiB |    578.6 MiB |            7 |               2 |     7 | 800x6000     |

Mounted rows stay bounded (13 at most for a 37-page tall strip), images stay
at 3, and the JS heap returns to 15 MiB. Renderer RSS rises with the decoded
page cache (A0 measured 250-572 MiB for the same flow; A3 is 254-579 MiB, no
regression). That is the cache doing its job and not a mounted-DOM leak; A3's
exit proof is bounded mounted pages with no tab crash, which holds.

## Stress and rapid navigation

`apps/web/e2e-production/reader-stress.spec.ts`:

- 12 end-to-end jumps on the 800x6000 strip, sampling the DOM between jumps:
  mounted rows never exceed 24; at the end 24 rows / 8 images at most, tiles
  present, no page errors, and the renderer answers after the run.
- 80 alternating arrow turns with no wait between requests: the badge settles
  on a valid page, the paged surface keeps at most 4 images mounted, no page
  errors, and the renderer answers.

## Packaged Electron proof

The packaged zip is unpacked fresh and rejected if its asar differs from the
just-built app. `apps/desktop/e2e/packed-app.spec.ts` now also seeds one
chapter with eight 800x1200 pages under the cache's canonical blob keys and
`cache_entries`, then:

1. launches online, opens the library, the title's chapter list and the
   chapter, and checks the first page renders from `page://store/...`;
2. turns one page with the keyboard and checks the badge moves;
3. closes the app, relaunches **offline**, opens the same chapter and checks
   the badge resumes at the page left and the page still renders from
   `page://store/...`.

The full packaged suite passes 6/6 (import, reader, signature, startup, fuses,
no listening TCP port). The packaged app uses the real provider allowlist and
never the unpackaged E2E fixture seam.

## Reproduce

```sh
# The production config now preflights the bundle for the E2E sync/gateway env (#499);
# a custom server command skips the build, so build with the same env first.
SUPABASE_URL=http://supabase.e2e.test SUPABASE_ANON_KEY=e2e-anon-key \
  GATEWAY_URL=http://gateway.e2e.test pnpm --filter @app/web build
E2E_PORT=5201 E2E_WEB_SERVER_COMMAND='node .output/server/index.mjs' \
  pnpm --filter @app/web exec playwright test \
  --config playwright.production.config.ts \
  e2e-production/reader-performance.spec.ts \
  e2e-production/reader-stress.spec.ts \
  e2e-production/reader-scroll.spec.ts --reporter=list

PORT=5201 node apps/web/.output/server/index.mjs &
node apps/web/e2e-production/long-strip-baseline.mjs

pnpm --filter @app/desktop build
pnpm --filter @app/desktop package:mac
pnpm --filter @app/desktop test:e2e:packaged
```

## What changed

No product code. The proof found and fixed only its own tooling drift:

- `reader-performance.spec.ts`: five cached opens, a real 800x1200 raster, and
  the reference-machine method in its comment.
- `reader-stress.spec.ts`: the long-strip and rapid-turn stress above.
- `reader-strip-helpers.ts`: the scroll helpers shared by both specs.
- `long-strip-baseline.mjs`: the stale "Vertical (webtoon)" selector became
  "Strip" after A2's settings rewrite.
- `packed-app.spec.ts`: the packaged open/turn/close/resume proof above.
