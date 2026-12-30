# Recipe format and engine (v1 + v2)

A recipe is **validated data, never code**. It declares what to request, where
the items live and which named transform produces each provider field. The SDK
engine interprets it through the injected request client; a recipe cannot run
JavaScript, introduce a regular expression or reach the network directly.

Issue: #217 (format + engine). Install, review and isolation are #218. S9 adds
the v2 contract.

A document is discriminated by `schemaVersion`. A v1 document keeps its frozen
S7/S8 shape and executes through the unchanged v1 path; a v2 document adds
per-operation request grants, declared language modes, a paged chapter feed,
declared browse latest/popular operations and sections, and the bounded mapping
grammar below (`firstWhere`/`sortBy`, indexed transforms and the extended CSS
subset). Both formats are validated before any request, and the canonical digest
still hashes the document only, so a v1 review pin never moves.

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

| Operation       | Result                       |
| --------------- | ---------------------------- |
| `search`        | `ProviderSearchResult`       |
| `browseLatest`  | `ProviderSearchResult` (v2)  |
| `browsePopular` | `ProviderSearchResult` (v2)  |
| `detail`        | `ProviderDetails`            |
| `chapters`      | `readonly ProviderChapter[]` |
| `pages`         | `readonly ProviderPage[]`    |

`browseLatest`/`browsePopular` reuse the search map fields (`mangaId`, `title`,
optional `coverUrl`) and pagination/hasMore grammar; a browse page also
deduplicates repeated `providerMangaId` rows by stable identity (first row
wins). They are v2-only, GET-only, and accept `none`/`one`/`repeated` language
modes (never `full-feed`).

