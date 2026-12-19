# Deploying the served web app on Vercel

Status: prepared, not deployed. The owner adopted Vercel Hobby for the served web app
(overhaul/spec.md D6, overhaul/10-web.md W2). Nothing here creates a project, deploys or
changes DNS: each of those is an owner-approved step listed under
[Owner approval checklist](#owner-approval-checklist). Cloudflare Pages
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

## Project setup (owner, once)

Create the project from the dashboard or `vercel` CLI after approval.

| Setting                  | Value                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Project name             | `mangaverse-web` (`mangaverse-web.vercel.app`). If taken: `mangaverse-reader`, `mangaverse-web-app`, `mangaverse-comics`. |
| Root Directory           | repository root                                                                                                           |
| Framework Preset         | Other (`vercel.json` sets `framework: null`)                                                                              |
| Install / Build / Output | from `vercel.json`: `pnpm install --frozen-lockfile` / `pnpm run build:vercel` / `apps/web/dist/vercel`                   |
| Node.js Version          | 24.x (also `engines.node` in `package.json`)                                                                              |
| Function region          | `cle1` (set in `vercel.json`)                                                                                             |
| Git                      | Connect the GitHub repository; Production Branch `main`                                                                   |

### Environment variables (names only)

Set for **Preview** and **Production**. They are public, build-time values: Vite inlines them into the
shell and the broker reads the first two at runtime. They are **not** `VITE_`-prefixed.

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

- `script-src` allows `'unsafe-inline'`, as the Nitro server policy does, because `vercel.json` is static and the
  shell's two inline bootstrap scripts have build-specific hashes. The Cloudflare build pins those hashes.
  Tightening this on Vercel means moving to the Build Output API; it is a known residual, not an oversight.
- `connect-src` is `'self' https:` (the server policy) rather than a build-specific origin list.
- Hashed `/assets/*` are `public, max-age=31536000, immutable`. `/`, `index.html`, `sw.js` and `theme-boot.js` revalidate on every load
  (`max-age=0, must-revalidate`) so updates and the service worker stay fresh. `/api/auth/*` responses set `private, no-store` themselves.
- The SPA rewrite excludes `/api/*`, `/assets/*` and `/_serverFn/*`: a missing asset is a real 404.

## Previews and approval

- Every pull request and branch push to the connected repository builds a Preview deployment. Preview URLs
  are protected by **Vercel Authentication** (Standard Protection), free on Hobby: only signed-in members of the owner's
  Vercel account can open them. Leave it on.
- To show a preview to someone else, use **Share** on the deployment to create a shareable link
  (it carries a `_vercel_share` token and expires), or sign them into the account. Do not turn protection off for a preview.
- Manual previews: `vercel deploy` (no `--prod`) builds a Preview from the working tree with the Preview environment variables.
  `vercel deploy --prod` or promoting a deployment is Production and needs the owner's explicit approval each time.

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
   `node scripts/sync/configure-hosted-smtp.mjs --from noreply@<new-domain>` and then `--check`.
3. Add the new origin to Supabase's allowed URLs if the project restricts them.

## Owner approval checklist

Each step below needs an explicit owner go-ahead; none has been run.

1. Create the Vercel project and connect the repository (name, region, Node 24, Root Directory, settings above).
2. Add the Preview and Production environment variables (names above, values from the Supabase dashboard).
3. Confirm Vercel Authentication is on for Preview deployments.
4. Open a Preview and check: sign-in code flow, deep link reload (`/library`), `/_serverFn/x` is a 404,
   response headers include the CSP, the reader works offline after one load.
5. Approve the first Production deployment or promotion.
6. Later: custom domain and Resend sender.
