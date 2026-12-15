# Recipe format and engine (v1 + v2)

A recipe is **validated data, never code**. It declares what to request, where
the items live and which named transform produces each provider field. The SDK
engine interprets it through the injected request client; a recipe cannot run
JavaScript, introduce a regular expression or reach the network directly.

Issue: #217 (format + engine). Install, review and isolation are #218. S9 adds
the v2 contract.

A document is discriminated by `schemaVersion`. A v1 document keeps its frozen
S7/S8 shape and executes through the unchanged v1 path; a v2 document adds
per-operation request grants, declared language modes and a paged chapter feed.
Both formats are validated before any request, and the canonical digest still
hashes the document only, so a v1 review pin never moves.

## Entry points

```ts
import {
  parseRecipeDocument,
  validateRecipeDocument,
  runRecipeOperation,
  runRecipeOperationPage,
  RECIPE_ERROR_CODES,
} from "@app/extensions-sdk";

const recipe = parseRecipeDocument(jsonText); // AppResult<Recipe>
if (!recipe.ok) return recipe;

const result = await runRecipeOperation(
  recipe.value,
  "search",
  { query: "black summoner", page: 1, limit: 20 },
  {
    request: client.request, // the injected ProviderRequestClient
    contentSelection: { kind: "only", tags: ["en"] }, // v2 only
  },
);

const feed = await runRecipeOperationPage(
  recipe.value,
  "chapters",
  { mangaId: "m1" },
  { request: client.request, contentSelection: { kind: "all" } },
);
// v2 chapters: { items, complete, next?, reason? }
```

`runRecipeOperation` re-validates the document on every call, so a tampered or
cast value never reaches the transport. `deps.request` is
`ProviderRequestClient['request']`; the engine never imports `fetch`. An
optional `now` clock lets a host test the cooperative time budget.
`contentSelection` is the already-resolved atomic app/provider choice; the
engine never reads raw language arrays.

Operations return the same normalized shapes MangaDex uses:

| Operation  | Result                       |
| ---------- | ---------------------------- |
| `search`   | `ProviderSearchResult`       |
| `detail`   | `ProviderDetails`            |
| `chapters` | `readonly ProviderChapter[]` |
| `pages`    | `readonly ProviderPage[]`    |

`ProviderChapter[]` is sorted by chapter number and deduplicated by stable release
identity (`releaseId`, falling back to `chapterId`), never by number: equal numbers
are separate releases, and a reordered feed changes order but not identity. A
chapter map may also declare `language` (canonicalized to a BCP-47-shaped code) and
`releaseId`; a recipe whose upstream language codes mean something other than their
BCP-47 reading declares `languageAliases` at the document root (for example
`{ "es-la": "es-419" }`). The app stores `und` when a source does not say.

## Document

```jsonc
{
  "schemaVersion": 1,
  "id": "comick-recipe",
  "name": "Comick (recipe)",
  "version": "1.0.0",
  "source": "https://comick.dev",
  "domains": ["api.comick.dev", "meo.comick.pictures"],
  "languages": ["en"],
  "contentFlags": { "nsfw": false, "suggestive": true, "violence": false },
  "capabilities": ["search", "detail", "chapters", "pages"],
  "operations": {/* one entry per capability */},
}
```

Every key is strict: an unknown key is rejected with its path. `domains` accepts
public hostnames only (lowercase, at least two labels, no IPs or special-use
names); a leading `*.` wildcard is allowed at or below a registrable domain,
never above one (`*.example.com` yes, `*.co.uk` no). `capabilities` and
`operations` must name the same set. Documents over 64 KiB are refused before
parsing.

## V2 operations (S9)

A v2 document keeps the v1 document identity fields and adds an explicit
`"schemaVersion": 2`, canonical `languages`, and a `language` declaration per
operation when it needs one. The request is still GET-only, https-only and a
static host; `method` is required. The URL path and query template is the
operation plan the host enforces.

