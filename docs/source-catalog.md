# Source catalogue

The signed list of sources the provider store shows (#788). Code: `packages/extensions/src/core/catalog`.
Nothing in the app reads it yet, and no catalogue key exists yet: until the owner adds one to
`public-keys.ts`, every catalogue is refused.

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
| The saved floor is readable                                    | `floor_invalid`                              |
| Not the active key after a backup catalogue was accepted       | `key_retired`                                |
| Revision not lower than the last accepted one                  | `revision_rollback`                          |
| Same revision, same content                                    | `revision_conflict`                          |
| Publisher key ids are unique and do not redefine a shipped key | `key_conflict`                               |

If the runtime has no Ed25519, the result is `extensions.catalog.crypto_unsupported`. It never skips the check.

After that, each source is checked alone. A bad one is left out of `sources` and listed in `rejected` with its
reason. The publisher must refuse to publish while `rejected` is not empty.

Save the returned `floor` (revision, digest and signing key id) together with the exact envelope text, per channel,
and pass it to every later call. Pass `null` only when no catalogue was ever accepted. A damaged floor is refused as
`floor_invalid`; do not turn it into `null`, because that would allow a rollback.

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

### `expiresAt`

Optional. An expired catalogue is refused from the cache too, so a device that stays offline past that date loses
the store and its web approvals. Leave it out unless that is wanted.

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
them is the gateway key or a recipe family key. Do this on your own computer, never in CI, a chat or an agent session.

1. Create the four keys. The command asks nothing, refuses to overwrite a file, and prints only the public keys.

   ```sh
   mkdir -p -m 700 ~/mangaverse-keys
   for id in mangaverse-catalog-v1 mangaverse-catalog-backup-v1 \
     mangaverse-catalog-nightly-v1 mangaverse-catalog-nightly-backup-v1; do
     node -e '
     const { generateKeyPairSync } = require("node:crypto");
     const { publicKey, privateKey } = generateKeyPairSync("ed25519");
     require("node:fs").writeFileSync(process.argv[1],
       privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
     console.log(process.argv[2], publicKey.export({ format: "jwk" }).x);
     ' ~/mangaverse-keys/"$id".pem "$id"
   done
   ```

2. Add the printed public keys to `SOURCE_CATALOG_PUBLIC_KEYS` in `public-keys.ts`, through a normal PR:

   ```ts
   {
     stable: [
       { keyId: 'mangaverse-catalog-v1', role: 'active', publicKey: '…' },
       { keyId: 'mangaverse-catalog-backup-v1', role: 'backup', publicKey: '…' },
     ],
     nightly: [
       { keyId: 'mangaverse-catalog-nightly-v1', role: 'active', publicKey: '…' },
       { keyId: 'mangaverse-catalog-nightly-backup-v1', role: 'backup', publicKey: '…' },
     ],
   }
   ```

3. When the publishing workflow exists, store each active key in the GitHub environment of its own channel, reading
   it from the file so it never appears in the shell history:

   ```sh
   gh secret set CATALOG_SIGNING_KEY --repo <owner>/mv-recipes-directory --env production \
     < ~/mangaverse-keys/mangaverse-catalog-v1.pem
   gh secret set CATALOG_SIGNING_KEY --repo <owner>/mv-recipes-directory --env nightly \
     < ~/mangaverse-keys/mangaverse-catalog-nightly-v1.pem
   ```

   The `production` environment must require your approval. Never store the stable key in the nightly environment or
   as a repository secret, because nightly jobs could then sign for stable.

4. Copy all four files to offline storage you control, check that the copies open, then delete the folder. Never put
   a backup key in GitHub, except when it becomes the active key after a leak.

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
   `backup`. Do not add a new `active` key while the old backup keeps its role: devices that recovered would refuse it.

A device that has not received the recovery catalogue, including a new install of an old version, still accepts the
leaked key until it does or until it updates.

Never sign anything else with the backup key, not even a test: anyone could replay that catalogue to retire the active
key.
