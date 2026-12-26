# TmoManhwa 1.0.0, not yet published (#804)

GET-only schema v2 recipe for `https://tmomanhwa.com` (Spanish, YiiManga layout). Marked adult
(`nsfw: true`, `suggestive: true`, `violence: true`) because the catalogue includes 18+ manhwa.
Verified live with `pnpm recipe:test --parity` across multiple queries (`gatos`, `rebelde`);
covers and vertical-strip chapter pages decode cleanly with `Referer: https://tmomanhwa.com/`.

## Sanitized replay fixtures

Recorded from `tmomanhwa.com` on 2026-12-26 for `rebelde`, then trimmed to 2 search results,
3 chapters, and 3 page images with scripts, inline event handlers, and nonces removed:

- `search.html` — `/search/` card list (shared DOM shape for `search`, `browseLatest`, `browsePopular`)
- `detail.html` — `/manhwa/{mangaId}/` page (serves both `detail` and `chapters`)
- `pages.html` — `/manhwa/{mangaId}/{chapterId}/` page

## Publishing (owner-gated)

1. Publish `tmomanhwa.recipe.json` into its signed recipe repository (`mv-recipes-yiimanga`).
2. Review and sign `gateway-descriptor.unsigned.json` into the nightly gateway policy with a higher revision.
3. Add `tmomanhwa.source.json` as a `draft` in `mv-recipes-directory` once signed.
