# Source qualification - S2

Status: desk research complete (2026-12-12). Live proofs are pending owner permission. This ledger is
what S2 exits with and what S17, S9 and P8 consume. It approves no source for shipping and records no
legal conclusion.

S2's exit test is a named evidence date, permission status, desktop/web status, language semantics,
blockers, an effort class and a next owner for every candidate. The candidate list is the Astra census
(S2 plus Appendix A) with one addition researched here: GlobalComix.

## Scope and method

- Work is desk research: public documentation, public landing pages and public OSS integrations. No
  page bytes, tokens, cookies or credentials were fetched. One public Pepper&Carrot episode page per
  language was read to confirm its page-list structure; no chapter body or image was downloaded. No
  request circumvented a restriction. No fixture data comes from a real site.
- Local inspection is the repository at `fa9563d0` plus the current worktree.
- OSS integrations are compatibility landmarks, not authorization and not proof that a live host still
  accepts a request. They are moving references; the commits below are frozen for this ledger.

| Reference  | Commit                                     | Date       |
| ---------- | ------------------------------------------ | ---------- |
| keiyoushi  | `755aba3059995425eeab7353ea83990c944e5032` | 2026-12-12 |
| gallery-dl | `ba971ee32512958dc577c859c48f58261ea07997` | 2026-12-04 |

### Evidence labels

- **V** verified here on 2026-12-12 by fetching the cited public page or OSS file.
- **A** taken from the Astra proposal (`.git/workit/notes/astra-proposal-extensions-account.md`) and not
  independently re-verified.
- **M** inspected in this repository.
- **P** planning estimate, not measured.

### Vocabulary

- **Permission** - `clear` (an explicit license covers this use), `none-found` (no documented permission;
  treated as not permitted), `denied`.
- **Fit** - `now` (v1 recipe or the bundled code provider), `S9` (grammar v2), `S14a` (GET-only gateway),
  `S14b` (desktop transport v2), `S14c` (image format gate), `none`.
- **Effort** - `S` 0.5-1 day, `M` 1-2 days, `L` 2-4 days plus a gating slice, `XL` 5+ days or a new
  runtime. These are adapter estimates after the named gating slice, consistent with S17's 1-2 days per
  straightforward adapter.

### What this does not establish

No permission is granted by this document. Declared catalog languages are not verified per-title
coverage; an interface language is not translated content. No endpoint in this document is a promise
that a host accepts a request. No signing, protobuf or AES work was performed.

## The current contract decides most answers

The v1 recipe surface is small, and it is why several "technically interesting" sources fail before any
site question is asked.

| Constraint             | Current source of truth                                                                        | Consequence                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Operations             | `search`, `detail`, `chapters`, `pages` (v2: explicit `browseLatest`/`browsePopular` sections) | Latest/popular require explicit v2 browse operations/sections, never a generic-search fallback |
| Response formats       | `json`, `html` only                                                                            | Pepper&Carrot RSS (XML) is not expressible                                                     |
| Methods                | GET only                                                                                       | MangaPark, Kagane and Kagane's token chain are blocked                                         |
| Request headers        | `accept`, `accept-language`, `user-agent` only                                                 | GlobalComix `x-gc-*` headers are blocked                                                       |
| Items per operation    | 250                                                                                            | WEBTOON's `pageSize=99999` is impossible                                                       |
| Response body          | 2 MiB                                                                                          | Large single-shot chapter lists need paging                                                    |
| Chapter fields         | `chapterId`, `title`, `index`, `publishedAt`                                                   | No language or release identity; S8/S9 required                                                |
| Relationships          | No predicate or sort                                                                           | MangaDex cover/author selection needs S9                                                       |
| State, tokens, cookies | Not in the recipe contract                                                                     | Kagane, MANGA Plus, MANGA MILLION, MangaFire fail                                              |
| POST / GraphQL         | Not in v1                                                                                      | MangaPark fails until S14b                                                                     |
| Domains                | Fixed per recipe, no runtime discovery                                                         | Kagane's mirror hub fails T0                                                                   |
| Steps per operation    | One                                                                                            | Kagane's integrity -> book -> page chain fails                                                 |

