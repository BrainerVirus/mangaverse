# Recipe format and engine (v1)

A recipe is **validated data, never code**. It declares what to request, where
the items live and which named transform produces each provider field. The SDK
engine interprets it through the injected request client; a recipe cannot run
JavaScript, introduce a regular expression or reach the network directly.

Issue: #217 (format + engine). Install, review and isolation are #218.

## Entry points

```ts
import {
  parseRecipeDocument,
  validateRecipeDocument,
  runRecipeOperation,
  RECIPE_ERROR_CODES,
} from "@app/extensions-sdk";

const recipe = parseRecipeDocument(jsonText); // AppResult<Recipe>
if (!recipe.ok) return recipe;

const result = await runRecipeOperation(
  recipe.value,
  "search",
  { query: "black summoner", page: 1, limit: 20 },
  { request: client.request }, // the injected ProviderRequestClient
);
```

`runRecipeOperation` re-validates the document on every call, so a tampered or
cast value never reaches the transport. `deps.request` is
`ProviderRequestClient['request']`; the engine never imports `fetch`. An
optional `now` clock lets a host test the cooperative time budget.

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
a request is made. `search` returns `hasMore`; the list operations return their
array only.

## Limits

All values live in `RECIPE_LIMITS` and are enforced before or during the work:

| Limit                           | Value        |
| ------------------------------- | ------------ |
| document bytes                  | 64 KiB       |
| response bytes                  | 2 MiB        |
| items per operation             | 250          |
| mapped string length            | 8 KiB        |
| path steps                      | 24           |
| CSS selector length / steps     | 512 / 16     |
| DOM nodes visited by a selector | 20 000       |
| template length                 | 2 048        |
| context entries                 | 16           |
| built URL / header values       | 2 048 / 512  |
| page / page size                | 10 000 / 100 |
| synchronous operation budget    | 1 500 ms     |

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
| `extensions.recipe.unsupported_version`   | `schemaVersion` is not 1                                                       |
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
| `extensions.recipe.transport.failed`      | injected client returned an error (transport code kept in `details.transport`) |

Validation errors carry `details.path` (for example
`operations.search.map.title`); runtime errors carry the field, item or host.

## Examples and fixtures

- `examples/mangadex.recipe.json` — official MangaDex API (JSON, offset
  pagination, at-home pages with a template).
- `examples/comick.recipe.json` — public Comick API (JSON, cover images on
  `meo.comick.pictures`).
- `examples/mangaupdates.recipe.json` — live MangaUpdates HTML (series index and
  series page; covers on `cdn.mangaupdates.com`). Search and detail only: the
  fixture proves no chapters/pages.
- `examples/html-fixture.recipe.json` — synthetic catalog proving CSS selection
  and all HTML transforms.
- `fixtures/` — recorded MangaDex responses, recorded Comick-shaped responses,
  the synthetic HTML document, and two MangaUpdates pages recorded on
  2026-12-08 (`https://www.mangaupdates.com/series`, HTTP 200, first four cards;
  `https://www.mangaupdates.com/series/uikn3xv/villain-to-kill`, HTTP 200,
  mapped fields). Tests use the injected stub, never the network.

## Limitations (what #218 still needs)

- Install/review UI, signature/checksum, user confirmation and domain-change
  review are #218.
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
