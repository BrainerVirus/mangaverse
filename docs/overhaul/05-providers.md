# 5. Providers - spec

## Problem

Third-party providers cannot run. Installing stores only a manifest, and MangaDex is compiled in.
Manifests declare coarse permissions and no domains. The contract is a method-bearing object, so nothing
declarative exists. MangaDex API calls and manifest checks use raw `fetch`, and a design-system fallback
loads provider images directly.

## Decisions

| #   | Decision                                                                                             | Why                                                                |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| P1  | One injected transport carries every provider request, covers and pages included.                    | Providers then run unchanged on Electron and web.                  |
| P2  | Official API where one exists and is free, otherwise scraping, through one SDK.                      | Owner's model; official APIs are more stable and respectful.       |
| P3  | Recipes: URLs, parameters, pagination and selectors as validated data, run by one SDK engine.        | A recipe cannot run arbitrary code.                                |
| P4  | Manifests declare domains, shown before install; requests elsewhere are blocked.                     | Users see what a provider can reach, and the limit is enforceable. |
| P5  | Rate limits apply per provider on each device, and 429s and `Retry-After` are honored.               | Sources stay usable and users stay unblocked.                      |
| P6  | The core bundles official-API providers only. Scrapers are user-installed from a separate source.    | Keeps the core app clean, as `AGENTS.md` requires.                 |
| P7  | MangaDex stays code first, then moves to the shared contract through the transport.                  | It is the working reference while recipes are proven.              |
| P8  | Recipe format is proven against two or three real sources before it is frozen, with a version field. | Real sites decide the format, and old recipes must keep working.   |

### Recipe safety

Recipes are untrusted input. They use CSS selectors and a small set of named transforms, with no arbitrary
regular expressions unless run by a linear-time engine. Parsing has size, depth and time limits and runs off
the UI thread. Declared domains must be public hostnames, not IPs or wildcards above a registrable domain.
Recipe URLs can only substitute validated parameters. Network rules are enforced by the transport (spec 4).

Code providers in a sandboxed process are a later option, used only if recipes hit real limits.

## Behavior

- Given any provider request, When it runs, Then it goes through the transport; a check fails on raw `fetch` in providers.
- Given a request outside declared domains, When sent, Then it is blocked and logged.
- Given a recipe with a slow or oversized selector, or a huge response, When it runs, Then limits stop it and the UI stays responsive.
- Given a recipe redirected or resolved to a private address or an undeclared domain, When fetched, Then it is refused.
- Given a recipe URL, When installing, Then source, version, domains, languages and content flags show and confirmation is required.
- Given an invalid recipe, When installing, Then it is rejected with a clear reason.
- Given an installed recipe, When a user searches, opens a title and reads, Then the same flows work as MangaDex.
- Given a site layout change, When parsing fails validation, Then the provider is marked unavailable and bad results are not saved.
- Given a broken provider, When it fails, Then its error is isolated, others keep working, and it can be disabled.
- Given a 429 with `Retry-After`, When more requests are queued, Then the site is not called until that time.
- Given several providers, When one is slow, Then the others are unaffected.
- Given an anti-bot challenge, When a site returns one, Then the provider declares the challenge signals: the request client returns typed `extensions.sdk.request.clearance_required` instead of `http_error` or a false success, `429` parking keeps priority, and nothing retries automatically. Desktop may solve it once per declared domain (embedded browser window or optional user-configured helper) and retry once; web reports honest typed unavailable and never fakes clearance.
- Given a provider update, When one exists, Then the user reviews changed domains before accepting.
- Given a scheduled live check, When MangaDex breaks, Then it fails without blocking PR CI.

## Out of scope

Bundled scrapers, a hosted public registry service, and provider login flows. Distribution is static:
public family recipe repos with static registry pages and one-click install links (owner decision
2026-12-20).

The owner's 2026-12-20 decision for this personal, local-first project lifts the earlier blanket ban on
anti-bot workarounds and user-agent customization. Sources may declare the clearance they need; the desktop
transport may solve a challenge once per domain (embedded browser window or optional user-configured helper)
and store only the clearance cookies and user agent; helper-compatible services are optional desktop-only
aids, never a required recipe backend. Politeness still applies: about 2 requests / 2 s per source,
`Retry-After` is honored, hammering is out, and a failed solve surfaces as provider unavailable rather
than a retry loop. Web recipes stay GET-only, fetched directly from the user's device, never route through
the gateway, and never fake clearance.

