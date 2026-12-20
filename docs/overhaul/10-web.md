# 10. Web - spec

Status: the served web app and invite-only gateway are live (2026-12-19); the web nightly channel
(`mangaverse-web-nightly`) and explicit production deploy workflow are in place, with the nightly Vercel
project, GitHub variables and gateway two-origin allowlist configured (2026-12-20) and the scoped
`VERCEL_TOKEN` secret plus first workflow runs still owner-gated; public launch, offline PWA polish and
gateway legal review remain future work.

## Problem

A website can read another site only if that site allows it through CORS. MangaDex
[does not, and requires other sites to proxy API and image requests](https://api.mangadex.org/docs/2-limitations/),
with limits per IP. A page load with no server fails, and storage is limited by the browser.

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Invite-only accounts on Supabase, verified by the gateway.                                                                                                                                                                                                                                                                                                                                                                                                                                                | Strangers cannot use the gateway, and a user can be disabled.                                                                                        |
| W2  | Host the static shell and the `/api/auth/*` broker on Vercel Hobby (owner-adopted). The gateway Worker, Durable Objects, KV and cache stay on Cloudflare. No Redis. Cloudflare Pages remains the documented alternative host.                                                                                                                                                                                                                                                                             | Free at small scale. The shell is static and local-first, so a host change never touches user data. Hobby limits can pause a project; see the guide. |
| W3  | The gateway only fetches and caches. Recipes run on the device.                                                                                                                                                                                                                                                                                                                                                                                                                                           | Parsing avoids Workers' 10 ms CPU limit, and recipes stay shared with Electron.                                                                      |
| W4  | Route order per recipe: local data, direct where CORS allows, then gateway — the gateway leg is for the bundled MangaDex provider only; community recipes never use the gateway.                                                                                                                                                                                                                                                                                                                          | Avoids the shared route when it can, and the shared IP and owner account never fetch for community sources.                                          |
| W5  | Only the bundled MangaDex provider runs through the gateway. Community recipes run client-side on direct GETs only and never use the gateway.                                                                                                                                                                                                                                                                                                                                                             | The gateway uses a shared IP and the owner's account, so only first-party calls go through it.                                                       |
| W6  | Metadata may be cached briefly on the gateway. Pages are streamed to the requester and never stored.                                                                                                                                                                                                                                                                                                                                                                                                      | Reduces traffic without hosting pages (D4).                                                                                                          |
| W7  | Limits: allowlisted hosts, no private addresses, bounded size and time, per-user and per-site rate limits, and a daily budget stop.                                                                                                                                                                                                                                                                                                                                                                       | The gateway must not become an open proxy.                                                                                                           |
| W8  | SQLite in a Worker with one owning tab; pages as OPFS files. Needs a phone test and ADR.                                                                                                                                                                                                                                                                                                                                                                                                                  | Same data-host shape as Electron. Hard to reverse on web.                                                                                            |
| W9  | Client-rendered shell with a service worker. Updates ask first.                                                                                                                                                                                                                                                                                                                                                                                                                                           | Offline start, with no reader swapped mid-chapter.                                                                                                   |
| W10 | Downloads run while the app is open and resume on launch.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | iOS has no background download APIs.                                                                                                                 |
| W11 | No phone bridge, browser extension or App Store wrapper.                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The owner rejected their setup burden.                                                                                                               |
| W12 | Mobile browsers are the compatibility floor for every web feature; desktop-web gets the same PWA. Browser CORS, cookie and socket limits apply: community recipes run only direct GETs where CORS allows, bundled MangaDex uses the gateway, and clearance-required or blocked sources show honest typed unavailable or rate-limit UI. Web never fakes clearance, requires no browser extension and no user-hosted server, and no hosted server gives the user's own IP (the gateway uses its shared IP). | Keeps one honest web product instead of a desktop-only behavior gap or fake bypass.                                                                  |

### Gate before building the gateway

Deploy a throwaway Worker and try MangaDex and two or three sites the owner picks: API and images, what
headers arrive, and whether the sites accept it. MangaDex forbids `Via` headers and needs a real
User-Agent. If most sites refuse, reconsider the website's provider scope before building further.

### Rough capacity

Free Workers allow 100,000 requests a day. At about 30 images a chapter, that is roughly 3,000 chapters a
day. Workers Paid starts at $5 a month. Verify limits again when this starts.

## Vercel hosting (W2)

The served web app is live on Vercel at <https://mangaverse-web.vercel.app> (project `mangaverse-web`, deployed 2026-12-19) with `GATEWAY_URL` pointing at the deployed Cloudflare gateway Worker (`mangaverse-gateway.cpincetti.workers.dev`, `GATEWAY_ORIGIN` allowlisting both `https://mangaverse-web.vercel.app` and `https://mangaverse-web-nightly.vercel.app` since the 2026-12-20 redeploy). It is a client-rendered static shell plus a small `/api/auth/*` broker. On Vercel the shell is
`apps/web/dist/vercel`, the broker is the Node function `api/auth/[action].ts`, and `vercel.json` carries the
security headers (kept equal to `apps/web/server/security-headers.ts` by `scripts/check-vercel-config.mjs`),
the SPA rewrite, the `/_serverFn/*` 404 and `git.deploymentEnabled.main = false` (pushes to `main` no longer
auto-deploy production; PR/branch previews still build). Two channels:

- **Nightly ahead of production:** `.github/workflows/nightly.yml`'s `web-nightly` job deploys `main` HEAD to
  the separate Vercel project `mangaverse-web-nightly` (<https://mangaverse-web-nightly.vercel.app>) daily at
  04:17 UTC or on manual `force`, using the prebuilt Vercel CLI flow with a scoped `VERCEL_TOKEN`, a green
  CI push run on `main`, and post-deploy probes.
- **Production explicit:** `.github/workflows/web-release.yml` deploys `mangaverse-web` on a release tag
  (`v*`, excluding nightly tags) or manual `workflow_dispatch` promotion of a verified `main` commit, with
  the same prebuilt flow, green-CI gate and probes. It never publishes desktop assets.

Both deploy jobs read GitHub Actions variables `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`,
`VERCEL_PROJECT_ID_WEB_NIGHTLY`, `WEB_PROD_URL`, `WEB_NIGHTLY_URL` (set) and the `VERCEL_TOKEN` secret
(owner-gated). The nightly Vercel project (`prj_YQ5KJDkgG7zYYvNDDAu9ciKiWi69`) has its Production env
values and the gateway allowlist both origins; the remaining owner-gated setup step is in
[docs/vercel-deploy.md](../vercel-deploy.md). The local-first, static-shell and security requirements above are
unchanged; nothing in the app depends on the host. Setup, cost, environment, previews, rollback and the
deployment approval flow are in [docs/vercel-deploy.md](../vercel-deploy.md). The Cloudflare Pages path
(`build:web-static`, `_worker.js`, `wrangler.jsonc`) stays working and tested as the alternative.

## What happens when something fails

| What fails                          | What still works                                            | What the user sees                                                   |
| ----------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| No internet                         | Library, progress, downloads, cached pages                  | Quiet offline indicator                                              |
| Daily budget reached                | Everything on the device                                    | Online reading resumes at midnight UTC                               |
| Gateway or Cloudflare down          | Everything on the device, and Electron                      | "Can't reach the service" with retry                                 |
| Cloudflare account suspended        | Installed apps and local data; Electron                     | Redeploy to another host; the gateway stays portable                 |
| Vercel project paused or down       | Installed apps, local data and Electron                     | Redeploy the same artifact to Cloudflare Pages                       |
| Supabase paused or down             | Existing sessions until expiry, local content               | New logins wait; local use is never blocked                          |
| Provider down                       | Other providers, older cached data                          | "Showing saved info" with retry                                      |
| Provider requires browser clearance | Other providers, cached data and Electron; web stays honest | Typed unavailable on web; desktop solver and optional helper shipped |
| Provider rate limits the gateway    | Queued requests, cached data                                | "Busy, trying again shortly"                                         |
| Provider blocks the gateway         | Other providers, and that provider on Electron              | "Not available on web"                                               |
| Rate limiter unavailable            | Cached data                                                 | New fetches stop rather than risk a ban                              |
| Takedown request                    | Other providers                                             | Recipe disabled at once by a KV kill switch                          |

## Limits to state plainly

- iPhone: without adding to the Home Screen, storage can be wiped after 7 days of Safari use without
  visiting the site. Downloads pause when the app closes. Fullscreen is iPad-only.
- No browser guarantees storage, so export matters.
- A block on the gateway affects every web user of that provider.
- Mobile browsers are the compatibility floor for all web features and desktop-web is the same PWA;
  CORS, cookie and socket limits apply. Web never solves or fakes anti-bot clearance, needs no browser
  extension and no user-hosted server.
- The gateway fetches and transmits pages itself from its shared IP, never the user's own IP, which is the
  highest legal exposure in this product. Keep it private, and get legal advice before any public use.
- Current slice status: provider clearance declaration and typed detection
  (`extensions.sdk.request.clearance_required`) are shipped for code and recipe providers, the desktop
  embedded-browser clearance solver plus sealed cookie/UA storage and single retry backend is shipped, and
  the optional desktop-only user-configured helper (FlareSolverr/Byparr-compatible API, validated loopback
  HTTP or HTTPS URL, Settings UI, device-local app setting, sealed main persistence, runtime IPC switch)
  is shipped. Web has no helper or solver support and never fakes clearance; the web unavailable UI
  presentation (slice 3b) remains next, not shipped yet.

## Behavior

- Given the web build, When SSR is dropped, Then Nitro remains only if the host needs it for the gateway, and the shell is static.
- Given no account, When the website opens, Then sign-in is required and no gateway request succeeds.
- Given an uninvited sign-up, When attempted, Then it is refused.
- Given a disabled user, When their token is used, Then the gateway refuses it soon after.
- Given a signed-in user with an expired session and no network, When the app opens, Then local content and downloads still open.
- Given a session that expires or is revoked mid-chapter, When the same account signs in again, Then the same chapter and page resume and the local library was never removed.
- Given that ended session, When a different account signs in, Then it is never handed the previous account's route.
- Given a transient refresh outage, When a sync pass fails, Then the reader and the session stay and no sign-in is demanded.
- Given two tabs and a sign-out in one, When the other sits on a private route, Then it closes to the landing without waiting for its own sync pass.
- Given a gateway request to a host off the allowlist or a private address, When sent, Then it returns 4xx with no outbound request.
- Given an upstream redirect off the allowlist, When followed, Then it is refused.
- Given an anti-bot clearance challenge on web, When detected, Then the provider reports a typed unavailable (or rate-limited for 429) and never solves, imitates or retries clearance.
- Given any web feature on a mobile browser, When it renders, Then it works within browser CORS/cookie/socket limits; desktop-web gets the same PWA behaviour, with no browser extension and no user-hosted server dependency.
- Given a hosted gateway or central server, When it fetches, Then it uses its own shared IP and never claims to give the user their own IP.
- Given a 429 with `Retry-After`, When more requests arrive, Then that site is not called until that time.
- Given one user over their limit, When others read, Then the others are unaffected.
- Given the daily budget is reached, When more requests arrive, Then the gateway stops itself with a clear message.
- Given the app loaded once and the server is gone, When it reloads, Then the shell and library open.
- Given a downloaded chapter and no network, When it opens, Then every page renders.
- Given two tabs, When one changes data, Then the other sees it, and if the owning tab closes the other takes over.
- Given an iPhone in Safari, When the app is not installed, Then it explains the storage risk and how to install.
- Given a new version while reading, When it is ready, Then the app asks first.
- Given a touch device, When any primary route renders, Then interactive targets measure at least 44px.

## Out of scope

Public launch, rotating hosts, persistently hosted pages, and a paired helper, which was rejected.