A v2 list may also map `communityScore` (the source's readers' score; state its range with
`"scoreScale": 5 | 10 | 100` on the operation, 10 when left out) and `chapterCount` (how many
chapters the source holds, not the newest chapter's number), and `latestChapter` with
`latestChapterAt` (the newest chapter's number and when it came out). The number is the one after a
chapter word or `#`, or the only one in the text; the date must be ISO 8601 (`date-iso` turns Unix
time into it), and a time without a zone is read as UTC. A date without a time stays that day for
every reader, so give it as it is: `date-iso` would make it midnight UTC. Cards show them, and the
full new-chapters list groups its titles by that date. A missing, zero or unreadable
value leaves the number out and keeps the title. An app older than these fields refuses the
document, so raise the recipe's minimum version with them.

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

- **Alternative item paths.** A v2 JSON operation may give `items` as two or three paths, for a source that
  answers in more than one shape. They are tried in order and the first that selects anything is used.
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

## V2 mapping grammar (deferred S9 list)

These constructs are **v2-only**: a v1 document containing any of them is
rejected typed as `extensions.recipe.invalid` (unknown key or frozen transform
enum) before any request, and v1 execution is unchanged.

### Relationship selection (`firstWhere`, `sortBy`)

A v2 JSON map entry may use the object form with `path` plus selection fields:

```jsonc
{
  "coverUrl": {
    "path": "relationships",
    "firstWhere": {
      "field": "type",
      "equals": "cover_art",
      "select": "attributes.fileName",
    },
    "transform": "absolute-url",
  },
  "tags": {
    "path": "relationships",
    "sortBy": "attributes.order",
    "order": "asc",
    "select": "attributes.name",
  },
}
```

- `path` selects an item value or array (a single array value is treated as
  the list; `relationships[]` also works). List length is capped at
  `selectionList` (1,000) and every field/select path uses the normal bounded
  JSON path grammar (24 steps).
- `firstWhere.field` is an item-relative static path; `equals` is a typed
  literal (`string`, finite `number`, `boolean` or `null`). Only strict typed
  equality with a single resolved field value matches; missing, multi-valued
  or differently typed values never match. `firstWhere.select` optionally
  resolves a path on the matched element; without `select` the matched element
  is returned. No match yields no value (optional map fields are omitted;
  required fields fail `extensions.recipe.parse.missing`).
- `sortBy` is a static field path applied to each list element. Sort keys are
  numbers (finite), strings (UTF-16 code unit order) and booleans, ranked
  number < string < boolean; missing/null/non-scalar keys sort last in both
  directions. The sort is stable, `order` defaults to `asc`, and `desc`
  reverses present keys only (missing keys stay last). A comparison budget of
  `selectionComparisons` (20,000) fails typed `extensions.recipe.limit.items`.
  `sortBy` runs before `firstWhere`; outer `select` (only with `sortBy`)
  returns the selected value(s) from each sorted element in order. `select`
  cannot be combined with `firstWhere` (use `firstWhere.select`).
- `order`/`select` require `sortBy`; `sortBy` without `path` is rejected.

### Extended CSS subset (v2)

V2 HTML `items` and map `selector` accept the v1 subset plus:

- adjacent (`+`) and general (`~`) sibling combinators;
- `:not(<compound>)` — one compound without pseudo-classes or combinators;
- `:nth-child(<positive integer>|odd|even|An+B)` — 1-based element sibling
  position (`An+B` with bounded integer coefficients; `An`/`n`, `An-B` and
  negative `A` forms supported, `A=0` rejected);
- `:contains("text"|text)` — case-sensitive literal descendant text match
  (quoted arguments support `\` escapes; empty arguments rejected);
- `:has(<compound>)` — one bounded descendant matching that compound.

Pseudo-class arguments are single compounds: nested/recursive pseudo-classes,
combinators inside `:not`/`:has`, and selector groups inside pseudo arguments
are rejected at parse time. At most 8 pseudo-classes per selector and 4 per
compound are accepted. One shared node budget (`selectorNodes`, 20,000) covers
the outer walk and every inner predicate (sibling/nth-child scans,
`:has` descendants, ancestor combinator walks); `:contains` also shares
`selectorTextChars` (1,000,000 characters) across the walk. Exhaustion is a
typed `extensions.recipe.limit.selector` failure for items and v2 map
selectors, never a reset per inner selector.

### V2 transforms and descriptors

The v1 transforms keep their frozen behavior. V2 map entries (`transform` in
JSON entries and HTML entries) also accept:

| Name / descriptor                                                       | Behavior                                                                                                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"path-segment"` or `{ "name": "path-segment", "index"?: 0..63 }`       | extracts the 0-based non-empty path segment (absolute http(s) URL pathname, else before `?`/`#`); default index 0                                         |
| `{ "name": "split", "separator": "literal", "index": 0..63 }`           | literal indexed split, 0-based; separator 1–32 chars, no regex                                                                                            |
| `{ "name": "replace", "pattern": "literal", "replacement": "literal" }` | literal all-occurrences replacement; pattern 1–64 chars, replacement 0–1 024 chars, no regex, no `$` expansion, single pass (replacement never rescanned) |
| `"base64"`                                                              | UTF-8 strict encode to standard Base64 with padding                                                                                                       |
| `"base64-decode"`                                                       | trimmed standard/URL-safe Base64 decode to strict UTF-8 (rejects invalid alphabet/padding/canonical trailing bits/invalid UTF-8)                          |

New transforms accept strings only, are linear and non-recursive, cap input at
`transformInputLength` (16 KiB) and output at `transformOutputLength` (8 KiB)
and fail bounds typed as `extensions.recipe.limit.string` with `transform`,
`bound`, `limit` and `size` details. A value a transform cannot produce
(invalid Base64/UTF-8, out-of-range segment, non-string `replace` input) is
omitted, matching the existing transform contract (`parse.missing` for required
fields). Descriptor objects are strict and bounded (`index` 0..63, `replace`
pattern 1–64 chars and replacement 0–1 024 chars; an empty pattern is rejected
at schema validation). `replace` is descriptor-only: the bare string `"replace"`
is invalid. It replaces every non-overlapping literal occurrence left to right
in one pass, appends the replacement literally without JavaScript `$`-pattern
expansion and never rescans replacement text; patterns are matched as literal
UTF-16 strings (no regex). v1 rejects all new names and descriptors.

### Browse latest/popular sections (v2)

A v2 document may declare `browseLatest`/`browsePopular` operations (reusing the
same request, pagination, language and map grammar, GET-only) and an optional
explicit `sections` declaration:

```jsonc
{
  "capabilities": ["browseLatest", "browsePopular"],
  "sections": {
    "latest": { "operation": "browseLatest" },
    "popular": { "operation": "browsePopular" },
  },
  "operations": {
    "browseLatest": {
      "response": "json",
      "request": { "method": "GET", "url": "..." },
      "items": "json.data[]",
      "map": { "mangaId": "id", "title": "title" },
    },
    "browsePopular": {
      "response": "json",
      "request": { "method": "GET", "url": "..." },
      "items": "json.data[]",
      "map": { "mangaId": "id", "title": "title" },
    },
  },
}
```

- Each section entry must reference the matching declared operation
  (`latest` → `browseLatest`, `popular` → `browsePopular`) and that operation
  must be declared in `capabilities`/`operations`. A generic `search` mapping,
  mismatched operation, unknown section, missing template, non-GET method or
  `full-feed` language mode is rejected typed before any request; v1 refuses
  all browse syntax as `extensions.recipe.invalid`.
- Capabilities flow through the existing vocabulary (`browseLatest` →
  `discovery.latest`, `browsePopular` → `discovery.popular`), through the
  typed operation allowlists end to end (`ProviderRequest.operation` → web
  gateway `operation=`), RPC job operations, host grant plans and gateway plan
  compilation. Discover renders only the explicitly declared sections of an
  installed recipe; an undeclared section is absent, never guessed or
  silently downgraded to a generic search. No language match produces a typed
  pre-network refusal (`provider.content.no_match` / empty section state).
- Browse execution reuses the same host job budgets (20 requests / 8 MiB per
  job, the rolling per-provider window, watchdog, cancellation and staleness)
  as every other operation. Because `ProviderSearchResult` carries `hasMore`
  rather than an opaque continuation, browse pages stay single-request
  operations like `search`; continuation tokens remain chapters-feed-only.

### Multi-step request plans (v2)

A v2 operation may declare an ordered `steps` array instead of `request`
(`request` is implicit one-step syntax; `request.steps` is not a separate
spelling and stays a strict-schema rejection; `request` and `steps` are
mutually exclusive). The bounds are the design note's: **default one step, at
most three per operation page** (`RECIPE_LIMITS.steps = 3`). Browse operations
stay single-request and reject `steps`; a v1 document rejects every step shape
typed as `extensions.recipe.invalid` before I/O.

```jsonc
{
  "operations": {
    "search": {
      "response": "json",
      "steps": [
        {
          "method": "GET",
          "url": "https://api.example.com/lookup?q={query}",
          "params": { "query": { "type": "string", "required": false, "default": "" } },
        },
        {
          "method": "GET",
          "url": "https://api.example.com/search/{remoteId}?page={page}",
          "params": {
            "remoteId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "from": "${step0.body.data.id}",
            },
            "page": { "type": "integer", "min": 1, "default": 1 },
          },
          "language": { "mode": "one", "queryParam": "language" },
        },
      ],
      "items": "json.data[]",
      "map": { "mangaId": "id", "title": "title" },
    },
  },
}
```

- **Step plans and grants.** Each step is its own reviewed request plan: direct
  `method` (`GET`/`HEAD`/`POST`), static https origin/path template, `params`,
  `headers`, optional declared POST `body`, desktop `contextHeaders`/`state`,
  `timeoutMs`, and optional `language` grant. The final step inherits
  operation-level `language` only when it declares none (declaring both is
  rejected). The final step's response is mapped with the operation's
  `response`/`items`/`context`/`map`/`baseUrl`/`pagination`; intermediate steps
  must return bounded JSON. The engine runs steps sequentially inside the
  worker; each request intent carries its `stepIndex` over the RPC and the host
  re-validates the **final** intent URL/method/query/header/language/body
  against that exact step's plan pre-I/O. A substituted output that escapes its
  template (path traversal, encoded separators, extra query keys, changed host
  or method) is `extensions.recipe.grant.denied` with zero fetch for that step.
  Desktop may use declared `HEAD`/`POST`/context/state per step; web and the
  gateway allow reviewed `GET` and reviewed form/JSON `POST` per step (HEAD,
  GraphQL, context headers and isolated state remain desktop-only; the desktop
  transport policy mirrors `steps` and requires a `stepIndex` that selects one
  declared step).
- **Typed parameter refs.** A step param may declare `from` with exactly one
  bounded reference `${stepN.body.<field-path>}`: `N` is a canonical
  non-negative step index that must name an **earlier** step (no self, forward
  or nonexistent references), and `<field-path>` is the bounded JSONPath-lite
  item path grammar (at most `pathSteps` = 24; no expressions, status/headers,
  eval or templates). A referenced param cannot also declare `default`. The
  value is read from the prior step's bounded parsed JSON response and must be
  one scalar matching the param's declared `type`, bounds and `enum`; missing is
  typed `params.missing`, multiple/ambiguous is `parse.ambiguous`, and wrong
  type/object is `params.invalid`. All step languages resolve before the first
  request, so an unsupported selection fails typed with zero fetches.
- **Failure and budgets.** Any step failure (transport, grant, parse, language,
  cancellation or staleness) aborts the whole plan typed with no partial
  result; cancellation/staleness between steps issues no later fetch. All steps
  share the job-total budgets — 20 requests, 8 MiB response bytes and the 60 s
  host watchdog — never multiplied per step; mid-plan budget exhaustion is a
  typed `extensions.recipe.limit.budget`/request-limit refusal, never a complete
  result. Stepped chapters count prior steps against the 20-request pass cap and
  report an explicit incomplete feed continuation at caps, never `complete:
  true`. Desktop transport already refuses every POST redirect (no cross-origin
  replay) and the host re-checks redirect final hosts per step.
- **Continuation binding.** Stepped `chapters` tokens extend the rc2 binding to
  a 7-part token `rc2:<bound>:<stepIndex>:<outputsDigest>:<kind>:<payload>:<check>`
  where `bound` hashes provider id, recipe digest, operation and the final
  (paginated) step index, and `outputsDigest` hashes the prior steps' canonical
  parsed outputs. The host validates token shape/binding/checksum/mode before
  creating a worker; the worker re-resolves prior steps and rejects a changed
  prior-output digest before fetching the final step. A wrong-step, legacy
  5-part, cross-provider, cross-digest, cross-operation, bit-flipped or
  changed-output token is `extensions.recipe.continuation.invalid`. Non-step
  single-request chapter feeds keep their existing 5-part `rc2:` tokens and
  behavior unchanged.

### Client-side catalog search (`clientFilter`, v2)

Sources that expose a static catalog index rather than a server-side search
endpoint (for example, Olympus Scanlation or Flame Comics) may declare
`clientFilter` on a v2 single-request `GET` `search` operation:

```jsonc
{
  "operations": {
    "search": {
      "response": "json",
      "request": {
        "method": "GET",
        "url": "https://api.example.com/api/series",
      },
      "clientFilter": {
        "fields": ["title", "altTitles"],
        "match": "tokens",
        "cacheTtlMs": 300000,
      },
      "items": "json.data.series[]",
      "map": {
        "mangaId": "slug",
        "title": "name",
        "altTitles": "alternative_names[]",
        "coverUrl": "cover",
      },
    },
  },
}
```

- **Schema & constraints.** `clientFilter` is v2-only and allowed only on
  `search`. It requires a single-request `GET` operation (no `steps`, no
  `HEAD`/`POST`, no server `pagination`). `query`, `page`, `limit`, and
  `offset` are handled locally by the engine and must not be declared in
  `request.params`; the static catalog URL needs no `{query}` placeholder.
  `fields` is a non-empty unique subset of `["title", "altTitles",
  "description"]` and every named field must exist in `map` (`altTitles` and
  `description` are v2-only optional `search` map fields; `altTitles` is
  indexed for matching only and omitted from `ProviderSearchResultItem`).
  `match` defaults to `"tokens"` (`"tokens"` or `"contains"`). `cacheTtlMs`
  defaults to `300000` ms (5 minutes) and is bounded to `0..900000` ms (0
  disables caching; max 15 minutes).
- **Normalization & ranking.** Both the query and indexed fields are normalized
  with Unicode NFD decomposition, Latin combining diacritic stripping
  (`U+0300–U+036F`, so `"acción"` matches `"accion"` while CJK/kana stay
  distinct), lowercasing, and punctuation/whitespace collapsing. In `"tokens"`
  mode the query is split on whitespace (up to 16 tokens) and every token must
  match across the declared fields; in `"contains"` mode the normalized query
  must appear as a contiguous substring in a declared field. Matches are ranked
  deterministically (exact title > prefix title > exact altTitle > prefix
  altTitle > substring title > all-tokens title > substring/token altTitle >
  description / cross-field tokens, tie-broken by catalog order). An empty or
  whitespace-only query returns the catalog in source order.
- **Local pagination.** Callers pass `query`, `limit` (1–100, default 20), and
  either `page` (1–10,000, default 1) or `offset` (0–1,000,000). The engine
  slices the ranked matches locally and computes `hasMore`.
- **Bounded in-memory caching.** Parsed and pre-normalized catalogs (capped at
  `RECIPE_LIMITS.catalogItems`, 5,000 items) are cached in memory per
  `(providerId, operationName, resolvedRequestUrl, recipeFingerprint)` for
  `cacheTtlMs`, bounded by both entry count (`catalogCacheEntries`, 8) and
  total indexed items (`catalogCacheTotalItems`, 20,000) with LRU + expiry
  eviction. Repeated searches, keystrokes, and local pagination make zero extra
  upstream requests while the cache is warm. Inside the recipe worker runtime,
  each worker owns an isolated cache cleared on `dispose()` or when a provider
  reloads with a new digest/generation.
- **Gateway & `recipe:test`.** Static-index `GET` `search` plans compile in
  `gateway/src/plan.ts` and `scripts/gateway-policy.mjs` with an empty query
  grant map, enforcing fail-closed origin/path/header/query checks (unexpected
  query params are refused). `pnpm recipe:test` passes `--query` to
  `clientFilter` search operations and verifies against the cached catalog
  (with zero extra network calls) that non-matching queries are filtered out.

### S9 grammar deferral status

The S9 mapping/grammar deferral list (proposal §A.5 T2) is empty: `firstWhere`/
`sortBy`, `path-segment`/`split`/`replace`/`base64`/`base64-decode`, the
extended CSS subset, browse latest/popular sections and multi-step request
plans all validate and execute in v2 while v1 rejects them typed. Expiring
page-locator refresh remains a transport-stage item (S14b/S15), not mapping
grammar; `ProviderDetails` language typing and metadata/cover relationship
ordering beyond mapping remain contract follow-ups.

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
- Headers are limited to `accept`, `accept-language`, `user-agent`, and
  `x-requested-with` (fixed to `XMLHttpRequest`). Cookies, authorization, host
  and forwarding headers are refused.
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
a CSS selector from the frozen v1 subset (tag names, `*`, `.class`, `#id`,
`[attr]`, `[attr=value]`, `[attr*=value]`, `[attr^=value]`, `[attr$=value]`,
comma groups, descendant (space) and child (`>`)); a v2 document additionally
accepts the bounded extended subset above (`:not`, `:nth-child`, `+`/`~`,
`:contains`, `:has`). Map entries are
`{ "selector"?: "...", "attr"?: "...", "transform"?: "..." }`: no selector means
the item element itself, no attribute means its text. The match is bounded by
node and step counts (and the shared text/N-th budgets for v2).

## Transforms (closed set)

| Name                 | Behavior                                                                   |
| -------------------- | -------------------------------------------------------------------------- |
| `trim`               | trims text (primitives are stringified)                                    |
| `absolute-url`       | resolves against `baseUrl`; http(s) only, no credentials                   |
| `number`             | finite number from a number or numeric string                              |
| `date-iso`           | ISO 8601; small numeric values are Unix seconds, large ones milliseconds   |
| `strip-html`         | removes tags, comments and script/style bodies, decodes entities, trims    |
| `decode-entities`    | named, decimal and hex HTML entities                                       |
| `path-segment` (v2)  | 0-based non-empty path segment; descriptor `{name:"path-segment",index?}`  |
| `split` (v2)         | `{name:"split", separator:"...", index:0..63}` literal indexed split       |
| `replace` (v2)       | `{name:"replace", pattern, replacement}` literal all-occurrences, one pass |
| `base64` (v2)        | UTF-8 strict encode to standard padded Base64                              |
| `base64-decode` (v2) | trimmed standard/URL-safe Base64 to strict UTF-8 (bounded)                 |

Any other name is a validation error. Transforms never throw; a value they
cannot produce is omitted, and a required field then fails with `parse.missing`.
The v2 additions are bounded by `transformInputLength`/`transformOutputLength`
and fail `extensions.recipe.limit.string` when exceeded; see the v2 grammar
section for descriptors and exact semantics. V1 documents accept only the
first six names.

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

| Limit                                 | Value          |
| ------------------------------------- | -------------- |
| document bytes                        | 64 KiB         |
| response bytes                        | 2 MiB          |
| items per operation                   | 250            |
| v2 `clientFilter` catalog items / alt | 5 000 / 32     |
| v2 `clientFilter` cache entries/items | 8 / 20 000     |
| v2 `clientFilter` cache TTL           | 0–900 000 ms   |
| v2 `clientFilter` query chars/tokens  | 200 / 16       |
| mapped string length                  | 8 KiB          |
| path steps                            | 24             |
| CSS selector length / steps           | 512 / 16       |
| DOM nodes visited by a selector       | 20 000         |
| v2 selector `:contains` text chars    | 1 000 000      |
| v2 selector pseudos total / compound  | 8 / 4          |
| v2 selection list / comparisons       | 1 000 / 20 000 |
| v2 transform input / output chars     | 16 KiB / 8 KiB |
| v2 transform separator / parts index  | 32 / 0..63     |
| v2 replace pattern / replacement      | 64 / 1 024     |
| template length                       | 2 048          |
| context entries                       | 16             |
| built URL / header values             | 2 048 / 512    |
| page / page size                      | 10 000 / 100   |
| v2 repeated language values           | 16             |
| v2 request steps per operation        | 3              |
| v2 chapter pages / raw rows           | 20 / 2 000     |
| v2 continuation token length          | 512            |
| synchronous operation budget          | 1 500 ms       |
| RPC requests / response bytes per job | 20 / 8 MiB     |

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
| `extensions.recipe.limit.items`           | selection exceeded the item/relation list or comparison cap                    |
| `extensions.recipe.limit.response`        | body over 2 MiB                                                                |
| `extensions.recipe.limit.string`          | mapped string over 8 KiB, or v2 transform input/output over its cap            |
| `extensions.recipe.limit.selector`        | selector walk exceeded its node/text budget                                    |
| `extensions.recipe.limit.time`            | synchronous budget spent                                                       |
| `extensions.recipe.operation.unsupported` | operation not declared                                                         |
| `extensions.recipe.grant.denied`          | a v2 request path/query/header/language intent is outside its operation plan   |
| `extensions.recipe.language.unsupported`  | the resolved selection cannot be expressed by the declared language mode       |
| `extensions.recipe.continuation.invalid`  | an opaque chapter continuation is malformed or for another pagination mode     |
| `extensions.recipe.limit.budget`          | a per-job or rolling provider request/byte budget is exhausted                 |
| `extensions.recipe.transport.failed`      | injected client returned an error (transport code kept in `details.transport`) |

Validation errors carry `details.path` (for example
`operations.search.map.title`); runtime errors carry the field, item or host.

## Testing a recipe

`pnpm recipe:test <file>` validates a recipe and runs search, details, chapters and
pages, each with a real result of the step before. The run itself is
`runRecipeTest` in `@app/extensions-sdk/recipe-test`; `scripts/recipe-test.mjs` adds
the desktop app's transport, with its declared-domain and private-address checks.

- `--query <text>` changes the search (default `one`). `--op <name>` tests one
  operation; the steps it needs run first.
- `--record <dir>` saves the response bodies and `--replay <dir>` runs from them with
  no network, for CI. Responses are saved only when the run passes; any other run saves
  nothing and leaves an existing recording as it was. A block page that the recipe can
  read as a real result still passes, so check the files. A replay reads regular files
  only, not links.
- Check a recording before you commit it. Headers are not saved, but bodies are saved
  as the site sent them and may hold your IP address, a session token or a nonce.
- A missing required field fails. A declared optional field, or a chapter number,
  fails when no result has it (of two or more) and is a warning otherwise.
- Exit codes: 0 pass, 1 recipe problem (also a wrong argument or a failed build),
  2 site unreachable. HTTP 401, 403, 408, 425,
  429, 451 and 5xx count as unreachable; other failed statuses count as a recipe problem.
- Requests start at least 2 seconds apart, redirects included. A 429, or a 503 with
  `Retry-After`, is retried once after the wait, up to two minutes.
- Page images are not downloaded. Saved cookies and logins are not sent.
- A live run uses your own IP, so a pass does not prove the site works through the
  web gateway.

### Daily check in a recipe repository

`pnpm recipe:health-kit <repository>` copies `recipe:test` into a recipe repository as one
file, with a daily GitHub workflow around it. The sources are in `scripts/recipe-health/`.

- By default the workflow checks every web-enabled recipe through the nightly web gateway
  (`--gateway="$MANGAVERSE_GATEWAY_URL"`, defaulting to `nightly`, with `--image` to run
  `search`, `detail`, `chapters`, `pages` and download one page image — ~5 requests per source).
  Desktop-only repositories can set the `MANGAVERSE_GATEWAY_URL` repository variable to `direct`,
  or opt out individual recipes in `source-health.json` with `"gateway": false`.
- Gateway checks need a dedicated invited test account stored as the `MANGAVERSE_GATEWAY_SIGNIN`
  Actions secret (`{"url","anonKey","email","password"}`), or a short-lived bearer token in
  `MANGAVERSE_GATEWAY_TOKEN`. Only the check step receives gateway credentials, and only the
  reporting step receives `github.token`.
- Two failed runs in a row open one issue, assigned to the repository owner. A failure that
  changes, and every seventh day of the same failure, adds a comment. A pass closes the issue.
- Exit 1 (recipe problem or gateway policy refusal) and exit 2 (site unreachable or blocked) have
  different titles and texts. Closing the issue as not planned mutes that kind of failure for that
  source until it is reopened.
- The search text is `one`. A repository can set per-recipe options in `source-health.json`:
  `{ "demo.recipe.json": { "query": "a title", "gateway": false, "gatewayVersion": "1.0.0", "gatewayDigest": "<sha256>" } }`.
  Use `query` when the default finds nothing or finds a title whose chapters are paid, which reads
  as "pages: no results found".
- Issues and logs hold operation names, HTTP statuses, error codes and field names only.
- If the test command itself fails, or the gateway returns an auth/budget/infrastructure error
  (`gateway.unauthenticated`, `gateway.budget_reached`, etc.), the workflow run fails and no
  source issue is opened.
- `source-health.mjs report ... --dry-run` prints planned issue actions without writing to GitHub
  or updating `state.json`.
- One source gets 15 minutes and all sources together 70. A source left over is not tested, its
  issue stays as it is and the workflow run fails. Another source is first every day.
- GitHub stops scheduled workflows after 60 days without a commit. After 45 days the check
  opens a reminder issue, because restarting the schedule needs a permission it does not have.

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
- `fixtures/browse/recipe.json` — a v2 browse fixture declaring
  `browseLatest`/`browsePopular` with explicit `sections` and recorded
  `latest.json`, `latest-page2.json` and `popular.json` bodies (including a
  duplicate stable id for dedupe). It covers schema validation, engine
  paging/dedupe/language modes, host grant denial and gateway plan compilation
  without touching the migrated MangaDex example or its pinned digest.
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
  language modes, paged chapter feeds and safe budgets. **Mapping-layer grammar
  (proposal §A.5 T2, S9 follow-up)** landed in v2 only: `firstWhere`/`sortBy`
  relationship selection, `path-segment`/`split`/`replace`/`base64`/`base64-decode`
  transforms with descriptors and bounded caps, and the extended CSS subset
  (`:not`, `:nth-child`, `+`/`~`, `:contains`, `:has`) with shared node/text
  budgets. **Browse latest/popular (the remaining S9 section slice)** landed
  too: explicit v2 `browseLatest`/`browsePopular` operations, optional
  `sections` declarations, capability/RPC/host/gateway plan plumbing and
  Discover consumption. V1 documents reject every new construct typed as
  `extensions.recipe.invalid` and keep byte-identical behavior and digests.
  **Multi-step request plans (`steps`) landed in v2** with ordered per-step
  plans, bounded `${stepN.body.x}` typed parameter refs, pre-I/O per-step host
  grant validation, shared job budgets, typed abort semantics, extended rc2
  continuation step/output binding and desktop/web/gateway surface rules above;
  the v2 literal `replace` transform completes the S9 grammar deferral list
  (descriptor `{name:"replace", pattern, replacement}`, all non-overlapping
  occurrences in one pass, no regex or `$` expansion), leaving single-step
  recipes and digests unchanged and the S9 deferral list empty. `ProviderDetails`
  original/available/translated language typing and metadata/cover relationship
  ordering beyond mapping are also follow-ups, and bundled-MangaDex retirement
  stays blocked until the relationship/browse parity work lands.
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
  so the adapter must split the first path segment. The v2 `path-segment`
  descriptor (`{ "name": "path-segment", "index": 1 }`) now expresses that
  extraction; the MangaUpdates example deliberately stays v1 as the frozen
  parity baseline in this slice.
- Anti-bot pages, login and rate limiting belong to the transport/gate, not the
  engine.
