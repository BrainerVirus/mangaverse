# ZonaTMO 1.0.0, not yet published (#804)

GET-only schema v2 recipe for `https://zonatmo.org` (Spanish). Marked adult (`nsfw: true`,
`suggestive: true`, `violence: true`) because the library includes +18 series. Verified live with
`pnpm recipe:test --parity` across multiple queries (`one`, `naruto`); cover URLs strip ephemeral
cache query parameters (`?r=`, `?v=`) and pages decode cleanly from `*.zonatmo.org`.

`/library/manga/{mangaId}/x` redirects to the canonical `/library/{type}/{mangaId}/{slug}` path
for manga, manhwa, and manhua alike; this same-origin redirect is declared in
`gateway-descriptor.unsigned.json` under `redirects`.

## Sanitized replay fixtures

Recorded from `zonatmo.org` on 2026-12-26 for `one`, then trimmed to 2 search results,
3 chapters, and 3 page images with scripts, inline event handlers, and nonces removed:

- `search.html` — `/biblioteca` card grid (shared DOM shape for `search`, `browseLatest`, `browsePopular`)
- `detail.html` — `/library/manga/{mangaId}/x` page (serves both `detail` and `chapters`)
- `pages.html` — `/view_uploads/{chapterId}` page

## Publishing (owner-gated)

1. Publish `zonatmo.recipe.json` into its signed recipe repository (`mv-recipes-tmo`).
2. Review and sign `gateway-descriptor.unsigned.json` into the nightly gateway policy with a higher revision.
3. Add `zonatmo.source.json` as a `draft` in `mv-recipes-directory` once signed.
