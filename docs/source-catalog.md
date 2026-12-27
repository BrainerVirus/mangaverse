# Source catalogue

The signed list of sources the provider store shows (#788). Code: `packages/extensions/src/core/catalog`.
The app downloads and saves it, installed sources follow it, and the Store screen at `/extensions` shows it. While `public-keys.ts` lists no key for a channel, every catalogue of that channel is
refused.

## Signing

- Signed text: `mangaverse.catalog.v1`, a newline, then the document without `signature` as JSON with sorted
  keys and no whitespace. The signature is Ed25519, base64url without padding.
- The signature covers every field, including ones this version of the app does not know.
- `mangaverse.catalog.v1`, `formatVersion`, `keyId` and `signature` must stay the same in future formats. An old
  app needs them to authenticate a newer catalogue before it asks for an update.
- `packages/extensions/src/core/__tests__/golden-source-catalog.json` is a signed example. Another
  implementation of the signer can be checked against its `signingTextDigest`.

## Verification order

`verifySourceCatalog(text, { channel, floor })` stops at the first failure and returns
`extensions.source_catalog.<reason>`. The caller keeps the catalogue it already had.

| Step                                                           | Reason on failure                            |
| -------------------------------------------------------------- | -------------------------------------------- |
| 512 KB limit, in bytes                                         | `too_large`                                  |
| One JSON object with a format, key id and signature            | `invalid`                                    |
| Known key for the app's channel, valid signature               | `key_unknown`, `signature_invalid`           |
| Format 1                                                       | `format_unsupported` (ask for an app update) |
| Envelope fields                                                | `invalid`                                    |
| Catalogue names the app's own channel                          | `wrong_channel`                              |
| `expiresAt`, when present                                      | `expired`                                    |
| The saved floor is readable and belongs to this channel        | `floor_invalid`                              |
| Not the active key after a backup catalogue was accepted       | `key_retired`                                |
| Revision not lower than the last accepted one                  | `revision_rollback`                          |
| Same revision, same content                                    | `revision_conflict`                          |
| Publisher key ids are unique and do not redefine a shipped key | `key_conflict`                               |

If the runtime has no Ed25519, the result is `extensions.catalog.crypto_unsupported`. It never skips the check.

After that, each source is checked alone. A bad one is left out of `sources` and listed in `rejected` with its
reason. The publisher must refuse to publish while `rejected` is not empty.

Save the returned `floor` (revision, digest and signing key id) together with the exact envelope text, per channel,
and pass it to every later call. Pass `null` only when no catalogue was ever accepted. A damaged floor is refused as
`floor_invalid`; do not turn it into `null`, because that would allow a rollback. A floor signed by a key of the other
channel counts as damaged. `store.ts` does all of this, see [On the device](#on-the-device).

The two revision checks compare catalogues signed by keys with the same role. A catalogue signed by the backup key
replaces one signed by the active key at any revision, see [Recovering from a leak](#recovering-from-a-leak). A floor
signed by a key this app version no longer ships is ignored.

### Unknown fields

| Where                               | Signed unknown field                                               |
| ----------------------------------- | ------------------------------------------------------------------ |
| Envelope, source entry, web release | Accepted and dropped, so new optional fields do not break old apps |
| Publisher key                       | The whole catalogue is refused                                     |
| Descriptor                          | That source is hidden                                              |

An unknown field added after signing always fails, because it breaks the signature.

Old apps ignore a new field without saying so. A field that **restricts** something, such as an age limit, a blocked
region or a minimum app version, must therefore come with a new `formatVersion`; otherwise old apps show or allow what
it was meant to stop. Only fields that are safe to ignore may be added to format 1.

### Rules for the publisher (S5)

- Refuse to publish a document with any field format 1 does not define. The app drops such a field silently, so a
  typing mistake would otherwise go out signed and have no effect. `verifySourceCatalog` does not report it.
- `revokedKeys` and `revokedDigests` hold at most 128 entries each. One more makes every app refuse the whole
  catalogue as `invalid`. Fail the build before that and warn when a list gets close. Do not drop old entries to make
  room, because that lifts their revocation; raising the limit needs an app release first.
- `webReleases` must be empty unless `platforms` includes `web`; otherwise the source is hidden.

### On the device

`core/catalog/store.ts` keeps one `app_settings` value, `extensions.catalog.snapshot`. It stays on the device, out of
sync and backups, and signing out does not remove it. For each channel it holds the exact envelope, `fetchedAt` and the
floor, and every read verifies the envelope again.

- **When it asks.** After each sync pass (start, focus, reconnect, every few minutes), but only if the saved catalogue
  was confirmed six hours ago or more. Right after signing in, and through `refreshSourceCatalogNow`, always. After a
  failure the automatic requests back off from 30 seconds to 30 minutes.
- **Who asks.** `fetchSourceCatalog` in `@app/db` runs where the token lives and returns the envelope only. It does not
  hold up other local calls while it waits for the network. Only `refreshSourceCatalogNow` may refresh the session
  token; automatic requests use the one the sync pass left.
- **Failures.** Anything but a verified catalogue leaves the saved one in place and shows no message. A catalogue in a
  newer format sets `needsAppUpdate`, which stays until the app can read that format or a readable one arrives.
- **Damaged floor.** It is rebuilt from the saved envelope, verified again; an expired one works too. The same happens
  when the floor is readable but has an unknown key or a lower revision than the envelope. If the envelope is
  also unusable, the device starts over like a new install, because refusing would lock it out for good.
- **Damaged envelope.** The floor still applies, and the next request asks for a full copy.

### What it changes for installed sources

`core/catalog/trust.ts` combines the saved catalogue with the keys shipped in the app. A source belongs to an entry when
both the id and the publisher match.

| In the catalogue                             | Effect                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A family key                                 | Official while the current catalogue lists it, checked by fingerprint                                         |
| `revokedKeys`, `revokedDigests`, revoked key | The source is revoked: no new calls, no installs                                                              |
| `status: "paused"`                           | No new calls, installs or updates; stored chapters stay readable. Also covers an exact unsigned copy          |
| `descriptor.digest`, `webReleases`           | The only releases of that source that can be installed                                                        |
| `webReleases`                                | The only releases that run on web. A source without an entry falls back to the four pins in `official-web.ts` |
| `descriptor.version`                         | Updates come from comparing it; only a newer release is fetched, and it must have the listed digest           |

- **No usable catalogue** (never fetched, damaged, unknown key): only the shipped keys and pins count, and updates ask each
  source's own URL as before. Installed sources keep running.
- **Hidden entries.** An entry the app refuses (unknown `status`, descriptor out of date, repeated id) approves nothing, but
  its source keeps its limits. The app reads the id, publisher, digests and pause from it and uses them only to refuse: a
  release it does not list cannot be installed and does not run on web, not even a pinned one. A digest that cannot be
  read counts as not listed, a publisher that cannot be read covers every publisher, and every copy of a repeated entry
  must list the release. An entry without any readable id limits nothing, because nothing says which source it is about.
- **Unsigned copies.** On desktop, an unsigned copy of a paused release is paused too. Any edit to the recipe changes its
  digest and makes it the reader's own recipe, which a pause does not cover.
- **Revocation limit.** The app checks its own revocations and the catalogue's as one list, with at most 128 key ids and
  128 digests. A key in `publisherKeys` with `status: "revoked"` counts as a key id. Past the limit every signed install
  and update is refused; installed sources keep running and revoked ones stay stopped. So `revokedKeys` plus revoked
  `publisherKeys` plus the app's own list must stay within 128, and the same goes for the digests.
- **Key id conflicts.** If the device already pinned another key under the same id, the catalogue's key is ignored there.
- **Web.** A recipe without web approval is refused when it is installed and again when it is registered.

### `expiresAt`

Optional. An expired catalogue approves nothing: a device that stays offline past that date loses the store, the family
keys that are not shipped in the app and the web approvals. What it revoked, paused or left out still holds, and no
updates are offered until a newer one arrives. On web, a source it had approved says that the source list is out of date,
not that it is only for desktop. Leave it out unless that is wanted.

## Publishing

`scripts/sync/publish-catalog.mjs` verifies a signed envelope with the app's code and keys, then uploads it. The
server side is in [`supabase/README.md`](../supabase/README.md#source-catalogue).

## Creating the keys (owner only)

Each channel has its own two keys, so whoever can sign for nightly cannot sign for stable:

| Channel | Active key, signs normally      | Backup key, stays offline              |
| ------- | ------------------------------- | -------------------------------------- |
| Stable  | `mangaverse-catalog-v1`         | `mangaverse-catalog-backup-v1`         |
| Nightly | `mangaverse-catalog-nightly-v1` | `mangaverse-catalog-nightly-backup-v1` |

A backup key is used only if the active key of its channel leaks or is lost. All four are different keys, and none of
them is the gateway key or a recipe family key.

Run this once, in your own terminal, signed in to `gh` as an admin of `mv-recipes-directory`. Never let CI or an agent
run it. Without `--dry-run` it stops when `CI` is set or when it is not attached to a terminal, but that only prevents
accidents: an agent that has a terminal passes the check.

```sh
pnpm catalog:setup-keys --dry-run # shows what it would do, changes nothing
pnpm catalog:setup-keys
```

It does this, in order:

1. Creates the four private keys in `~/mangaverse-keys`, readable only by you.
2. Writes the public keys to `public-keys.ts`.
3. Creates the GitHub environments `production` (stable) and `nightly`. Both accept only the `main` branch, and
   `production` needs your approval.
4. Stores each active key as `CATALOG_SIGNING_KEY` in the environment of its own channel. Backup keys are never uploaded.

Then follow the steps it prints:

1. In the [environment settings](https://github.com/BrainerVirus/mv-recipes-directory/settings/environments) of
   `production`, untick "Allow administrators to bypass configured protection rules" and save. GitHub ticks it for new
   environments, and while it is ticked an admin can skip the approval. The script only reads this setting; it asks
   again on each run until it is off.
2. Copy the folder to offline storage, check the copy and delete the folder.
3. Open a PR with `public-keys.ts`.

If it fails part way, run the same command again; it keeps the keys it already made and deletes temporary key files a
killed run left behind. It never replaces anything, with one exception described below. If an
environment has other settings, or a secret or public key is already there that it did not write, it stops before
changing anything and says what it found.

GitHub cannot show a stored secret, so `setup-progress.json` in the key folder records which ones the script stored. It
holds nothing private. An upload is recorded as pending before it starts. If the run stops before GitHub confirms it,
the next run stores the same key again, replacing whatever secret is in that environment by then. Keep the key folder
until a run ends with "Done". If `setup-progress.json` is lost, the script refuses the secret it finds; if you are sure
it came from this setup, delete it with the command shown and run the setup again.

It also stops when `NODE_DEBUG` covers `child_process`, because Node would then print the private keys.

### By hand

Only if the command cannot be used. Never in CI, a chat or an agent session.

1. For each of the four ids, create a key. This refuses to overwrite a file and prints only the public key:

   ```sh
   mkdir -p -m 700 ~/mangaverse-keys
   node -e '
   const { publicKey, privateKey } = require("node:crypto").generateKeyPairSync("ed25519");
   require("node:fs").writeFileSync(process.argv[1],
     privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
   console.log(publicKey.export({ format: "jwk" }).x);
   ' ~/mangaverse-keys/<key id>.pem
   ```

2. Add each public key to its channel in `public-keys.ts` as `{ keyId, role, publicKey }`, with the role `active` or
   `backup`.
3. In the repository settings, create the two environments as described above, and untick the admin bypass of
   `production`.
4. Store each active key, reading it from the file so it never appears in the shell history. Never store the stable key
   in `nightly` or as a repository secret, because nightly jobs could then sign for stable:

   ```sh
   gh secret set CATALOG_SIGNING_KEY --repo BrainerVirus/mv-recipes-directory --env <environment> \
     < ~/mangaverse-keys/<active key id>.pem
   ```

5. Copy the files to offline storage, check the copies, delete the folder and open the PR. A backup key goes to GitHub
   only when it becomes the active key after a leak.

## Recovering from a leak

Whoever holds the leaked key can sign the highest possible revision, so a higher number cannot win. The backup key wins
instead: a device accepts a backup-signed catalogue over any active-signed one, and from then on refuses the active key
as `key_retired`. The other channel has its own keys and is not affected. Backup-signed catalogues follow the normal revision rules among themselves.

1. Remove the attacker's catalogues from the server, so a high revision does not block the next publish. The SQL is in
   [`supabase/README.md`](../supabase/README.md#source-catalogue). Note the revisions you remove.
2. Publish with the backup key of that channel. Use a revision above your last real one that none of the removed
   catalogues used: a device that already holds that number is told nothing changed. Every later catalogue must be
   signed with the backup key too.
3. Ship an app version without the leaked key. Give the old backup key the role `active` and add a new offline key as
   `backup`. Never use a key id again, not even for a replacement key: devices remember who signed their last catalogue
   by that id, so a reused one would pass for the leaked key or the key it replaced. Do not add a new `active` key while the old backup keeps its role: devices that recovered would refuse it.

A device that has not received the recovery catalogue, including a new install of an old version, still accepts the
leaked key until it does or until it updates.

Never sign anything else with the backup key, not even a test: anyone could replay that catalogue to retire the active
key.
