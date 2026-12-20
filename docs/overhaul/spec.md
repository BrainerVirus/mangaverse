# App overhaul - spec

This is the umbrella spec. It wins over every other doc where they conflict. `docs/SPEC.md` still lists
the product's features; these files set priority and the rules for finishing them. Delivery order and
issues are in [roadmap.md](roadmap.md). Current state for the next session is in
[handoff.md](handoff.md).

| Spec                                                          | Covers                                             |
| ------------------------------------------------------------- | -------------------------------------------------- |
| [1. Engineering rules](01-engineering-rules.md)               | State and error bans, Effect, deslop, packages     |
| [2. Feedback and telemetry](02-feedback-and-telemetry.md)     | Status pages, Sonner, middleware, local log        |
| [3. Layout](03-layout.md)                                     | Responsive fixes on current screens                |
| [4. Electron runtime](04-electron-runtime.md)                 | Data process, native storage, network, packaging   |
| [5. Providers](05-providers.md)                               | Transport, manifest domains, recipes, user install |
| [6. Local data and downloads](06-local-data-and-downloads.md) | Query speed, local-first reads, downloads          |
| [7. Reader](07-reader.md)                                     | Reader engine and settings                         |
| [8. Sync](08-sync.md)                                         | Metadata and config sync between devices           |
| [9. Design](09-design.md)                                     | Playful liquid glass and the component registry    |
| [10. Web](10-web.md)                                          | Invite-only accounts, gateway, PWA, offline web    |

## Problem

A live audit (2026-10-31) found the app passes its suite but misses the product goal:

- Deployed web cannot reach MangaDex, and a page load with no server fails.
- Downloads do not exist. Third-party providers cannot run; installing one only stores its manifest.
- Failures leak raw text, and nothing tells users when work is saving, failed or retrying.
- Most E2E specs mock the network, so the suite cannot detect these problems.
- The reader opens slowly (about 2.1s), page turns reach 708ms, and webtoons are not detected.
- Layouts break at small sizes. The look is matte white, not playful liquid glass.
- 12 of 21 packages have one consumer, and several add no depth.
- Electron runs the web app unchanged: browser SQLite, renderer network calls, and no packaging.

## Product position

Two products share one UI and one set of recipes:

- **Electron is built first and is the complete product.** It runs on the device with native storage,
  direct network requests from the user's own IP, background downloads and user-installed providers.
  It needs no account and no external service to work.
- **The website is free and invite-only (~5 users on free tiers).** Local-first SQLite/OPFS keeps library
  data and downloaded chapters fast and offline-capable, while online streaming reaches MangaDex and
  reviewed, owner-signed official families that pass Cloudflare Worker egress through the shared Cloudflare
  gateway. Third-party community recipes and datacenter-blocked sources (such as Remanga behind DDoS-Guard)
  stay desktop-only and are labeled as such on web. It works on phones as an installable PWA.

There will never be a native mobile app. An optional account syncs library metadata and shareable
settings between devices. Page images are never synced, and the host never stores or shares them. The
web gateway only streams them through to the user who asked.

