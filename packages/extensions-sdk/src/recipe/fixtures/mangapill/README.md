# MangaPill 1.0.0, not yet published (#804)

GET-only schema v2 recipe for `https://mangapill.com` (English). Verified live with
`pnpm recipe:test --parity` across multiple queries (`one`, `naruto`); covers and chapter pages
strip ephemeral cache query parameters (`?h=`, `?t=`) and decode cleanly with
`Referer: https://mangapill.com/`.

`/manga/{mangaId}` and `/chapters/{chapterId}` issue same-origin redirects to their canonical
slugged paths (`/manga/{mangaId}/{slug}` and `/chapters/{chapterId}/{slug}`); these are declared
in `gateway-descriptor.unsigned.json` under `redirects`.

## Sanitized replay fixtures

Recorded from `mangapill.com` on 2026-12-26 for `naruto`, then trimmed to 2 search results,
3 chapters, and 3 page images with scripts, inline event handlers, and nonces removed:

- `search.html` — `/search` card grid (shared card layout for `search`, `browseLatest`, `browsePopular`)
- `detail.html` — `/manga/{mangaId}` page (serves both `detail` and `chapters`)
- `pages.html` — `/chapters/{chapterId}` page

## Publishing (owner-gated)

1. Publish `mangapill.recipe.json` into its signed recipe repository.
2. Review and sign `gateway-descriptor.unsigned.json` into the nightly gateway policy with a higher revision.
3. Add `mangapill.source.json` as a `draft` in `mv-recipes-directory` once signed.
