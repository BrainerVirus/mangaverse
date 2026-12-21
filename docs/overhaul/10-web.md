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

| #   | Decision                                                                                                                                                                                                                                                                                          | Why                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Invite-only accounts on Supabase (~5 users, closed), verified by the gateway.                                                                                                                                                                                                                     | Strangers cannot use the gateway, and a user can be disabled.                                                                                      |
| W2  | Host the static shell and the `/api/auth/*` broker on Vercel Hobby (owner-adopted), with **no Vercel provider proxy**. The gateway Worker, Durable Objects, KV and cache stay on Cloudflare. No Redis. Cloudflare Pages remains the documented alternative host.                                  | Free at small scale. Egress spike (2026-12-20) proved Vercel gives zero egress advantage over CF Workers while imposing a 100 GB/mo bandwidth cap. |
| W3  | The gateway only fetches and caches metadata. Recipes run on the device.                                                                                                                                                                                                                          | Parsing avoids Workers' 10 ms CPU limit, keeps one recipe format shared with Electron, and preserves offline reads.                                |
| W4  | Route order per recipe: local SQLite/OPFS data first, direct where CORS allows, then gateway — the gateway leg is for MangaDex and reviewed, owner-signed official families that pass CF Worker egress only; third-party community and datacenter-blocked recipes never use the gateway.          | Fast local-first reads and offline downloads; shared IP and owner free-tier account never fetch for arbitrary community sources.                   |
| W5  | MangaDex and **reviewed, owner-signed official families that pass CF Worker egress** (`manhwaus`, `asurascans`, `apollcomics`, `mangagoku`) run through the gateway. Third-party community recipes and datacenter-blocked sources (such as `remanga` behind DDoS-Guard) stay desktop-only on web. | The gateway uses a shared IP and the owner's free-tier account, so only reviewed official families go through it.                                  |
| W6  | Read-only metadata (`discover`, `search`, `detail`, `chapters`) is edge-cached briefly on the gateway (2–5 min via CF Cache API). Pages are streamed to the requester and never stored.                                                                                                           | Reduces upstream rate-limit pressure and speeds up mobile without hosting pages (D4).                                                              |
| W7  | Limits: compiled descriptor allowlist, policy-derived `Referer` (never client-supplied), per-provider UA, no private addresses, bounded size and time, per-user and per-site rate limits, anonymous GET only, and a daily budget stop.                                                            | The gateway must not become an open proxy or leak credentials.                                                                                     |
| W8  | SQLite in a Worker with one owning tab; pages as OPFS files. Needs a phone test and ADR.                                                                                                                                                                                                          | Same data-host shape as Electron. Hard to reverse on web.                                                                                          |
| W9  | Client-rendered shell with a service worker. Updates ask first.                                                                                                                                                                                                                                   | Offline start, with no reader swapped mid-chapter.                                                                                                 |
| W10 | Downloads run while the app is open and resume on launch.                                                                                                                                                                                                                                         | iOS has no background download APIs.                                                                                                               |
| W11 | No phone bridge, browser extension or App Store wrapper.                                                                                                                                                                                                                                          | The owner rejected their setup burden.                                                                                                             |

### Measured egress spike (2026-12-20)

Throwaway Cloudflare Worker (`AS13335`) and Vercel Serverless Function (`iad1` / AWS `AS16509`) probes were deployed,
tested against MangaDex and all five official families (search/API + image CDNs, with `MangaVerse/0.0.1` and browser
UAs, plus `Referer: https://www.mangagoku.com/` for MangaGoku), and deleted:

| Provider                                    | Desktop (residential) | Cloudflare Worker      | Vercel Serverless      | Web status                       |
| ------------------------------------------- | --------------------- | ---------------------- | ---------------------- | -------------------------------- |
| MangaDex (control)                          | 200                   | 200                    | 200                    | Web (gateway) + Desktop          |
| Manhwaus (`manhwaus.net`)                   | 200 / 200             | 200 / 200              | 200 / 200              | Web (official gateway) + Desktop |
| Asura Scans (`api.asurascans.com`)          | 200 / 200             | 200 / 200              | 200 / 200              | Web (official gateway) + Desktop |
| ApollComics (`apollcomics.es`)              | 200 / 200             | 200 / 200              | 200 / 200              | Web (official gateway) + Desktop |
| MangaGoku (`www.mangagoku.com` + `Referer`) | 200 / 200 / 200       | 200 / 200 / 200        | 200 / 200 / 200        | Web (official gateway) + Desktop |
| Remanga (`api.remanga.org`, DDoS-Guard)     | 200 / 200             | 403 (`CHALLENGE_HTML`) | 403 (`CHALLENGE_HTML`) | **Desktop only**                 |

All five scraper families and 13 additional candidate hosts return no `Access-Control-Allow-Origin` header for the web
origin, so browser direct GETs fail CORS. Vercel offers zero egress advantage over Cloudflare Workers (identical 4/5
pass rate; both blocked by Remanga's DDoS-Guard) while adding a 100 GB/mo bandwidth cap and duplicating built
auth/quota/kill-switch machinery. The Cloudflare Worker therefore stays the sole web proxy. Providers that fail CF
Worker egress (such as Remanga) or come from third-party community registries are labeled **Desktop only** in the web
UI and directory.

For these four non-CORS families, web requests for metadata, covers and chapter images go straight to
the authenticated Worker after local cache lookup. A missing gateway or session never triggers a direct
retry. The app checks the installed recipe against its verified publisher provenance and the release
pins in `packages/extensions/src/core/official-web.ts`. Review new signed releases before adding pins;
the separate plan digest comes from `gateway/policy.json`. Restored recipes without local provenance
need a verified reinstall. Desktop networking remains direct.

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

| What fails                       | What still works                               | What the user sees                                   |
| -------------------------------- | ---------------------------------------------- | ---------------------------------------------------- |
| No internet                      | Library, progress, downloads, cached pages     | Quiet offline indicator                              |
| Daily budget reached             | Everything on the device                       | Online reading resumes at midnight UTC               |
| Gateway or Cloudflare down       | Everything on the device, and Electron         | "Can't reach the service" with retry                 |
| Cloudflare account suspended     | Installed apps and local data; Electron        | Redeploy to another host; the gateway stays portable |
| Vercel project paused or down    | Installed apps, local data and Electron        | Redeploy the same artifact to Cloudflare Pages       |
| Supabase paused or down          | Existing sessions until expiry, local content  | New logins wait; local use is never blocked          |
| Provider down                    | Other providers, older cached data             | "Showing saved info" with retry                      |
| Provider rate limits the gateway | Queued requests, cached data                   | "Busy, trying again shortly"                         |
| Provider blocks the gateway      | Other providers, and that provider on Electron | "Not available on web"                               |
| Rate limiter unavailable         | Cached data                                    | New fetches stop rather than risk a ban              |
| Takedown request                 | Other providers                                | Recipe disabled at once by a KV kill switch          |

## Limits to state plainly

- iPhone: without adding to the Home Screen, storage can be wiped after 7 days of Safari use without
  visiting the site. Downloads pause when the app closes. Fullscreen is iPad-only.
- No browser guarantees storage, so export matters.
- A block on the gateway affects every web user of that provider.
- The gateway fetches and transmits pages itself, which is the highest legal exposure in this product.
  Keep it private, and get legal advice before any public use.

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