M (repo): `packages/extensions-sdk/src/recipe/constants.ts`, `packages/extensions-sdk/src/recipe/examples/mangadex.recipe.json`.

## Ranked summary

Order is qualification order, not a promise that each source ships. `D`/`W` name the gating slice or
`now`; a dash means not available.

| #   | Source        | Acquisition class        | Langs (declared) | D         | W    | Permission | Effort | Decision                  |
| --- | ------------- | ------------------------ | ---------------- | --------- | ---- | ---------- | ------ | ------------------------- |
| 1   | MangaDex      | official REST API        | 61               | now / S9  | S14a | none-found | S      | qualified baseline        |
| 2   | Pepper&Carrot | static HTML (+ RSS/XML)  | 70 prefixes      | now / S9  | S14a | clear      | S      | qualify, attribution owed |
| 3   | MangaPark     | GraphQL POST             | per chapter      | S14b      | -    | none-found | M      | conditional on S14b       |
| 4   | GlobalComix   | JSON GET + fixed headers | 37               | S14b      | -    | none-found | M      | conditional, D only       |
| 5   | WEBTOON       | HTML + mobile JSON       | 7                | hold      | -    | none-found | L      | hold, age-gate blocker    |
| 6   | Kagane        | JSON + token chain       | 18               | S14b+S14c | -    | none-found | L      | conditional, likely stop  |
| 7   | MANGA Plus    | protobuf + XOR + session | 9                | S15c      | -    | none-found | XL     | held for S15c             |
| -   | MangaFire     | signed JSON + WAF        | 7                | stop      | -    | none-found | -      | stopped                   |
| -   | MANGA MILLION | protobuf + token + AES   | 14               | skip      | -    | none-found | -      | skipped, sunset 2027      |

Two English-only sources are controls, not five-source entries: MangaPill (HTML, `S`) and Atsumaru
(JSON + HEAD, `S`).

## Candidates

### 1. MangaDex

- **Identity and evidence.** `mangadex.org`; `api.mangadex.org`. V: `api.mangadex.org/docs/2-limitations/`
  (2026-12-12) requires a real `User-Agent`, forbids `Via`, sends no CORS headers to other sites, requires
  third parties to proxy API and image requests, and enforces about 5 requests/s per IP. V: the Keiyoushi
  MangaDex descriptor declares 61 concrete language codes plus an `all` pseudo-source. M: the bundled
  provider performs search, latest/popular, detail, feed and at-home pages; the v1 recipe example does
  search, detail, feed and pages.
- **Permission.** `none-found`. The API documents usage conditions, not a content-relay license. Desktop
  fetches originate from the user; the gateway is the owner's infrastructure and needs legal review.
- **Language semantics.** `translatedLanguage` is BCP-47-like (`zh-Hans`, `zh-Hant`, `es-419`, `pt-BR`).
  Each upload has a global chapter UUID; the same chapter number in several languages is several
  releases. Original language and available translations live on the manga. Cover/author/artist are
  typed relationships, not array positions.
- **Acquisition.** Official public REST (GET JSON) plus a temporary at-home image host.
- **Host tools.** T0 origin grants including `*.mangadex.network`; T2 relationship predicate
  (`firstWhere`), repeated query values, offset paging and an expiring page locator; T3 RPC; T4a for W,
  T4b for D. No T5.
- **Platform fit.** D now as bundled code; a v1 recipe covers the basic chain. W after S14a plus owner
  clearance and a real gateway proof. Parity with the code provider needs S9 (language selection,
  latest/popular, relationships, all-language behavior).
- **Blockers.** Relay permission; expiring at-home hosts; language-aware release identity (S8/S9); shared
  gateway budget against a 5 req/s per-IP ceiling; anti-bot clearance on desktop is declared/detected in
  slice 1 and the embedded-browser solver plus sealed cookie/UA retry backend is shipped in slice 2, while
  web stays honestly unavailable if challenged (its unavailable UI wiring is next).
