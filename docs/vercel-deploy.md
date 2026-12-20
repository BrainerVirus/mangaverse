# Deploying the served web app on Vercel

Status: **live in production** at <https://mangaverse-web.vercel.app> (project `mangaverse-web`,
Vercel Hobby, created 2026-12-19 under the owner's team). The owner approved the web deployment on 2026-12-19.
There are two Vercel channels:

- **Production** — project `mangaverse-web`, <https://mangaverse-web.vercel.app>. Pushes to `main` no longer
  auto-deploy production: `.github/workflows/web-release.yml` deploys a release tag (`v*`, excluding
  `v*-nightly.*`) or a manual `workflow_dispatch` promotion (input `ref`, default `main`). Pull requests and
  branch pushes still build protected Preview deployments through the Git integration. `vercel.json` sets
  `git.deploymentEnabled.main = false` for this.
- **Nightly** — separate project `mangaverse-web-nightly`,
  <https://mangaverse-web-nightly.vercel.app>. `.github/workflows/nightly.yml` (`web-nightly` job) deploys
  `main` HEAD on the existing nightly schedule (04:17 UTC daily) or a manual dispatch with `force`, using the
  same prebuilt Vercel CLI flow. The nightly project, its scoped token and the gateway allowlist for both
  origins are **owner-gated setup steps** below and are not created by the repository change itself.

The Cloudflare gateway Worker is deployed at <https://mangaverse-gateway.cpincetti.workers.dev> and
`GATEWAY_URL` is set on the project; its origin allowlist currently names the production origin only, so
preview deployments and the nightly origin need that allowlist updated (separate change) before their gateway
requests succeed. Custom domain and a Resend sender change remain later owner-gated steps. Cloudflare Pages
(`apps/web/wrangler.jsonc`, `pnpm --filter @app/web run build:web-static`) remains a working alternative.

## What is hosted

| Part                | Where                                         | Notes                                                                                                     |
| ------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Static shell        | `apps/web/dist/vercel`                        | Client-rendered SPA with the public Supabase config inlined at build time. No Cloudflare files in it.     |
| Sign-in broker      | `api/auth/[action].ts` (Vercel Node function) | The same `apps/web/server/auth-broker.ts` the Pages worker uses: HttpOnly cookie, Origin and CSRF checks. |
| `/_serverFn/*`      | `api/not-found.ts` (rewrite in `vercel.json`) | The static build has no server functions; a stray call gets a 404, never the SPA shell with a 200.        |
| Headers and routing | `vercel.json`                                 | CSP, HSTS and friends, cache rules, the SPA rewrite. Region `cle1`, `framework: null`.                    |
| Gateway             | Cloudflare Worker (`gateway/`), unchanged     | Vercel never runs the gateway.                                                                            |

Local data never lives on the host: a Vercel outage or pause leaves installed apps, Electron and
on-device libraries working.

## Two channels: production and nightly

| Channel    | Vercel project           | Stable URL                                  | Deployed by                                                                                                                                       |
| ---------- | ------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production | `mangaverse-web`         | `https://mangaverse-web.vercel.app`         | `.github/workflows/web-release.yml` on a `v*` release tag (not `v*-nightly.*`) or `workflow_dispatch` with `ref` (default `main`)                 |
| Nightly    | `mangaverse-web-nightly` | `https://mangaverse-web-nightly.vercel.app` | `.github/workflows/nightly.yml` `web-nightly` job on the 04:17 UTC schedule or `workflow_dispatch` with `force` (main only, same skip as desktop) |

**Nightly is ahead of production.** Nightly deploys `main` HEAD automatically when it moves; production
deploys only when the owner cuts a release tag or dispatches the production workflow. Neither channel uses
Vercel's automatic `main` deployment anymore: `vercel.json` carries
`"git": { "deploymentEnabled": { "main": false } }`, which suppresses Git-integration production deployments
from `main` while leaving all other branches (and pull request previews) enabled. CLI deployments
(`vercel deploy --prebuilt --prod`) are not affected by `git.deploymentEnabled`.

Both workflows use the pinned Vercel CLI (`pnpm dlx vercel@63.1.2`) prebuilt flow, in order:

