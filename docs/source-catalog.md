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
| Known catalogue key, valid signature                           | `key_unknown`, `signature_invalid`           |
| Format 1                                                       | `format_unsupported` (ask for an app update) |
| Envelope fields                                                | `invalid`                                    |
| The app's own channel                                          | `wrong_channel`                              |
| `expiresAt`, when present                                      | `expired`                                    |
| Revision not lower than the last accepted one                  | `revision_rollback`                          |
| Same revision, same content                                    | `revision_conflict`                          |
| Publisher key ids are unique and do not redefine a shipped key | `key_conflict`                               |

If the runtime has no Ed25519, the result is `extensions.catalog.crypto_unsupported`. It never skips the check.

After that, each source is checked alone. A bad one is left out of `sources` and listed in `rejected` with its
reason. The publisher must refuse to publish while `rejected` is not empty.

Save the returned `floor` together with the exact envelope text, per channel, and pass it to every later call.

### Unknown fields

| Where                               | Signed unknown field                                               |
| ----------------------------------- | ------------------------------------------------------------------ |
| Envelope, source entry, web release | Accepted and dropped, so new optional fields do not break old apps |
| Publisher key                       | The whole catalogue is refused                                     |
| Descriptor                          | That source is hidden                                              |

An unknown field added after signing always fails, because it breaks the signature.

### `expiresAt`

Optional. An expired catalogue is refused from the cache too, so a device that stays offline past that date loses
the store and its web approvals. Leave it out unless that is wanted.

## Creating the keys (owner only)

Two keys: `mangaverse-catalog-v1` signs normally; `mangaverse-catalog-backup-v1` stays offline and is used only if
the first one leaks or is lost. They are not the gateway key or a recipe family key. Do this on your own computer,
never in CI, a chat or an agent session.

1. Create each key. The command asks nothing, refuses to overwrite a file, and prints only the public key.

   ```sh
   mkdir -p -m 700 ~/mangaverse-keys
   node -e '
   const { generateKeyPairSync } = require("node:crypto");
   const { publicKey, privateKey } = generateKeyPairSync("ed25519");
   require("node:fs").writeFileSync(process.argv[1],
     privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
   console.log(publicKey.export({ format: "jwk" }).x);
   ' ~/mangaverse-keys/mangaverse-catalog-v1.pem
   ```

   Run the `node` command again with `mangaverse-catalog-backup-v1.pem` for the backup.

2. Add the two printed public keys to `SOURCE_CATALOG_PUBLIC_KEYS` in `public-keys.ts`, through a normal PR:

   ```ts
   { keyId: 'mangaverse-catalog-v1', role: 'active', publicKey: '…' },
   { keyId: 'mangaverse-catalog-backup-v1', role: 'backup', publicKey: '…' },
   ```

3. When the publishing workflow exists, store the active key in its GitHub environment, reading it from the file
   so it never appears in the shell history:

   ```sh
   gh secret set CATALOG_SIGNING_KEY --repo <owner>/mv-recipes-directory --env production \
     < ~/mangaverse-keys/mangaverse-catalog-v1.pem
   ```

   The environment must require your approval. Every environment that holds this key can sign a stable
   catalogue, so a nightly environment with the same key needs the same protection.

4. Copy both files to offline storage you control, check that the copies open, then delete the folder. Never put
   the backup key in GitHub.

To recover from a leak, publish with the backup key at a higher revision, then ship an app version without the
leaked key. Until people install that version, their app still accepts the leaked key.