- **Next.** Owner/legal: gateway clearance. Content: S9 fixture from the local feed and at-home payloads.
  Runtime: S15 parity baseline; optional desktop helper integration is shipped (slice 3a); web unavailable
  presentation (slice 3b) remains next.

### 2. Pepper&Carrot

- **Identity and evidence.** `peppercarrot.com`, David Revoy. V (2026-12-12): the About page states the
  webcomics, translations and artworks are CC BY 4.0 unless noted, with attribution. V: the language menu
  lists 70 languages. V: the episode index links `/<lang>/webcomic/ep39_The-Tavern.html`; the RSS feed
  lists the newest item as Episode 39 with a stable `guid`/`link`, `<language>` and `ttl 86400`. V: the
  French episode page
  loads `0_sources/ep39_The-Tavern/low-res/fr_..._E39P00..P12.jpg`, while English uses `en_...`; the same
  episode slug is used across language prefixes where the episode is translated (coverage varies; see below). This is the only permission-clear source in the set.
- **Permission.** `clear` (CC BY 4.0). Attribution and a link are owed; the licence does not require
  asking, but a courtesy confirmation to the creator is cheap and reduces ambiguity.
- **Language semantics.** 70 site prefixes, coverage per episode varies (some 0%). Prefixes are site
  codes, not BCP-47 (`cn`, `br`, `gb`, `kr`, `ja`, ...), so an alias map is required. The episode number
  and slug (`ep39_The-Tavern`) are shared across languages where a translation exists; the language selects that translated page set
  with stable page numbers (`P00`..). Original language is English.
- **Acquisition.** Static HTML GET, optional RSS/XML.
- **Host tools.** T2 CSS selection and the alias map; T4a GET; no tokens, cookies or headers. XML is not a
  supported response format, so the recipe must read the HTML index/episode pages or v2 must add XML.
- **Platform fit.** D now (v1 GET recipe on desktop); W after S14a. Best GET-only web candidate: static files, no auth, no state, no
  custom headers. No search and no pagination (all episodes on one index).
- **Blockers.** Attribution surface (design); 70-code alias map; RSS is XML and therefore out of contract;
  no search. CC BY covers the works, not the Pepper&Carrot name as a trademark.
- **Next.** Owner: courtesy note and attribution wording. Content: S9 HTML fixture and alias map.
  Design: attribution surface. Effort S.

### 3. MangaPark

- **Identity and evidence.** `mangapark.net` in the current extractor; the same extractor still lists
  `.com`, `.net`, `.org`, `.me`, `.io`, `.to` and `mpark.to`. V (gallery-dl 2026-12-04): a single
  `POST /apo/` body `{query, variables, operationName}`; named documents `Get_comicNode`,
  `Get_comicChapterList`, `Get_chapterNode`, `get_content_source_chapterList`; chapters carry `lang`,
  `srcTitle`, `sourceId`; pages are `imageFile.urlList`. A: `mangapark.cc` and "seven languages".
- **Permission.** `none-found`. Aggregator exposure is high; no default gateway allowance.
- **Language semantics.** `lang` is per chapter and per scanlation source; the same chapter number can
  appear several times by source and language. There is no publisher catalog language list; Astra's
  seven-language count is unverified. Chapter `id` is global, but a release is the triple
  (chapter id, language, source).
- **Acquisition.** GraphQL POST with pinned named documents. No signing and no special image Referer in
  the public extractor.
- **Host tools.** T0 POST route grant; T2 typed variables; T4b desktop GraphQL pinning with document
  digest and no POST-carrying redirects. D only: S14a forbids POST, cookies and extension headers.
- **Platform fit.** D after S14b. W no. Search is not proven by the extractor; detail and chapters are.
  The chapter list is one shot with no offset, so completeness needs the global budget and a cap.
- **Blockers.** Verified domain drift (`.cc` in the audit, `.net` today) means a domain change is a
  review, not an automatic host swap; search unproven; aggregator rights; single-shot list.
- **Next.** Owner/legal. Content: synthetic GraphQL replay for POST/identity; authorized check of search
  and a two-language title. Effort M.

