# Weeb Central 1.0.0, not yet published (#804)

GET-only schema v2 recipe for `https://weebcentral.com` (English). Verified live with
`pnpm recipe:test --parity` across multiple queries (`one`, `naruto`); covers and chapter pages
decode cleanly with `Referer: https://weebcentral.com/`.

## Sanitized replay fixtures

Recorded from `weebcentral.com` on 2026-12-26 for `naruto`, then trimmed to 2 search results,
3 chapters, and 3 page images with scripts, inline event handlers, and nonces removed:

- `search.html` — `/search/data` fragment (shared DOM shape for `search`, `browseLatest`, `browsePopular`)
- `detail.html` — `/series/{mangaId}` page
- `chapters.html` — `/series/{mangaId}/full-chapter-list` fragment
- `pages.html` — `/chapters/{chapterId}/images` fragment

## Publishing (owner-gated)

1. Publish `weebcentral.recipe.json` into its signed recipe repository.
2. Review and sign `gateway-descriptor.unsigned.json` into the nightly gateway policy with a higher revision.
3. Add `weebcentral.source.json` as a `draft` in `mv-recipes-directory` once signed.
