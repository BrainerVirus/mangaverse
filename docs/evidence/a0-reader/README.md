# A0 evidence - reader shell repairs (#399)

Parent SHA `405742fd` (PR #405). Machine: Apple M4, 32 GB, macOS 27.2.1,
Chromium 156.0.8078.4. Production web build served from `.output`; recorded
MangaDex fixtures.

## Before / after

- `chrome-390-before.png`: the old mobile chrome at 390x844, 168px tall: title
  line, wrapped controls line, rail.
- `chrome-{390,768,1440}-{light,dark}[-reduced-motion].jpg`: the repaired chrome
  at each viewport, theme and reduced-motion state. The reader stage is
  theme-independent dark by design; the page art and chrome do not change with
  the app theme.
- `chapter-missing-before.png`: a missing chapter rendered as "Could not load
  chapter" with Retry.
- `chapter-not-found-390-dark.jpg`: the same link after the fix, with a
  "Chapter not found" state and "Back to library".

Reproduce the screenshots with the production build and the recorded fixtures:
open `/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031`, open Ch. 1, show the
controls, and resize. The WebKit-style reduced-motion state is the OS
`prefers-reduced-motion: reduce` media query.

## Baseline

`baseline.md` records the cached-open, cached-turn and long-strip memory numbers
from `reader-performance.spec.ts`, the long-strip flow, and
`apps/web/e2e-production/long-strip-baseline.mjs`. The long strip uses a real
800x6000 raster PNG, not a synthetic SVG, and the baseline reports both JS heap
and renderer RSS (which includes decoded images). The 300 ms / 50 ms budgets are
A3 (#401); nothing here claims them.