### 4. GlobalComix (additional candidate)

- **Identity and evidence.** `globalcomix.com`; API `api.globalcomix.com/v1`. V (2026-12-12): the
  Keiyoushi descriptor declares 37 languages and labels its codes "used for translations"; the module
  calls `/v1/comics?lang_id[]=&p=&sort=&q=`, `/v1/read/{slug}` and `/v1/readV2/{chapterKey}`, at 3 req/s,
  with fixed `x-gc-client: <public client id>` and `x-gc-identmode: cookie` headers. It also models locked
  chapters (`LOCK_SYMBOL`, a "show locked chapters" preference).
- **Why this one.** It is the only additional candidate with a versioned JSON API, GET-only, no signing,
  no WAF, no WebView and a content-language filter. The rejected alternatives are in the stop register.
- **Permission.** `none-found`. Commercial platform; the public client id is not a license. Some chapters
  are paid or locked, so a list is not a readable source.
- **Language semantics.** 37 site codes with an extension-side mapping (`sq`->`al`, `pt-BR`->`br`,
  `zh-Hans`->`cn`, `ja`->`jp`, ...); `lang_id[]` filters content language. Actual translated coverage is
  unverified and likely sparse; the 37 are declared, not proven.
- **Acquisition.** JSON GET plus two fixed `x-gc-*` headers.
- **Host tools.** T0 named header grant (no wildcard `x-*`); T4b only, because S14a forbids extension
  headers; T2 repeated query values and page paging. D only.
- **Platform fit.** D after S14b. W no. Locked chapters must yield an honest unavailable result, never an
  entitlement workaround.
- **Blockers.** Hardcoded client id, locked/paid chapters, unverified translation coverage, no relay
  permission.
- **Next.** Owner: API/partner terms. Content: synthetic JSON fixture for `lang_id[]` and `p`. Effort M.

### 5. WEBTOON

- **Identity and evidence.** `webtoons.com`; seven locale sources `en, id, th, es, fr, zh-Hant, de`, all
  on one host. V (2026-12-12): the module sets cookies `ageGatePass=true` and `locale=<lang>`; reads
  `m.webtoons.com/api/v1/.../episodes?pageSize=99999&readingLanguageCode=<lang>`; parses the reader from
  `div#_imageList > img[data-url]`; skips mini/bonus episodes by an empty field. A: about 1 req/s.
- **Permission.** `none-found`. Official publisher, no public relay API, regional and age restrictions.
- **Language semantics.** One source instance per locale; series and episode identity are per locale, not
  a shared canonical id across translations. Episode number plus season is the local key.
- **Acquisition.** HTML plus an unofficial mobile JSON endpoint, with cookie state.
- **Host tools.** T4b cookie jar, derived context and bounded page size; T0 state policy. D only.
- **Platform fit.** D only, and only if an authorized state-free path exists. W no.
- **Blockers.** The proven path manufactures `ageGatePass=true`, which the project forbids: never
  fabricate an age or consent assertion. `pageSize=99999` exceeds the 250-item cap. Locale and age drift
  is medium-high.
- **Next.** Owner: ask WEBTOON for documented read-only access to accessible catalogs. Content: test
  whether a cookie-free catalog path works and exclude age-gated titles. Do not ship the forged-cookie
  path. Effort L or blocked.

### 6. Kagane

- **Identity and evidence.** `kagane.moe` (mirrors `.cx`, `.net`); 18 language sources. V (2026-12-12):
  `api/v2`, 3 req/s, `fetchBaseUrls` scrapes a hub page (1.2 MB) for mirrors; the image host 404s without
  the site `Origin`; `GET /api/integrity` returns `{token, exp}`; `POST /api/v2/books/{chapterId}` with
  `x-integrity-token` returns a per-book `accessToken`, `cacheUrl` and page manifest; pages come from
  `/api/v2/books/page/{original|datasaver}/{uuid}.{ext ?: "jxl"}?token=`; a rejected token is refreshed
  after a one-minute guard and the token is scoped to one book.