1. **Preflight** fails with the missing secret/variable named (never its value) before installing or
   building: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB` (production) or
   `VERCEL_PROJECT_ID_WEB_NIGHTLY` (nightly), and `WEB_PROD_URL` or `WEB_NIGHTLY_URL`.
2. **Green CI gate.** Production (tag or manual) and nightly both require a successful `CI` run for the
   exact commit **as a push to `main`** (same query as `release.yml`; a green pull-request run does not
   count). Production also requires the commit to be reachable from `origin/main` and a tag to match
   `apps/desktop/package.json`'s version. Nightly only runs from `refs/heads/main` and is skipped when
   `prepare` says the desktop nightly has nothing new to publish.
3. `pnpm install --frozen-lockfile`, then
   `vercel pull --yes --environment=production --token="$VERCEL_TOKEN"` using the job's `VERCEL_ORG_ID`
   and `VERCEL_PROJECT_ID`.
4. `vercel build --prod --token="$VERCEL_TOKEN"`, which runs `pnpm run build:vercel` with the project's
   pulled production environment (`MANGAVERSE_PROFILE=web-served`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   optional `GATEWAY_URL`).
5. `node scripts/check-vercel-config.mjs --output apps/web/dist/vercel` (no Cloudflare files, no external
   assets).
6. `vercel deploy --prebuilt --prod --token="$VERCEL_TOKEN"`, capturing the deployment URL for the run
   summary.
7. `bash scripts/probe-vercel-web.sh "$WEB_*_URL"` probes the stable channel URL with curl: `/` and
   `/library` must be `200` `text/html` with `Content-Security-Policy` (`default-src`) and
   `Strict-Transport-Security`; `/assets/missing.js` must be `404`; `/_serverFn/x` must be `404` with
   `Cache-Control: no-store`; `POST /api/auth/refresh` without `Origin`/`X-MangaVerse-CSRF` must be refused
   with `403` and `no-store`. The probe retries the root briefly while the production alias follows the
   deployment, and fails the job on any mismatch.

Both jobs hold only `contents: read` (plus `actions: read` for the production verify job and nightly job to
query the CI run) — no write permission. The production workflow serializes deploys with the
`web-release` concurrency group and only its `deploy` job reads `VERCEL_TOKEN`. The nightly job runs only on
`main` and the production workflow only on tags or `workflow_dispatch`, so neither reads the token in a
pull-request or fork context.

### GitHub Actions secrets and variables (owner setup)

Configure in Settings → Secrets and variables → Actions. Today only `SUPABASE_URL` and `SUPABASE_ANON_KEY`
exist as variables and there are no secrets; the entries below are the owner-gated setup for the two
channels.

| Name                            | Kind                | Meaning / value                                                                                                                                     |
| ------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERCEL_TOKEN`                  | Secret              | Scoped Vercel token for the team (`cristhofer-pincettis-projects-4471ed8c`) with access to both projects.                                           |
| `VERCEL_ORG_ID`                 | Variable            | Vercel team id of `cristhofer-pincettis-projects-4471ed8c` (Vercel project settings → Team ID).                                                     |
| `VERCEL_PROJECT_ID_WEB`         | Variable            | Production project id `prj_nMuCx5J9fhZ15hD4uKCNI5Xbk1Tz`.                                                                                           |
| `VERCEL_PROJECT_ID_WEB_NIGHTLY` | Variable            | Nightly project id after creating `mangaverse-web-nightly`.                                                                                         |
| `WEB_PROD_URL`                  | Variable            | `https://mangaverse-web.vercel.app`.                                                                                                                |
| `WEB_NIGHTLY_URL`               | Variable            | `https://mangaverse-web-nightly.vercel.app`.                                                                                                        |
| `GATEWAY_URL`                   | Variable (optional) | The gateway Worker origin for staging; not read by these two deploy jobs — each Vercel project's Production environment owns its own `GATEWAY_URL`. |

Never commit a token value or put `env` in `vercel.json`; the build reads the public config from the
Vercel project environment after `vercel pull`.

### Nightly project and gateway setup (owner-gated, not done yet)

1. **Create `mangaverse-web-nightly`** under the same Vercel team: Root Directory repository root,
   Framework Preset Other (`vercel.json` has `framework: null`), Node.js 24.x, Production Environment
   variables `MANGAVERSE_PROFILE=web-served`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `GATEWAY_URL` (the
   existing Worker origin). Its default domain is `https://mangaverse-web-nightly.vercel.app`. Keep
   Preview protection on as for production. Git production deployments from `main` are disabled by the
   repository `vercel.json`.
2. **Create the scoped `VERCEL_TOKEN`** (Vercel account tokens, scoped to this team/projects) and add the
   secret plus the variables in the table above.