```jsonc
{
  "schemaVersion": 2,
  "id": "example-v2",
  "languages": ["en", "es-419"],
  "operations": {
    "chapters": {
      "response": "json",
      "request": {
        "method": "GET",
        "url": "https://api.example.com/manga/{mangaId}/feed?limit={limit}&offset={offset}",
        "params": {
          "mangaId": { "type": "string", "minLength": 1, "maxLength": 128 },
          "limit": { "type": "integer", "min": 1, "max": 100, "default": 100 },
          "page": { "type": "integer", "min": 1, "default": 1 },
          "offset": { "type": "integer", "min": 0 },
        },
      },
      "language": { "mode": "full-feed", "localFilter": "chapter-language" },
      "pagination": {
        "mode": "offset",
        "pageParam": "page",
        "limitParam": "limit",
        "offsetParam": "offset",
      },
      "items": "json.data[]",
      "map": {
        "chapterId": "id",
        "releaseId": "id",
        "language": "attributes.translatedLanguage",
        "title": "title",
        "index": { "path": "attributes.chapter", "transform": "number" },
      },
    },
  },
}
```

- **Grants.** Before I/O the host rebuilds the allowed origin (scheme/host/default
  port), decoded path shape, literal query values, query names, header names and
  language values from the reviewed document. Percent-encoded separators,
  double-encoded traversal, dot segments, extra ports, fragments, raw
  whitespace/control characters, query semicolons/CRLF (decoded up to 8 passes
  with residual `%xx` rejected), credentials and extra headers are
  `extensions.recipe.grant.denied` (or RPC payload-invalid at the parse seam,
  mapped to the same grant refusal by the host); the request is never sent.
  Redirect final URLs pass the same URL/origin rules and declared domains. The
  host still enforces GET-only transport independently.
- **Language modes.** The engine consumes the resolved `ContentSelection`
  (`only <tags>` or `all`), never a raw provider language array. A v2
  `languages` list is canonical; `languageAliases` maps an upstream wire code to
  its canonical value (`es-la` → `es-419`) and the reverse picks the wire code.

| Mode        | `only` selection                                         | `all` selection                            |
| ----------- | -------------------------------------------------------- | ------------------------------------------ |
| `none`      | no language parameter, no local filter                   | no language parameter, no local filter     |
| `one`       | exactly one tag → one query value                        | typed `language.unsupported` before I/O    |
| `repeated`  | one query value per tag, bounded to 16                   | the document's declared languages, bounded |
| `full-feed` | omit the parameter, filter mapped chapters by `language` | omit the parameter, keep every chapter     |

`full-feed` is chapters-only and must declare
`localFilter: "chapter-language"`; non-chapters refuse it outright. A
repeated/one language parameter may not also be a request param or a literal
query value, and is appended structurally with `URLSearchParams`, never by
concatenating query fragments. A `one`/`repeated` request that cannot express
the selection fails with a typed error instead of falling back to English.

- **Paged chapter feed.** A v2 `chapters` result is
  `{ items, complete, next?, reason? }`. The engine follows page/offset/cursor
  pagination for at most 20 requests and 2,000 raw rows per pass, deduplicates
  every page by `releaseId` (falling back to `chapterId`), and returns a bounded
  opaque `next` when it stops early. `reason` is one of `page-limit`,
  `row-limit`, `no-progress`, `partial`, `cancelled` or `continuation-too-long`.
  A continuation binds provider id, recipe digest and operation with a truncated
  SHA-256 binding plus integrity checksum; the host validates it before creating
  a worker and the worker validates it again before any request. A malformed,
  cross-provider, cross-operation or bit-flipped token is
  `extensions.recipe.continuation.invalid`. If an encoded token would exceed the
  512-character bound (for example a hostile 510-character cursor), the feed
  returns the mapped rows with `complete: false`, reason
  `continuation-too-long` and no `next`, never an RPC-invalid result. A
  transport failure after some rows returns the mapped rows with
  `reason: "partial"` and a retry continuation for the failed page. A repeated
  cursor returns `no-progress` with no continuation. The cap is not an error and
  does not disable the provider.
