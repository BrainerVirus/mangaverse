/**
 * Public keys that may sign the source catalogue. Each channel has its own
 * active key and offline backup, so whoever can sign for nightly cannot sign
 * for stable. Public halves only; the owner creates the keys by following
 * docs/source-catalog.md.
 *
 * The lists are empty until the owner has made them, so every catalogue is
 * refused as `extensions.source_catalog.key_unknown`. Never put a test key here.
 */
import type { SourceCatalogChannel } from './schema.js';

export interface SourceCatalogPublicKey {
  readonly keyId: string;
  readonly role: 'active' | 'backup';
  /** Raw 32-byte Ed25519 public key, base64url. */
  readonly publicKey: string;
}

/** Never list one key under both channels. */
export type SourceCatalogKeys = Readonly<
  Record<SourceCatalogChannel, readonly SourceCatalogPublicKey[]>
>;

export const SOURCE_CATALOG_PUBLIC_KEYS: SourceCatalogKeys = { stable: [], nightly: [] };