- **Permission.** `none-found`; high rights and access risk.
- **Language semantics.** 18 declared languages; per-series availability; chapter id is a 36-character
  suffix; the book token is per chapter, not per language.
- **Acquisition.** JSON plus an integrity token, a per-book token and an origin-bound image host.
- **Host tools.** T4b token slots and least-revealing derived Origin/referer; S14c image gate; T0 fixed
  origin grants. D only.
- **Platform fit.** D conditional on S14b and S14c. W no.
- **Blockers.** Runtime mirror discovery cannot be frozen as a digest-bound origin grant; the token chain
  is three steps; images are origin-bound; default JXL.
- **Next.** Owner: ask Kagane for sanctioned API and format documentation. Media: answer the JXL question
  below. Effort L; stop if the format gate fails.

### 7. MANGA Plus

- **Identity and evidence.** `mangaplus.shueisha.co.jp`; `jumpg-webapi.tokyo-cdn.com/api`; nine languages
  `en, es, fr, id, pt-BR, ru, th, vi, de`. V (2026-12-12): protobuf responses, a random UUID sent as
  `SESSION-TOKEN`, `title_list/all_v3` and `rankingV2`, `title_detailV3`, `manga_viewer_v3`, a
  `viewToken`, per-page `encryptionKey` appended to the image URL as a fragment and an `XorInterceptor`.
  A: mobile variants, registered device/session and protected viewer headers.
- **Permission.** `none-found`; very high publisher and protected-viewer risk.
- **Language semantics.** `title_id` plus a language enum; `title.language` is filtered per source; the
  same title exists as per-language entries. Viewer requests carry the language code.
- **Acquisition.** Official web API plus protobuf plus XOR-protected images plus a session token.
- **Host tools.** T5b (S15c sandbox) only; a separate ADR, independent security review and 12-25+ days.
  T5a signing does not apply.
- **Platform fit.** D only under a sandbox; W no. Outside the five-source count.
- **Next.** Owner: ask Shueisha for a documented licensed integration. Otherwise hold. Do not add it to
  S17. Effort XL, excluded.

## MANGA MILLION: probe result

The half-day probe is done and the answer is **skip**. Evidence, not guesswork:

- V (2026-08-06 press release): free, no registration, browser-based, about 400 titles, one million
  pages, 100+ languages, worldwide except a limited Japanese catalog, planned until the end of December 2027.
- V (2026-10-10 interview): "tentatively ... through the end of December, 2027"; Shueisha is arranging
  for the titles to remain readable afterwards, without naming a platform.
- V (Keiyoushi `MangaMillion.kt`, 2026-12-12): `POST /api/register?service_language=` returns a protobuf
  token; every API call carries `Access-Token`; a 403 triggers one re-registration; endpoints include
  `/manga_list`, `/search`, `/title_detail`, `/chapter_list` and `/viewer`; `translated_language` and
  `original_title_id` are separate; the viewer returns `imageUrl#key:iv`, so page assets are AES-CBC
  encrypted. The module supports 14 service languages.
- V (Keiyoushi descriptor): 14 language source entries.

That is the complete technical picture: protobuf, a registration token and AES-protected pages, all
public in an OSS integration. It is exactly what recipes cannot express and what T5b would have to host.
No public API documentation or permission was found.

- **Decision.** Skip. Spend no runtime, no codec, no AES module and no future slot. A blocked probe has a
  documented fallback, not a guessed endpoint.
- **Fallback.** If Shueisha moves the catalog to MANGA Plus or licenses it to a local publisher, that is a
  new source with a new qualification; the likely successor is the MANGA Plus path, which is itself
  held for S15c. Nothing in MANGA MILLION is durable enough to reuse before 2027-12.
- **Reopen condition.** An authorized successor with a documented API and durable reuse.

## MangaFire: signing decision input

The question "could a signing hook unblock MangaFire?" is answered by public code, and the answer is no.

- V (2026-12-12): `MangaFire.kt` installs `VrfSigner` and `ChallengeSolverInterceptor`, uses 2 req/s and
  exposes a preference literally titled "Automatically solve shape-selecting captcha".
