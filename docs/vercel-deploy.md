# Deploying the served web app on Vercel

Status: **live in production** at <https://mangaverse-web.vercel.app> (project `mangaverse-web`,
Vercel Hobby, created 2026-12-19 under the owner's team). The project is linked to
`BrainerVirus/mangaverse` through Vercel's Git integration: pushes to `main` build Production and
pull requests build Preview deployments. The owner approved the web deployment on 2026-12-19.
The Cloudflare gateway Worker is deployed at <https://mangaverse-gateway.cpincetti.workers.dev> and
`GATEWAY_URL` is set on the project; its `GATEWAY_ORIGIN` allowlist is the production origin, so
previews or a future custom domain need that secret updated too. Custom domain and a Resend sender
change remain later owner-gated steps. Cloudflare Pages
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
environment was configured, then the first Production deployment from `main`).

| Setting                  | Value                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project name             | `mangaverse-web` (`mangaverse-web.vercel.app`, project id `prj_nMuCx5J9fhZ15hD4uKCNI5Xbk1Tz`)                                                     |
| Root Directory           | repository root                                                                                                                                   |
| Framework Preset         | Other (`vercel.json` sets `framework: null`)                                                                                                      |
| Install / Build / Output | from `vercel.json`: `pnpm install --frozen-lockfile` / `pnpm run build:vercel` / `apps/web/dist/vercel`                                           |
| Node.js Version          | 24.x (`engines.node` is exactly `24.x`; a range makes Vercel warn about automatic major upgrades. Local Node 25 gets a non-blocking pnpm warning) |
| Function region          | `cle1` (set in `vercel.json`)                                                                                                                     |
| Git                      | Connect the GitHub repository; Production Branch `main`                                                                                           |

### Environment variables (names only)

Set for **Preview**, **Production** and **Development** (configured 2026-12-19 for all four values
below). They are public, build-time values: Vite inlines them into the shell and the broker reads
the first two at runtime. They are **not** `VITE_`-prefixed. `GATEWAY_URL` is set to `https://mangaverse-gateway.cpincetti.workers.dev` for all three
targets; the Worker's `GATEWAY_ORIGIN` is `https://mangaverse-web.vercel.app`.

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
  `vercel deploy --prod` or promoting a deployment is Production; the first Production deploy was approved on
  2026-12-19, and subsequent pushes to `main` deploy Production automatically through the Git integration.

## Rollback

Hobby can roll back only to the **previous production deployment** (Deployments → the previous one → Instant Rollback),
not to any older build, and it has no Skew Protection. For anything older, redeploy the wanted commit. A
rollback does not touch Supabase or local data. As a last resort, the Cloudflare Pages artifact from the same commit
(`build:web-static`) deploys to another host.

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
7. **Later, still owner-gated:** custom domain and a Resend sender for a new domain.