```text
┌─ Electron ──────────────────────┐     ┌─ Website (invite-only) ───────┐
│ UI and recipes                  │     │ UI and recipes                │
│ Data process: native SQLite     │     │ Worker: browser SQLite        │
│ Page files on disk              │     │ OPFS page files               │
│ Network from the main process   │     │ Login and Cloudflare gateway  │
└───────┬───────────────┬─────────┘     └───────┬───────────────┬───────┘
        │ own IP        │ optional              │ shared IP     │
        ▼               ▼                       ▼               ▼
   Provider sites    Supabase ◄─── metadata sync ───────► Provider sites
```

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                | Why                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Electron first. Website later. No native mobile, ever.                                                                                                                                                                                                                                                  | Electron has no platform limits, so the core can be proven without compromises.                                                                                                                                                            |
| D2  | Electron needs no account or external service for any local feature or provider access.                                                                                                                                                                                                                 | The app must keep working if every hosted service disappears.                                                                                                                                                                              |
| D3  | One UI and one recipe format, with platform services for data, network and files behind interfaces.                                                                                                                                                                                                     | The website reuses the product instead of forking it.                                                                                                                                                                                      |
| D4  | No persistently hosted pages or shared page cache. Sync carries metadata and settings only. Web gateway streams pages transiently.                                                                                                                                                                      | Hosting copies makes the host a distributor. Metadata is light and the most important.                                                                                                                                                     |
| D5  | Recipe providers first: data, not code. Users install recipes on any platform through preview and explicit confirmation; on web only reviewed, owner-signed official families that pass CF Worker egress use the gateway, while third-party community and datacenter-blocked recipes stay desktop-only. | Recipes cannot run arbitrary code, and the shared gateway is never exposed to arbitrary community URLs (spec 10 W5).                                                                                                                       |
| D6  | Web uses Supabase for invite-only accounts (~5 users), Vercel Hobby for the static shell and the sign-in broker (no Vercel provider proxy), and a Cloudflare Worker gateway (DO + KV + Cache API); no Redis. Cloudflare Pages stays the documented alternative host.                                    | Free at small scale. Live egress spike (2026-12-20) proved CF Worker matches Vercel egress without Vercel's 100 GB/mo bandwidth cap. Gateway deployed for invite-only preview (2026-12-19); public launch/legal review remain owner-gated. |
| D7  | Anti-bot workarounds are allowed for personal use: browser-like headers and a solve-once clearance step per domain (desktop webview; helper services permitted for personal use). No paid rotating proxy pools as a product feature; a failed clearance degrades to provider unavailable.               | Owner decision 2026-12-20. Politeness stays: per-source rate limits and `Retry-After` still apply.                                                                                                                                         |
| D8  | Drop SSR for web. Electron and web load a client-rendered shell.                                                                                                                                                                                                                                        | The database is on the client, so SSR renders nothing useful.                                                                                                                                                                              |
| D9  | Repositories run in one data host: an Electron utility process, later a browser Worker.                                                                                                                                                                                                                 | Keeps the UI responsive and removes snapshot merging. Needs ADR 0001.                                                                                                                                                                      |
| D10 | `useState` and `try/catch` banned by lint with a shrinking baseline, replaced by a local reducer hook.                                                                                                                                                                                                  | Stops new violations while old ones are migrated.                                                                                                                                                                                          |
| D11 | Effect 4 for I/O modules only. Zod stays for schemas. TanStack stays for routing and queries.                                                                                                                                                                                                           | I/O needs retries, cancellation and typed errors; rendering and gestures do not.                                                                                                                                                           |
| D12 | Consolidate to about 8 packages. Advanced features move under an "Advanced" section.                                                                                                                                                                                                                    | Removes seams nothing varies across and simplifies first use.                                                                                                                                                                              |
| D13 | Telemetry is local-only and redacted. Nothing leaves the device.                                                                                                                                                                                                                                        | Reading data is private.                                                                                                                                                                                                                   |
| D14 | Reader has three levels: defaults, quick panel, advanced.                                                                                                                                                                                                                                               | Great with no setup, with every detail tunable.                                                                                                                                                                                            |
| D15 | Rewrite `DESIGN.md` for playful, welcoming liquid glass. Concept screens are approved before the visual redesign.                                                                                                                                                                                       | Replaces "calm, deep", which conflicts with the goal.                                                                                                                                                                                      |
| D16 | TanStack DB is the UI data layer on top of Drizzle and SQLite, which stay the source of truth. Pin `@tanstack/db` and `@tanstack/react-db` to exactly `1.0.0-rc.1.7`, and adopt gradually.                                                                                                              | Live queries and optimistic updates, without giving up migrations and multi-table transactions.                                                                                                                                            |

## Limits the product must state plainly

- Sites may refuse requests. Electron users see this per site, one user at a time. On web, a block on the
  gateway affects every web user of that provider, and Electron is the supported alternative.
- Running on the user's device reduces copyright exposure but does not remove it. The core app bundles
  no scrapers, and any registry stays separate. Get legal advice before anything public, especially for
  the gateway, which fetches and transmits pages itself.
- Sync stores library and reading progress on Supabase, so the owner's project can read it. Users should
  be told before they sign in.
- Web-only limits are in [spec 10](10-web.md).

## Not audited yet

Packaged Electron launch is proven on macOS arm64 (#215). Windows and Linux installs, real iOS and Android
devices, dark mode, and real pinch and swipe are not. Each is checked when its spec ships.

## Out of scope

Native mobile apps, hosted pages, remote telemetry, and public launch of the website.
