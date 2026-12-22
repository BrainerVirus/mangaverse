/**
 * Public keys that may sign the source catalogue: the active key and the
 * offline backup. Public halves only; the owner creates both keys by following
 * docs/source-catalog.md.
 *
 * The list is empty until the owner has made them, so every catalogue is
 * refused as `extensions.source_catalog.key_unknown`. Never put a test key here.
 */
export interface SourceCatalogPublicKey {
  readonly keyId: string;
  readonly role: 'active' | 'backup';
  /** Raw 32-byte Ed25519 public key, base64url. */
  readonly publicKey: string;
}

export const SOURCE_CATALOG_PUBLIC_KEYS: readonly SourceCatalogPublicKey[] = [];