- **Budgets.** One job may make at most 20 requests across its pages, receive at
  most 8 MiB of response bytes and run under the host watchdog. The host
  accounts a true sliding per-provider request/byte window (60 requests and
  32 MiB in any rolling minute by default; events age out independently), so a
  page-heavy recipe cannot spend an unbounded burst. Both successful and non-2xx
  response bodies are read capped to the remaining budget and counted against
  both the per-job and rolling provider byte budgets before outcome
  classification; over-budget bodies are discarded with a typed
  `extensions.recipe.limit.budget` refusal. The gate, cancellation, staleness
  and redirect checks are unchanged.

## Operation

```jsonc
{
  "response": "json", // or "html"
  "request": {
    "method": "GET", // the only method
    "url": "https://api.comick.dev/v1.0/search?q={query}&page={page}&limit={limit}",
    "params": {
      "query": { "type": "string", "required": false, "default": "", "maxLength": 200 },
      "page": { "type": "integer", "min": 1, "max": 10000, "default": 1 },
      "limit": { "type": "integer", "min": 1, "max": 100, "default": 20 },
    },
    "headers": { "accept": "application/json" },
    "timeoutMs": 15000,
  },
  "baseUrl": "https://meo.comick.pictures/",
  "items": "json.data[]",
  "map": {
    "mangaId": "hid",
    "title": "title",
    "coverUrl": { "path": "md_covers[0].b2key", "transform": "absolute-url" },
  },
  "pagination": { "mode": "page", "pageParam": "page", "limitParam": "limit" },
}
```

- The URL may contain only declared `{param}` placeholders. Values are
  type-checked and bounded before substitution and percent-encoded (UTF-8, no
  lone surrogate throw). Every declared param must be used, except the page
  control in `offset` pagination, which the engine derives.
- The built URL must be `https`, carry no credentials or port, and resolve to a
  declared domain. A template whose resolved host is elsewhere is refused.
- Headers are limited to `accept`, `accept-language` and `user-agent`. Cookies,
  authorization, host and forwarding headers are refused.
- `baseUrl` must be `https` and on a declared domain. It is the base for
  `absolute-url` and for relative mapped links.

## Selection

**JSON** (`"response": "json"`): `items` is a JSONPath-lite root path:
`json.data[]`, `json.comic`, `json.chapter.md_images[]`. Steps are `.key`,
`["key"]`, `[index]` and `[]` (flatten one array level); a path with no trailing
`[]` that lands on an array is treated as that array.

Map values are one of:

| Form                                                                                | Meaning                                                                     |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `"title"`                                                                           | item-relative JSON path                                                     |
| `{ "path": "attributes.title", "transform": "trim" }`                               | path plus one named transform                                               |
| `{ "template": "{baseUrl}/data-saver/{hash}/{item}", "transform": "absolute-url" }` | raw template; `{item}` is the current item, other names come from `context` |

`context` maps names to root paths, e.g.
`{ "baseUrl": "json.baseUrl", "hash": "json.chapter.hash" }`.

**HTML** (`"response": "html"`): `items`, and every map entry's `selector`, is
a CSS selector from a small closed subset: tag names, `*`, `.class`, `#id`,
`[attr]`, `[attr=value]`, `[attr*=value]`, `[attr^=value]`, `[attr$=value]`,
comma groups, descendant (space) and child (`>`). No pseudo-classes, sibling
combinators, `:has` or nesting. Map entries are
`{ "selector"?: "...", "attr"?: "...", "transform"?: "..." }`: no selector means
the item element itself, no attribute means its text. The match is bounded by
node and step counts.

## Transforms (closed set)

| Name              | Behavior                                                                 |
| ----------------- | ------------------------------------------------------------------------ |
| `trim`            | trims text (primitives are stringified)                                  |
| `absolute-url`    | resolves against `baseUrl`; http(s) only, no credentials                 |
| `number`          | finite number from a number or numeric string                            |
| `date-iso`        | ISO 8601; small numeric values are Unix seconds, large ones milliseconds |
| `strip-html`      | removes tags, comments and script/style bodies, decodes entities, trims  |
| `decode-entities` | named, decimal and hex HTML entities                                     |

Any other name is a validation error. Transforms never throw; a value they
cannot produce is omitted, and a required field then fails with `parse.missing`.

Fields `coverUrl` and `imageUrl` must be absolute http(s) URLs whose host is
declared. A mapped response cannot point an image at an undeclared host.