3. **Gateway allowlist for both origins.** The gateway Worker must accept the production origin
   `https://mangaverse-web.vercel.app` **and** the nightly origin
   `https://mangaverse-web-nightly.vercel.app` (a separate Worker change; today's single-origin allowlist
   only names production). Until that Worker deployment lands, nightly sign-in and the shell work, but
   provider gateway requests from the nightly origin are refused. Preview deployments remain off the
   gateway allowlist by design.
4. **Confirm auto-deploy is off for `main`.** After merging this repository change, a push to `main` must
   create no Production deployment on `mangaverse-web`, while a pull request still creates a protected
   Preview. If the project's Vercel settings still override Git deployments, turn off automatic production
   deployments for the `main` branch in the project's Git settings so it matches `vercel.json` (the
   config-as-code field is the preferred setting).
5. **First runs.** Dispatch **Nightly** from `main` with `force` ticked (or wait for 04:17 UTC) to prove
   the nightly deploy and probe; dispatch **Web release** with `ref=main` to prove the production deploy
   and probe. Both fail loudly in preflight if a secret or variable is still missing.

## Plan, cost and limits

- **Vercel Hobby, $0.** Personal, non-commercial use only; the invite-only reader fits. Moving to a
  commercial setup means Pro.
- Hobby has fair-use caps on bandwidth, function invocations and builds. Exceeding them can pause the
  project until the period resets. The shell is cacheable (hashed assets are `immutable`), the only function
  traffic is sign-in, and no analytics, Speed Insights, Image Optimization or middleware is enabled.
- The static output is about 1,300 files and 40 MB, well inside deployment limits. Re-check limits at
  <https://vercel.com/docs/limits> before the first production deploy.
- Hobby has **no Skew Protection**, so a client holding an old shell can meet a newer function for a short
  time after a deploy. The broker contract is stable and versionless; keep changes to it backward compatible.

## Project setup (configured 2026-12-19)

Created from the Vercel team with the GitHub repository linked (`deploy` initially off while the
environment was configured, then the first Production deployment from `main`). Since the two-channel
setup, automatic Production deployments from `main` are disabled in `vercel.json`
(`git.deploymentEnabled.main = false`); the Git link remains for protected Preview deployments.

| Setting                  | Value                                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project name             | `mangaverse-web` (`mangaverse-web.vercel.app`, project id `prj_nMuCx5J9fhZ15hD4uKCNI5Xbk1Tz`)                                                                               |
| Root Directory           | repository root                                                                                                                                                             |
| Framework Preset         | Other (`vercel.json` sets `framework: null`)                                                                                                                                |
| Install / Build / Output | from `vercel.json`: `pnpm install --frozen-lockfile` / `pnpm run build:vercel` / `apps/web/dist/vercel`                                                                     |
| Node.js Version          | 24.x (`engines.node` is exactly `24.x`; a range makes Vercel warn about automatic major upgrades. Local Node 25 gets a non-blocking pnpm warning)                           |
| Function region          | `cle1` (set in `vercel.json`)                                                                                                                                               |
| Git                      | GitHub repository connected for protected Preview deployments; Production Branch `main` with auto-deploy suppressed by `vercel.json` (`git.deploymentEnabled.main = false`) |

### Environment variables (names only)

Set for **Preview**, **Production** and **Development** (configured 2026-12-19 for all four values
below). They are public, build-time values: Vite inlines them into the shell and the broker reads
the first two at runtime. They are **not** `VITE_`-prefixed. `GATEWAY_URL` is set to `https://mangaverse-gateway.cpincetti.workers.dev` for all three
targets; the Worker's origin allowlist currently names only `https://mangaverse-web.vercel.app` and must be
updated to accept the nightly origin too (see the owner-gated setup above). The nightly project
`mangaverse-web-nightly` needs the same four Production environment values once created.

| Name                 | Required | Meaning                                                                     |
| -------------------- | -------- | --------------------------------------------------------------------------- |
| `MANGAVERSE_PROFILE` | yes      | `web-served`: makes the build refuse a missing or unusable config.          |
| `SUPABASE_URL`       | yes      | The project origin, `https://<ref>.supabase.co`.                            |
| `SUPABASE_ANON_KEY`  | yes      | The publishable anon key (RLS is the boundary).                             |
| `GATEWAY_URL`        | no       | One HTTPS gateway origin, different from the Supabase origin. Off is valid. |