- V `VrfSigner.kt`: three hardcoded base64 tables, keys and IVs are applied in sequence to the sorted
  query string and appended as `vrf`. The algorithm is fully recoverable; "can we compute the signature?"
  was never the blocker.
- V `ChallengeSolverInterceptor.kt`: a bundled `solver.html` runs in a WebView, obtains a `waf_pass`
  clearance cookie and adds client-hint headers.
- A: the site was rewritten in July 2026; maintainers patch changes by hand.

Decision input for the owner:

1. Under the 2026-12-20 D7 rule, desktop clearance is allowed for personal use, but it does not reopen
   MangaFire's signing tables as a recipe: the site was rewritten in July 2026 and the signing protocol
   remains unsuited to recipes (and web never solves clearance). Keep MangaFire stopped unless a
   sanctioned, documented protocol or specific owner decision reopens it.
2. T5a would cost 3-5 discovery days, ship a privileged signing ABI and still gain zero usable sources.
   It creates permanent anti-bot and abuse exposure for a site that already refuses the client.
3. Keep S15b reserved and unbuilt. Reopen only for a sanctioned, documented protocol where signing is the
   only remaining step. MangaFire remains **stopped** on both platforms.

## Kagane: the JXL question

S2 records what the source actually exposes; it does not add a decoder.

- V: the extension requests `/api/v2/books/page/original/...` or `/datasaver/...` and defaults the file
  extension to `.jxl` when the page payload omits one. It never requests AVIF or WebP and performs no
  content negotiation.
- V: the `datasaver` variant exists as a separate path. Whether it returns a natively decodable format is
  **unverified**, and it is the cheapest thing to test.
- M: the desktop page store recognizes AVIF and a specific `ftypavif` signature; no JXL path was found.
  A MIME string is not decode proof.

Questions S14c must answer with measured pixels, not headers:

1. Does `original` ever return JPEG/PNG/WebP/AVIF for real pages, or only JXL?
2. Does `datasaver` return a different, natively decodable format without changing reading identity?
3. Do packaged Electron and target browsers decode the bytes, including resize, offline reopen and
   low-memory mode?

If only JXL decodes nowhere, Kagane is unavailable on that target; do not ship a decoder for one
conditional source. Kagane is already conditional on S14b and on fixed origins, so the JXL gate is the
third independent stop.

## Synthetic fixture plan for contract v2

Fixtures are invented, minimized data. They preserve IDs, counts, ordering and relationships, never page
images, cookies, tokens, signed URLs or site text. A fixture proves a **shape**, not a source.

| #   | Reference                    | What it must prove                                                                                                                                                                                                                                         | Consumers           |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | MangaDex JSON                | `firstWhere` over `relationships[]` by type (cover, author, artist); reordered and missing cover; repeated `translatedLanguage[]`/`contentRating[]`; offset+total paging; expiring base URL + hash context; same number, different language = two releases | S8, S9, S15         |
| 2   | MangaPark JSON               | GraphQL envelope `{query, variables, operationName}`, pinned named docs, `data.<op>` wrapper, `lang`/`srcTitle`/`sourceId` identity, single-shot chapter list, `imageFile.urlList`                                                                         | S9 (planning), S14b |
| 3   | WEBTOON JSON + HTML          | Per-locale series/episode identity, `readingLanguageCode`, special-episode filtering, a page size above the 250 cap failing typed, `#_imageList > img[data-url]`                                                                                           | S9, S14b            |
| 4   | Pepper&Carrot HTML           | Static GET chain, 70-code alias map, shared episode slug with per-language page sets, stable `P00` numbering, attribution field, XML rejected as an unsupported format                                                                                     | S9, S14a            |
| 5   | GlobalComix JSON             | `lang_id[]` repeated values, `p` paging, locked-chapter marker yielding unavailable, two fixed `x-gc-*` headers rejected without a grant                                                                                                                   | S9, S14b            |
| 6   | MangaPill HTML               | Load-more/next selector, end-of-list, brittle nested selectors, `picture img` pages, no language field                                                                                                                                                     | S9                  |
| 7   | Kagane JSON                  | Integrity token -> per-book token -> page token, TTL expiry, one safe renewal, per-book scope, origin-bound image, mirror list rejected by T0                                                                                                              | S14b, S14c          |
| 8   | MANGA MILLION protobuf + AES | Negative: protobuf is not JSON, a token exchange is not a step, AES bytes are not an image; typed rejection, no parser added                                                                                                                               | S9, S14b            |
| 9   | MANGA Plus protobuf + XOR    | Negative: session token, view token and XOR key cannot be expressed; typed rejection                                                                                                                                                                       | S9, S15c            |
| 10  | MangaFire signature + WAF    | Negative: `vrf` signing tables are unsuited to recipes; a typed clearance declaration detects the challenge and web stays honestly unavailable, never a solver fixture                                                                                     | S9, policy          |
| 11  | Edge suite                   | 429 + `Retry-After`, no-progress cursor, repeated cursor, oversized body, malformed tags, partial network failure, abort, duplicate pages                                                                                                                  | S7, S9, S14a, S14b  |