## Pagination

| Mode     | Fields                                                         | `hasMore`                                                                                             |
| -------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `page`   | `pageParam`, optional `limitParam`, optional `totalPath`       | `page * limit < total` when a total exists, else `items.length >= limit`                              |
| `offset` | `pageParam`, `limitParam`, `offsetParam`, optional `totalPath` | engine computes `offset = (page - 1) * limit`; then `offset + limit < total`, else the page-size rule |
| `cursor` | `cursorParam`, `nextPagePath`                                  | true when the next-cursor value is a non-empty string/number                                          |

Pages are bounded to `RECIPE_LIMITS.page` (10 000) and page sizes to 100 before
a request is made. `search` returns `hasMore`; v1 list operations return their
array only; a v2 chapter feed returns `{ items, complete, next?, reason? }`
across its bounded pages.

## Limits

All values live in `RECIPE_LIMITS` and are enforced before or during the work:

| Limit                                 | Value        |
| ------------------------------------- | ------------ |
| document bytes                        | 64 KiB       |
| response bytes                        | 2 MiB        |
| items per operation                   | 250          |
| mapped string length                  | 8 KiB        |
| path steps                            | 24           |
| CSS selector length / steps           | 512 / 16     |
| DOM nodes visited by a selector       | 20 000       |
| template length                       | 2 048        |
| context entries                       | 16           |
| built URL / header values             | 2 048 / 512  |
| page / page size                      | 10 000 / 100 |
| v2 repeated language values           | 16           |
| v2 chapter pages / raw rows           | 20 / 2 000   |
| v2 continuation token length          | 512          |
| synchronous operation budget          | 1 500 ms     |
| RPC requests / response bytes per job | 20 / 8 MiB   |

JSON parsing uses a bounded parser (no `JSON.parse` throw), and selection walks
are capped. **The budget is cooperative, not preemptive**: the host must run the
engine off the UI thread (a Web Worker on web, the Electron data process on
desktop), as spec 05 requires. The network wait is separately bounded by the
request client's `timeoutMs`.

## Errors

Every failure is an `AppError` with one of these codes:

| Code                                      | When                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| `extensions.recipe.invalid`               | schema/domain/path/template validation                                         |
| `extensions.recipe.unsupported_version`   | `schemaVersion` is not 1 or 2                                                  |
| `extensions.recipe.document_too_large`    | document over 64 KiB                                                           |
| `extensions.recipe.domain.undeclared`     | request or image host outside `domains`                                        |
| `extensions.recipe.params.missing`        | required param has no value                                                    |
| `extensions.recipe.params.invalid`        | type, bounds, unknown param, page/limit cap                                    |
| `extensions.recipe.request.invalid`       | built URL invalid, non-https, credentials/port                                 |
| `extensions.recipe.parse.invalid`         | invalid JSON/HTML or invalid mapped URL                                        |
| `extensions.recipe.parse.missing`         | required mapped field absent                                                   |
| `extensions.recipe.parse.ambiguous`       | one field selected multiple values                                             |
| `extensions.recipe.limit.items`           | selection exceeded the item cap                                                |
| `extensions.recipe.limit.response`        | body over 2 MiB                                                                |
| `extensions.recipe.limit.string`          | mapped string over 8 KiB                                                       |
| `extensions.recipe.limit.selector`        | selector walk exceeded its node cap                                            |
| `extensions.recipe.limit.time`            | synchronous budget spent                                                       |
| `extensions.recipe.operation.unsupported` | operation not declared                                                         |
| `extensions.recipe.grant.denied`          | a v2 request path/query/header/language intent is outside its operation plan   |
| `extensions.recipe.language.unsupported`  | the resolved selection cannot be expressed by the declared language mode       |
| `extensions.recipe.continuation.invalid`  | an opaque chapter continuation is malformed or for another pagination mode     |
| `extensions.recipe.limit.budget`          | a per-job or rolling provider request/byte budget is exhausted                 |
| `extensions.recipe.transport.failed`      | injected client returned an error (transport code kept in `details.transport`) |

Validation errors carry `details.path` (for example
`operations.search.map.title`); runtime errors carry the field, item or host.

