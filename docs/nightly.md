# Nightly builds and install scripts

Nightly is the active channel. Stable is built from a `vX.Y.Z` tag later; it is not
published on a schedule. The desktop installer nightly and the hosted web nightly share
the same workflow and schedule, but deploy to different surfaces.

## Channels

| Channel | How it is built                                                                    | Version / tag                                                                                           | GitHub release          |
| ------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------- |
| Nightly | `.github/workflows/nightly.yml`, daily at 04:17 UTC or manual dispatch from `main` | next patch + `-nightly.YYYYMMDD.<run>`, e.g. `0.0.4-nightly.20261108.12` / `v0.0.4-nightly.20261108.12` | pre-release, not latest |
| Stable  | `.github/workflows/release.yml` on a `vX.Y.Z` tag                                  | `X.Y.Z` / `vX.Y.Z`                                                                                      | pre-release             |

The daily nightly only publishes when `main` moved: if the newest nightly tag still points at the
current `main` commit, the run is skipped, finishes green and says so in its summary; dispatch the
workflow with `force` to publish anyway.

The stable channel means the newest tag that is not a nightly. Every release so far is published
as a GitHub pre-release, so the scripts list releases and filter instead of using
`/releases/latest`, which ignores pre-releases.

Nightly releases are immutable and never overwrite stable. Every nightly has the installers,
`SHA256SUMS`, build-provenance attestations and the two install scripts.

## Web nightly channel

`.github/workflows/nightly.yml` also carries the `web-nightly` job, which deploys the served web app from
`main` HEAD to a **separate Vercel project**, `mangaverse-web-nightly`, at
<https://nightly.mangaverse.moe> (the older <https://mangaverse-web-nightly.vercel.app> keeps working). It runs on the same 04:17 UTC schedule and manual
`workflow_dispatch` as the desktop nightly, only from `main`, and honors the same `prepare` skip decision:
when the desktop nightly has nothing new to publish, the web nightly is skipped too; dispatch with `force`
to publish anyway. `web-nightly` requires a green `CI` push run on `main` for the exact commit before it
deploys.