The four contract-critical classes map to rows 1 (JSON relationship predicates), 2/3/6 (HTML load-more
and GraphQL pagination), 7 (token-exchange steps) and 1/2/3/4 (multi-language chapter identity). Rows
8-10 exist so v2 fails closed on the protocols it deliberately excludes.

Rules:

- No fixture may contain a real token, cookie, signed query string, page image or chapter body.
- Identity fields are stable, opaque and obviously synthetic (`md-ch-0001`, `ep00_synthetic`).
- Every negative fixture asserts a typed error code, not an empty list.
- A fixture enters `K/recipe/fixtures` only with the schema, the engine test and a named consumer.

## Qualification order (recap)

1. MangaDex - the only source with a public API and a bundled baseline; freeze proof 1.
2. Pepper&Carrot - permission-clear static HTML; the only source provable today; freeze proof 2.
3. MangaPark - GraphQL POST and per-source/language identity; the POST proof, gated on S14b.
4. GlobalComix - GET JSON with fixed headers and locked chapters; D-only after S14b and permission.
5. WEBTOON - official catalogs, but the proven path forges age state; hold pending a state-free route.
6. Kagane - token chain, dynamic origins and JXL; three independent gates.
7. MANGA Plus - protected viewer; sandbox only, outside S17.

Controls: MangaPill (HTML) and Atsumaru (JSON + HEAD). Skipped: MANGA MILLION. Stopped: MangaFire.

## P8: the real proofs before freezing v2

P8 needs **two** real proofs, with a third for the POST branch:

1. **MangaDex** (mandatory). Proves the JSON half: relationship predicates, repeated values, offset
   paging, an expiring page locator and multi-language release identity. It is also the S15 parity
   baseline, so the proof is not extra work.
2. **Pepper&Carrot** (mandatory). Proves the HTML half: static GET, per-language pages, a shared episode
   id with translated page sets, attribution, and one permission-clear source on both platforms. It is
   the only candidate that can be proven without a permission negotiation, which de-risks the freeze.
3. **MangaPark** (third, for POST). Proves the GraphQL envelope and source/language identity. S9 may plan
   POST against its synthetic replay, but P8 must not claim POST is proven until MangaPark is authorized.
   If S14b lands before the freeze, include it; otherwise freeze v2 with POST marked provisional and gate
   the capability until the real proof exists.

Do not freeze on Kagane (token chain), MANGA Plus (sandbox), MangaFire (WAF) or WEBTOON (forged state).
A green suite built only on those would prove the interpreter, not a source.

## Stop and skip register