### Clearance declaration and platform matrix (2026-12-20)

- **Contract.** `ProviderClearanceRequirement` is `{ kind: 'browser-session', challenge: { statuses?,
  bodyIncludesAny? } }`, declared on a provider manifest or on a v2 recipe document root. Detection is
  status match OR decoded body phrase match case-insensitively; at least one signal is required. Bounds:
  statuses are unique integers 300–599 (at most 12); phrases are non-empty, at most 128 UTF-8 bytes and
  12 entries, no control characters, no case-insensitive duplicates. A malformed declaration fails
  validation; v1 recipes stay frozen and reject the field. Recipe validation maps the declaration onto
  the generated manifest.
- **Detection.** `createProviderRequestClient` accepts the declaration and returns typed
  `extensions.sdk.request.clearance_required` (message "This source needs a quick browser verification.",
  retryable, status detail only) for a matching response, including HTTP 200 challenge HTML. A
  nonmatching 403 stays `http_error`; a 429 still parks the request gate and keeps rate-limit semantics;
  the client never retries or loops. The MangaDex manifest declares status `403` and the observed
  challenge phrases (`Bot challenge not passed`, `Browser verification`, `Powered by POWBlock`,
  `/edge/challenge`) plus `mangadex.org` for challenge redirects/clearance hosting.
- **Platforms.** Desktop carries the full toolkit (direct requests from the user's IP, declared
  browser-like headers, solve-once embedded browser window or optional user-configured desktop helper
  compatible with common clearance-solver HTTP APIs, cookies and user agent stored only in the main
  sealed partition, one retry, typed unavailable on failure/missing clearance). Web never solves or
  imitates clearance: mobile browsers are the compatibility floor for every web feature, desktop-web is
  the same PWA, direct GET only where CORS allows, gateway only for bundled MangaDex, honest typed
  unavailable/rate-limit UI, no browser extension or user-hosted server dependency, and no hosted server
  claim to give the user's IP.
- **Status.** Slice 1 shipped the declaration, schema/manifest mapping, and request-client detection for
  code and recipe providers (recipe host errors carry the typed code under
  `extensions.recipe.transport.failed`). Slice 2 ships the desktop backend: `provider-allowlist-sync`
  mirrors `manifest.clearance` into `ProviderNetworkRegistration`, main validates it into
  `ProviderAllowlistEntry`, `provider-network-ipc` detects a challenge after the fetch, invokes the injected
  clearance solver once (429 is never solved), captures only declared-domain cookies plus the browser user
  agent into the sealed `ProviderSessionStore` (parent-domain clearance cookies apply to declared
  subdomains; unrelated HTTP response Domain cookies cannot widen), retries the original request once with a
  fresh bounded deadline, replays stored cookies/UA on later requests, and clears them through the existing
  digest-rotation/revoke flow. Missing solver, solver failure, close/cancel/timeout, or a second challenged
  response returns typed `network.clearance-failed` (non-retryable, provider-unavailable) without exposing
  cookies or bodies. `provider-clearance-window` opens a real sandboxed, context-isolated, preload-free
  temporary in-memory Electron window (`Verify <provider id>`) whose navigation guard allows only the
  provider's declared HTTPS hosts; all app/popup guards stay intact. Slice 3a ships the optional
  user-configured desktop helper integration: `provider-clearance-helper` POSTs one bounded
  `request.get` to `<helperBase>/v1` (JSON body with only the original URL and `maxTimeout`, content-type
  only), parses bounded JSON, filters cookies by the same declared-domain rule and validates the returned
  UA; malformed/non-ok/oversize/HTTP/network/timeout failures return typed failure with no loop and no
  helper URL/cookie/body leakage. `provider-clearance-settings` selects the helper over the embedded
  browser solver only when a validated URL is configured, persists it in the main sealed secure-storage
  model, applies runtime updates through the validated `CLEARANCE_HELPER_SET` IPC channel, and restores
  the browser solver on disable; the `clearanceHelperUrl` app setting is device-only (sync/backups exclude
  it) and edits through the desktop Settings `Clearance helper` section. Helper failure never falls back
  to the browser in the same solve. Not shipped yet (slice 3b): the web unavailable UI presentation (web
  has no helper/solver support and stays detection-only).
