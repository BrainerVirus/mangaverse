# MangaVerse

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner-light.svg" alt="MangaVerse: manga, comics and webtoons, kept on your own device." width="100%">
</picture>

[![CI](https://github.com/BrainerVirus/mangaverse/actions/workflows/ci.yml/badge.svg)](https://github.com/BrainerVirus/mangaverse/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/BrainerVirus/mangaverse)](https://github.com/BrainerVirus/mangaverse/releases)

**A calm reader for manga, comics and webtoons.** Your library, reading progress and settings live on your device. There is a desktop app, and a web version by invitation.

**See it first:** [how MangaVerse works](https://brainervirus.github.io/mangaverse/how-it-works/), an illustrated tour you can play with.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/how-it-works-dark.svg">
  <img src="docs/brand/how-it-works-light.svg" alt="A source sends pages to MangaVerse, which keeps them in your library on your device." width="100%">
</picture>

## Get started

Download the [desktop app](https://github.com/BrainerVirus/mangaverse/releases), pick a theme, add a source and start reading.

MangaDex is the first built-in source; a provider SDK and extension packages make more possible. Sync between devices is optional, by invitation, and covers metadata only.

## Status

Current preview: **v0.2.1**. The Electron desktop app and the web app work end-to-end locally:

- required Focused Flow onboarding → provider search and discover → library → detail → reader
- reader: Split Plates chrome and stage settings sheet; single, double and strip/webtoon modes; zoom and pan; keyboard, wheel and tap navigation; resume after reload; cached chapters reopen offline
- seven themes with their own display fonts, pets and status-page art (Sumi & the Theme Pets, Broken Koma, Hanko-kun Seal) and three animation concepts
- optional invite-only sync; quiet offline states; exact-geometry Discover loading; backup/restore and migration tools
- multi-tab: concurrent tabs converge without a lockout screen

The hosted web build is live at [mangaverse-web.vercel.app](https://mangaverse-web.vercel.app) (Vercel; production deploys only on a release tag or manual promotion, and nightly builds deploy `main` to `mangaverse-web-nightly.vercel.app` once the scoped `VERCEL_TOKEN` secret is added; provider fetching runs through the deployed Cloudflare gateway, and a custom domain is owner-gated). Work follows [the overhaul roadmap](docs/overhaul/roadmap.md); the current state is in [docs/overhaul/handoff.md](docs/overhaul/handoff.md).

## Stack

- **App**: React 19 + [TanStack Start](https://tanstack.com/start) (Router, Query) on Vite; Zustand for local UI state
- **Data**: SQLite (sql.js/WASM) with Drizzle ORM; IndexedDB-backed durable storage with multi-tab convergence
- **UI**: shadcn/ui through `@app/design-system`; GSAP through `@app/design-system/motion`
- **Providers**: `@app/extensions-sdk` contract + `@app/extensions/mangadex`; community extensions stay separate from the app shell
- **Tooling**: TypeScript, pnpm workspaces, Turborepo, Vitest, Playwright (production E2E), oxlint

## Development

```sh
pnpm install
pnpm dev          # web app on http://localhost:5173
```

Canonical commands:

| Command                                                                 | What it does                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------ |
| `pnpm dev` (`dev:web`, `dev:desktop`)                                   | dev servers                                      |
| `pnpm lint` / `pnpm lint:fix`                                           | oxlint                                           |
| `pnpm format` / `pnpm format:check`                                     | apply / verify autofixes                         |
| `pnpm typecheck`                                                        | turbo typecheck                                  |
| `pnpm test`                                                             | Vitest suites                                    |
| `pnpm build` (`--filter @app/web build`, `--filter @app/desktop build`) | production builds                                |
| `pnpm test:e2e:production`                                              | Playwright against the built web app (port 5185) |
| `pnpm brand:build`                                                      | redraw the logo files (macOS)                    |
| `pnpm clean`                                                            | remove build outputs                             |

## Repository layout

```txt
apps/
  web/                 TanStack Start web app; features live in app/features/
  desktop/             Electron app (first priority)
packages/
  reader/              reader engine, screen and pure helpers
  extensions/          provider UI, plus core/ (runtime and resolution) and mangadex/ (built-in provider)
  extensions-sdk/      provider contract
  db/                  SQLite schema, repositories, durable storage
  cache/               page and cover cache
  design-system/       shadcn/ui primitives, shared UI patterns, motion/ (GSAP helpers)
  platform/ shared/
docs/                  overhaul/, SPEC, ARCHITECTURE
```

## Docs

- [`docs/SPEC.md`](docs/SPEC.md) — product spec
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — package boundaries and data flow
- [`DESIGN.md`](DESIGN.md) — design tokens, UI and motion rules
- [`docs/release.md`](docs/release.md) — how desktop releases are built, published and verified
- [`docs/overhaul/`](docs/overhaul/) — the current specs, roadmap and handoff