| Source                                                             | Status                   | Reason                                                                                         | Reopen when                                                       |
| ------------------------------------------------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| MANGA MILLION                                                      | skipped                  | Planned sunset 2027-12-31; protobuf + registration token + AES pages; no permission            | An authorized successor with durable reuse                        |
| MangaFire                                                          | stopped                  | Hardcoded signing tables plus a WebView WAF/CAPTCHA; signing tables remain unsuited to recipes | Reopen under the 2026-12-20 clearance pathway or a documented API |
| MANGA Plus                                                         | held                     | Protected viewer, protobuf, XOR images, session token; S15c sandbox only                       | Licensed documented integration                                   |
| WEBTOON (current path)                                             | stopped                  | Fabricates `ageGatePass=true`; unbounded `pageSize`; no relay permission                       | A state-free authorized catalog                                   |
| Kagane                                                             | conditional, likely stop | Mirror discovery, token chain, origin-bound images, JXL; no permission                         | Fixed documented origins + native format                          |
| Toonsutra                                                          | rejected as the addition | Guest-token API with a WebView session bridge; not a plain GET recipe                          | Never under the recipe lane                                       |
| MangaToon                                                          | rejected as the addition | Hardcoded MD5 `SIGN_KEY` and HTML mix; signing-adjacent and fragile                            | Documented API only                                               |
| Webcomics                                                          | rejected as the addition | POST endpoints plus a localStorage login token                                                 | Documented API only                                               |
| Comick/Comix, Bato, Asura, Flame, WeebCentral, KunManga, Harimanga | excluded                 | Astra: reported subpoena/enforcement targets and seized or dead networks                       | Independent status change and owner decision                      |
| MangaPill / Atsumaru                                               | controls only            | English-only; aggregator exposure; prove HTML/JSON contract shapes                             | Not five-source entries                                           |

## Owner decisions

1. Approve Pepper&Carrot as a real source and pick the attribution surface (design input).
2. Authorize the MangaDex gateway legal review and the desktop recipe; MangaDex is the only candidate with
   both a public API and a bundled baseline.
3. Choose the permission track: GlobalComix (commercial, GET + headers), WEBTOON (publisher, needs a
   state-free path), or the Astra reserve track of independent publishers. None is cleared.
4. Confirm the MANGA MILLION skip and that no future codec slot is reserved.
5. Confirm the MangaFire stop under D7: signing tables remain unsuited to recipes; desktop clearance may be
   allowed generally but does not reopen this source or require T5a, and web never solves clearance.
6. Confirm Kagane's triple gate (S14b, S14c, fixed origins) and accept a stop if any fails.
7. Confirm MANGA Plus stays outside S17 pending S15c.
8. Decide whether v2 adds XML, or Pepper&Carrot stays HTML-only. HTML-only is the smaller contract.

## Sources

- Astra proposal: `.git/workit/notes/astra-proposal-extensions-account.md` - S2, the S2/S9/S14/S17
  amendments and Appendix A (A.1-A.7).
- MangaDex limitations: <https://api.mangadex.org/docs/2-limitations/> (V, 2026-12-12).
- Keiyoushi `extensions-source` at
  `755aba3059995425eeab7353ea83990c944e5032`: MangaDex, WEBTOON, MangaPark (via gallery-dl), Kagane,
  MangaFire, `VrfSigner.kt`, `ChallengeSolverInterceptor.kt`, MANGA Plus, MANGA MILLION, Atsumaru,
  MangaPill, GlobalComix (V, 2026-12-12).
- gallery-dl at `ba971ee32512958dc577c859c48f58261ea07997`: `gallery_dl/extractor/mangapark.py` (V,
  2026-12-04).
- MANGA MILLION press release, 2026-08-06: <https://prtimes.jp/main/html/rd/p/000000921.000011454.html>
  (V).
- MANGA MILLION interview, 2026-10-10:
  <https://finalweapon.net/2026/10/10/interview-manga-plus-editor-in-chief-shuhei-hosono-on-manga-million-launch>
  (V).
- Pepper&Carrot: <https://www.peppercarrot.com/> (language list), `/en/about/index.html` (license),
  `/en/webcomic/ep39_The-Tavern.html` and `/fr/webcomic/ep39_The-Tavern.html` (pages),
  `/en/rss/peppercarrot.xml` (feed) (V, 2026-12-12).
- Local: `packages/extensions-sdk/src/recipe/constants.ts`, `.../examples/mangadex.recipe.json`,
  `packages/extensions/src/mangadex/` (M).