The deploy uses the pinned prebuilt Vercel CLI flow: `vercel pull --yes --environment=production`,
`vercel build --prod`, `node scripts/check-vercel-config.mjs --output apps/web/dist/vercel`,
`vercel deploy --prebuilt --prod`, then `scripts/probe-vercel-web.sh "$WEB_NIGHTLY_URL"` (shell + CSP/HSTS,
404s, `/_serverFn` no-store, broker CSRF refusal). The preflight fails and names any missing secret or
variable without printing values. **Nightly is ahead of production:** the production project
`mangaverse-web` (<https://mangaverse-web.vercel.app>) no longer auto-deploys from `main`; it deploys only
on a release tag or explicit manual promotion via `.github/workflows/web-release.yml` (see
[`release.md`](release.md) and [`vercel-deploy.md`](vercel-deploy.md)).

The job builds with `MANGAVERSE_CHANNEL=nightly` and the desktop nightly's version, which Vite bakes into
the bundle. `web-release.yml` pins `MANGAVERSE_CHANNEL=stable`; a missing or unknown value is stable, so
previews and local builds are stable too. Both step values win over the Vercel project environment. The
desktop app reads its channel from its own version (`-nightly.`). For source compatibility checks, a
nightly counts as the release it leads to: `0.2.2-nightly.*` satisfies a minimum of `0.2.2`.

### Nightly and production services

Since 2026-12-24 nightly shares no backend with production, so a migration, function, gateway or auth change can be
proven there first. Everything is on free plans.

| Part              | Nightly                                                        | Production                                          |
| ----------------- | -------------------------------------------------------------- | --------------------------------------------------- |
| Site              | `nightly.mangaverse.moe`, `mangaverse-web-nightly.vercel.app`  | `mangaverse-web.vercel.app`                         |
| Vercel project    | `mangaverse-web-nightly`                                       | `mangaverse-web`                                    |
| Supabase project  | `mangaverse-nightly` (`fcnppyxxulfgrgoehkmh`)                  | `mangaverse` (`njczymadjemeswqrakvw`)               |
| Gateway Worker    | `mangaverse-gateway-nightly`, `gateway-nightly.mangaverse.moe` | `mangaverse-gateway`, `*.workers.dev`               |
| Gateway requests  | 10,000 a day                                                   | 90,000 a day                                        |
| Catalogue channel | `nightly`                                                      | `stable`                                            |
| Email sender      | `noreply@mangaverse.moe`                                       | `noreply@cristhoferpincetti.dev`, until it is moved |

- **Accounts are separate.** Someone with a production account needs an invite on nightly too, and nothing syncs between
  the two. The browser also keeps a separate library for each address.
- `gateway.mangaverse.moe` is kept for production. The nightly name is one level deep because the zone's free certificate
  covers `*.mangaverse.moe` but not `*.nightly.mangaverse.moe`.
- Supabase pauses a free project after about a week without use. If nightly sign-in stops answering, restore the project
  in its dashboard.
- The desktop nightly has no sync configuration, so it uses neither Supabase project.

**Changing the nightly backend** (from the repository root; `wrangler` from `gateway/`):

```sh
supabase db push --remote=fcnppyxxulfgrgoehkmh --dry-run   # then again without --dry-run
supabase functions deploy accounts --remote=fcnppyxxulfgrgoehkmh --use-api
npx wrangler@4.172.1 deploy --env nightly
```

The owner's computer keeps the nightly keys in `~/.config/mangaverse/nightly.env`, outside the repository: the Supabase
address and keys, the gateway `HEALTH_TOKEN` and the Resend key for `mangaverse.moe`. To run an owner script against nightly, load that file; its values win
over `.env.local`, which is production's:

```sh
node --env-file=$HOME/.config/mangaverse/nightly.env scripts/sync/manage-invites.mjs list --hosted
```

The Vercel setup, environment table and rollback are in [`vercel-deploy.md`](vercel-deploy.md).

### Daily gateway source health check

Each official recipe repository runs `.github/workflows/source-health.yml` (generated by
`pnpm recipe:health-kit <repo>...` from `scripts/recipe-health/`) once a day on `schedule` and on
manual `workflow_dispatch` (never on pull requests, so a site outage cannot block PR CI).

- **Path tested.** Every web-enabled recipe runs through `gateway-nightly.mangaverse.moe` by default
  using the bundled `scripts/recipe-test.mjs --image --gateway`: `search`, `detail`, `chapters`,
  `pages`, one `page` image and one `cover` (~6 gateway requests per source per day, well within
  nightly's 10,000 daily request budget).
- **Issues.** Two consecutive failed runs open one assigned issue in the recipe repository naming
  the source, operation, error code or HTTP status, and workflow run URL; gateway policy refusals
  are distinguished from upstream site outages. Repeat failures update the same issue without
  duplicates, and a passing run closes it. Gateway auth or budget errors fail the workflow run
  without blaming any source.
- **Secrets and configuration.** Add one repository secret on each web recipe repository — never
  exposed to the issue-reporting step:
  - `MANGAVERSE_GATEWAY_SIGNIN`: JSON credentials of a dedicated invited nightly test account:
    `{"url":"https://fcnppyxxulfgrgoehkmh.supabase.co","anonKey":"<nightly anon key>","email":"<test email>","password":"<test password>"}`.
    The check step signs in, registers its session, runs the recipes and logs out.
  - Alternatively, `MANGAVERSE_GATEWAY_TOKEN` accepts a pre-minted short-lived bearer token for
    manual runs.
  - Optional repository variable `MANGAVERSE_GATEWAY_URL` selects another `https://` gateway,
    `nightly` (default), or `direct` for desktop-only repositories. Individual desktop-only recipes
    can also opt out with `{ "<file>.recipe.json": { "gateway": false } }` in `source-health.json`.

## Install without admin

macOS (Apple Silicon) and Linux (x64):

```sh
curl -fsSL https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.sh | sh
```

Windows (x64, PowerShell 5.1+):

```powershell
irm https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.ps1 | iex
```

The scripts:

- resolve the newest release on the selected channel (`nightly` by default);
- verify the downloaded artifact against the release's `SHA256SUMS`;
- install per-user: `~/Applications/MangaVerse.app` on macOS,
  `~/.local/share/mangaverse` on Linux, `%LOCALAPPDATA%\Programs\MangaVerse` on Windows;
- create a user launcher (and a Linux desktop entry / Windows Start Menu shortcut);
- write a receipt used by `update`, `status` and `uninstall`.

No `sudo` and no paid Apple/Windows account are used.

## Update

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.sh | sh -s -- update
```

Windows PowerShell:

```powershell
$s = [scriptblock]::Create((irm https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.ps1)); & $s -Action update
```

`update` is the same verified install flow and keeps local library data. It is also what the
app runs for an in-app update (below). An update stays in the directory the receipt recorded
(macOS/Linux); on Windows the app passes its own install directory, and a manual `update` of a
custom `-InstallDir` needs the same flag.

`--staged DIR` (`-Staged DIR` on Windows) installs a release the app already downloaded: DIR holds the
asset and `SHA256SUMS`, and the same checksum check decides whether it installs, so a staged file is no
more trusted than a downloaded one. The app uses it to show real download progress. The script accepts
only a directory the app made: it resolves the path first (so `..` and links cannot rename it), requires
the name to start with `mangaverse-staged-`, and on macOS and Linux that it is yours and not writable by
others. It copies the two files into its own private temporary directory and verifies and installs that
copy, so nothing can change them between the check and the install. It removes DIR afterwards, and
only a directory that passed those checks.

The supported case is a directory the app creates under its own per-user temporary directory or under
a sticky one such as `/tmp`. On macOS and Linux the script also refuses a parent that other users can
write to without the sticky bit, and a path containing a newline. These are checks on a path, not a
guarantee against someone who can replace directories while the script runs (a writable ancestor, ACLs,
or the same user); do not point `--staged` at a directory you do not control.

## In-app nightly updates

A nightly installed by these scripts is self-updating. The app checks GitHub Releases about 30
seconds after startup and every six hours; it only offers a newer nightly, and it holds the
prompt while a chapter is open, exactly like the existing update flow. Accepting the prompt
quits the app, runs a copy of the bundled installer with `update --version <tag>` (staged in
the temp directory so replacing the bundle cannot delete a running script), and relaunches
after the same checksum verification as a manual update.

This is the workaround for having no paid signing account: macOS cannot use Squirrel.Mac with
an ad-hoc build, so the installer replaces the bundle instead of the built-in updater.
Integrity rests on HTTPS plus the release `SHA256SUMS`; there is no signed update feed. Only
script-installed nightlies self-update: a DMG/NSIS/manual install and every stable build keep
the manual path.

The app quits before the script downloads, so a failed download leaves the old bundle untouched:
relaunch it and retry. A successful run replaces the app in place and relaunches it.

Builds from before the script installer (0.0.1–0.0.3) cannot update themselves at all; install
once with the command above to move onto the nightly channel.

## Uninstall

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.sh | sh -s -- uninstall
```

Windows PowerShell:

```powershell
$s = [scriptblock]::Create((irm https://raw.githubusercontent.com/BrainerVirus/mangaverse/main/scripts/install/install.ps1)); & $s -Action uninstall
```

Uninstall keeps the local library, settings and backups by default. Add `--purge-data` /
`-PurgeData` to remove the app's Electron user-data folder as well. The current package name is
`@app/desktop`, so that folder is `Application Support/@app/desktop` on macOS,
`%APPDATA%\@app\desktop` on Windows and `~/.config/@app/desktop` on Linux; the script also
removes a `MangaVerse` folder for forward compatibility.

## Signing caveats

The builds are unsigned. macOS is ad-hoc signed so Apple Silicon can launch it; it is not
notarized. Windows has no Authenticode signature. Downloads made through `curl`/PowerShell do
not carry the browser quarantine/Mark-of-the-Web, so the scripts avoid those first-run warnings.
A browser-downloaded installer still triggers Gatekeeper or SmartScreen; on macOS use
**System Settings → Privacy & Security → Open Anyway**. Do not disable Gatekeeper, SmartScreen
or Smart App Control globally.

Windows 11 Smart App Control may refuse an unsigned app with no per-app override. That is an
OS policy, not something the installer can or should bypass.

## Limits

- macOS: arm64 only; no Intel build.
- Windows/Linux: x64 only.
- The nightly workflow does not replace the stable release workflow; stable still requires a
  version bump and a `vX.Y.Z` tag.
- The current update path is the installer script. A signed in-app update feed is not enabled.