**Never put the Supabase service-role key, a Resend key, a Management API token or any SMTP password on
Vercel.** The broker only needs the public URL and anon key, and `scripts/check-vercel-config.mjs` fails if
`vercel.json` names such a value. Owner-side scripts (`scripts/sync/configure-hosted-smtp.mjs`) run from a
local machine with their own credentials.

## Build and output

The root `package.json` must keep `"type": "module"`. Vercel transpiles `api/**/*.ts` and the
server files it imports as ES modules; without the declaration Node loads the emitted `.js`
function files as CommonJS and every `/api/auth/*` and `/_serverFn/*` call fails with
`SyntaxError: Cannot use import statement outside a module`. `scripts/check-vercel-config.mjs`
(run by `pnpm lint` and CI) enforces this.

`pnpm run build:vercel` does, in order:

1. `pnpm exec turbo run build --filter='@app/web^...'`: builds the workspace packages the shell imports.
   A clean checkout has no `packages/*/dist`, and the shell build fails without this step (the staging
   workflow had the same gap and now runs it too).
2. `pnpm --filter @app/web run build:vercel-static`: preflights the `web-served` profile, builds the
   static shell, asserts the public config is in the artifact, then `scripts/build-vercel-output.mjs` copies it
   to `apps/web/dist/vercel` without `_worker.js`, `_headers` or `_redirects` (Vercel would serve them as
   public files).

Local rehearsal, with placeholders:

```sh
MANGAVERSE_PROFILE=web-served SUPABASE_URL=https://example.supabase.co SUPABASE_ANON_KEY=placeholder \
  pnpm run build:vercel
node scripts/check-vercel-config.mjs --output apps/web/dist/vercel
```

### Headers and routing

`vercel.json` sends the same headers as `buildSecurityHeaders('https')` in `apps/web/server/security-headers.ts`
(`pnpm lint` runs `check-vercel-config.mjs` to keep them equal). Differences from the Cloudflare artifact to
know about:

- Hashed `/assets/*` are `public, max-age=31536000, immutable`. `/`, `index.html`, `sw.js` and `theme-boot.js` revalidate on every load
  (`max-age=0, must-revalidate`) so updates and the service worker stay fresh. `/api/auth/*` responses set `private, no-store` themselves.
- The SPA rewrite excludes `/api`, `/assets` and `/_serverFn` (with or without a trailing path): a missing asset or an unknown API path is a real 404, never the shell.
- Tracked residual (CSP): the policy is deliberately the Nitro server policy, not the tighter Cloudflare one, because a static
  `vercel.json` fixes headers before the build and cannot know build-specific hashes or origins. Do not weaken it further.
  - `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'`: the shell's router bootstrap script embeds chunk names, so its hash
    changes every build. Removing `'unsafe-inline'` needs either the Build Output API (a generated `.vercel/output` with
    per-build headers, which moves the functions and routing out of `vercel.json`/`api/`) or extracting that script to a hashed
    asset, which TanStack Start does not support. The Cloudflare artifact keeps its hashed policy.
  - `img-src 'self' data: blob: https:` and `connect-src 'self' https:`: provider cover and API hosts are user-installed and not
    knowable at build time, so both keep the scheme source the server policy uses instead of the Cloudflare artifact's explicit
    list (`api.mangadex.org`, `uploads.mangadex.org`, Supabase, gateway). Narrowing this to the configured origins plus known
    provider domains would be a product change; it is tracked here, not an oversight.
- Known limitation: the recipe engine worker (`engine-worker-*.js`) does not get its own stricter response CSP on Vercel; the Cloudflare artifact does not either. The page policy (`worker-src 'self'`) still governs it.
- Build host note: Vercel sets `VERCEL=1` during builds, which makes Nitro choose its own `vercel` preset. `apps/web/vite.config.ts` pins `node-server` for the static-shell build, and `scripts/check-vercel-config.mjs` enforces that pin.

## Previews and approval

- Every pull request and branch push to the connected repository builds a Preview deployment. Preview URLs
  are protected by **Vercel Authentication** (`ssoProtection.deploymentType = "preview"`): only signed-in members of the owner's
  Vercel account can open them. Leave it on. Production addresses, including
  `mangaverse-web.vercel.app`, are public so invited readers can open the app.
- To show a preview to someone else, use **Share** on the deployment to create a shareable link
  (it carries a `_vercel_share` token and expires), or sign them into the account. Do not turn protection off for a preview.