## Examples and fixtures

- `examples/mangadex.recipe.json` — official MangaDex API, migrated to v2 (S15):
  explicit GET request grants on every operation, search declares
  `repeated` on `availableTranslatedLanguage[]`, chapters declares
  `full-feed` + `localFilter: chapter-language` (omitting the language query),
  detail and pages declare `none`. The frozen v1 document it replaced is
  `fixtures/mangadex/v1.recipe.json`; its v1 golden digest (`07b7a9fd…6267be`)
  stays pinned, while the migrated example pins `ff77a419…22020e`. Parity is
  tested operation by operation against the v1 golden outputs.
- `examples/comick.recipe.json`, `examples/mangaupdates.recipe.json` and
  `examples/html-fixture.recipe.json` stay v1 on purpose: they need no v2-only
  language or paged-feed feature, and v1 is the parity baseline for the v2
  clone test (`v2-parity.test.ts`), the HTML-transform proof and the
  search/detail-only MangaUpdates contract. Their v1 digests are unchanged.
- `examples/mangaupdates.recipe.json` — live MangaUpdates HTML (series index and
  series page; covers on `cdn.mangaupdates.com`). Search and detail only: the
  fixture proves no chapters/pages.
- `examples/html-fixture.recipe.json` — synthetic catalog proving CSS selection
  and all HTML transforms.
- `fixtures/` — recorded MangaDex responses (plus the legacy v1 MangaDex
  recipe), recorded Comick-shaped responses, the synthetic HTML document, and
  two MangaUpdates pages recorded on 2026-12-08
  (`https://www.mangaupdates.com/series`, HTTP 200, first four cards;
  `https://www.mangaupdates.com/series/uikn3xv/villain-to-kill`, HTTP 200,
  mapped fields). Tests use the injected stub, never the network.

## Limitations (what S9 follow-ups and #218 still need)

- Install/review UI, signature/checksum, user confirmation and domain-change
  review are #218.
- The v2 slice lands the discriminated format, per-operation request grants,
  language modes, paged chapter feeds and safe budgets. **Deferred grammar stage
  boundary (proposal §A.5 T2, S9 follow-up; not assigned to S15):**
  `firstWhere`/`sortBy` relationship selection, named path/split/base64
  transforms, the extended CSS subset (`:not`, `:nth-child`, sibling,
  `:contains`, `:has`), declared browse latest/popular sections and multi-step
  request plans are not implemented and have no silent stubs. The strict schema
  rejects those constructs typed as `extensions.recipe.invalid` (unknown keys,
  unknown transforms, unsupported selectors), so a recipe using one fails
  validation before any request. They enter only with a replay fixture, a
  complexity proof and a real consumer, with the external contract frozen at
  S17/P8; POST/state/header transport is S14b. `ProviderDetails`
  original/available/translated language typing and metadata/cover relationship
  ordering are also follow-ups, and bundled-MangaDex retirement stays blocked
  until the relationship/browse parity work lands.
- Expiring page-locator refresh (MangaDex at-home hosts) belongs to the
  transport/image stage (S14b/S15): the engine returns stable release/page
  identity and a volatile URL, never a persisted signed locator.
- Redirects are the transport's responsibility: the engine sees the final body,
  not the final URL. Main-process SSRF/allowlist checks must reject a redirect
  off the declared domains before the body is used.
- A recipe can select one title and a flat tag list. Locale fallback is a
  normalization rule (`en`, then the first string), so alt titles and
  relationship filters (MangaDex cover art) are not expressible yet.
- MangaUpdates' text search form posts to `/site/search/result`, which
  `robots.txt` disallows, and `/series?search=` returned HTTP 429 to this
  fixture recording. The recipe therefore maps the public `/series` index and
  carries `query` in the URL fragment, where it is accepted for contract
  compatibility but never sent. Search returns the full series URL as
  `providerMangaId`; the detail route takes the short id (`/series/{shortId}`),
  so the adapter must split the first path segment. A `path-segment` transform
  would close that gap in a later format version.
- Anti-bot pages, login and rate limiting belong to the transport/gate, not the
  engine.