- Manual previews: `vercel deploy` (no `--prod`) builds a Preview from the working tree with the Preview environment variables.
  Production deploys only through `.github/workflows/web-release.yml` (release tag or manual
  `workflow_dispatch` promotion of a verified `main` commit); a push to `main` no longer deploys
  Production through the Git integration. The first Production deploy was approved on 2026-12-19.

## Rollback

Hobby can roll back only to the **previous production deployment** (Deployments → the previous one → Instant Rollback),
not to any older build, and it has no Skew Protection. For anything older, redeploy the wanted commit:

- **Production:** dispatch **Web release** with `ref` set to an older commit on `main` (full SHA or branch) that
  has a green CI push run. The workflow re-verifies ancestry and CI, builds the prebuilt output and probes
  `WEB_PROD_URL`. Alternatively redeploy the wanted commit locally with the Vercel CLI against the
  `mangaverse-web` project (`vercel pull`, `vercel build --prod`, `vercel deploy --prebuilt --prod`).
- **Nightly:** the nightly workflow always deploys `main` HEAD. Roll back through the Vercel dashboard
  (previous deployment) or redeploy an older commit locally with the CLI against `mangaverse-web-nightly`;
  the next nightly moves back to `main` HEAD when it runs.

A rollback does not touch Supabase or local data. As a last resort, the Cloudflare Pages artifact from the
same commit (`build:web-static`) deploys to another host.

## Custom domain and email sender (later)

The default URL is `mangaverse-web.vercel.app`. The app and the broker are not tied to any domain: cookies are
`__Host-` scoped to whatever host serves them and the Origin check uses the request's own origin. The hosted sign-in
email currently sends from `noreply@cristhoferpincetti.dev` through Resend. For a new domain:

1. Add the domain in Vercel (owner approval; DNS change at the registrar) and let Vercel issue TLS.
2. Verify the same domain in Resend, then run, with the owner credentials locally:
   `node scripts/sync/configure-hosted-smtp.mjs --from noreply@<new-domain> --rate-limit 30` and then
   `node scripts/sync/configure-hosted-smtp.mjs --from noreply@<new-domain> --rate-limit 30 --check`.
3. Add the new origin to Supabase's allowed URLs if the project restricts them.

## Deployment record and remaining approvals

1. **Done 2026-12-19:** created `mangaverse-web`, linked `BrainerVirus/mangaverse`, Node 24.x, region
   `cle1`, framework `Other` (`vercel.json` build/install/output settings).
2. **Done 2026-12-19:** `MANGAVERSE_PROFILE=web-served`, `SUPABASE_URL` and `SUPABASE_ANON_KEY` set for
   Production, Preview and Development. No service-role, Resend or SMTP credentials are on Vercel.
3. **Done 2026-12-19:** Vercel Authentication is on for Preview deployments; production addresses are public.
4. **Verified on Production 2026-12-19:** `/` and `/library` return the shell with the CSP/HSTS headers,
   `/assets/missing.js` is a real 404, `/_serverFn/x` returns the no-store 404, and `/api/auth/*` executes
   (403 without the same-origin CSRF request, 400 on a malformed body, `session-expired` on refresh without
   a cookie). `GATEWAY_URL` points at the deployed gateway Worker; `/registry/mangadex/1` returns the
   MangaDex policy and a signed-in `/fetch` returns MangaDex results.
5. **Done 2026-12-19:** first Production deployment approved and live at `https://mangaverse-web.vercel.app`.
6. **Done 2026-12-19:** gateway Worker redeployed with the current policy and `GATEWAY_ORIGIN` set to the
   production origin; `GATEWAY_URL` set on Vercel. Verified live with a signed-in fetch.
7. **Added in this change (owner-gated setup pending):** `vercel.json` disables automatic Production
   deploys from `main`; `nightly.yml` gains the `web-nightly` job and `web-release.yml` adds explicit
   production deployment, both on the pinned prebuilt Vercel CLI flow with green-CI gating and post-deploy
   probes; `scripts/check-vercel-config.mjs` guards the config field, workflows and probe script. Not yet
   created: the `mangaverse-web-nightly` project, the scoped `VERCEL_TOKEN` secret, the repository
   variables (`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_WEB_NIGHTLY`, `WEB_PROD_URL`,
   `WEB_NIGHTLY_URL`), the gateway allowlist for both origins, and the first workflow runs. Complete the
   owner-gated setup above before relying on either channel.
8. **Later, still owner-gated:** custom domain and a Resend sender for a new domain.
