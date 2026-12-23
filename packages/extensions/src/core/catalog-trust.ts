/**
 * The app's shipped owner trust root for signed recipe descriptors (proposal
 * §S13/§4 "Installation and provenance").
 *
 * Public verification keys and key ids only: no private key material is in
 * this repository or in any built artifact. `mangaverse-slice13-reference` is
 * the reference publisher key for this slice (the same key verifies the
 * bundled MangaDex gateway policy entry); its private half was generated
 * transiently and never committed. The owner key ceremony replaces this public
 * key and re-signs the policy/catalog with an owner-controlled offline key.
 */
import type { CatalogTrustRoot } from './registry-signatures.js';

export const REFERENCE_PUBLISHER_KEY_ID = 'mangaverse-slice13-reference' as const;
export const REFERENCE_PUBLISHER_ID = 'mangaverse' as const;
export const REFERENCE_PUBLISHER_PUBLIC_KEY =
  'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k' as const;

/**
 * The private half of v1 is lost, not leaked, so nothing new can be signed with it. It stays
 * here only to verify what it already signed; the gateway no longer accepts it.
 */
export const GATEWAY_OFFICIAL_V1_KEY_ID = 'mangaverse-gateway-official-v1' as const;
export const GATEWAY_OFFICIAL_V1_PUBLIC_KEY =
  'aZb9nnEjPq5n2cADGPeS98wNBHOfER5QbeQcKSd68oI' as const;

export const GATEWAY_OFFICIAL_V2_KEY_ID = 'mangaverse-gateway-official-v2' as const;
export const GATEWAY_OFFICIAL_V2_PUBLIC_KEY =
  'odwc45S0S30tm8b71JtkyKJzhdFsII3St4o3zxQSQy4' as const;

export const OFFICIAL_CATALOG_TRUST_ROOT: CatalogTrustRoot = {
  formatVersion: 1,
  keys: [
    {
      keyId: REFERENCE_PUBLISHER_KEY_ID,
      publisherId: REFERENCE_PUBLISHER_ID,
      algorithm: 'Ed25519',
      publicKey: REFERENCE_PUBLISHER_PUBLIC_KEY,
      status: 'active',
    },
    {
      keyId: GATEWAY_OFFICIAL_V1_KEY_ID,
      publisherId: REFERENCE_PUBLISHER_ID,
      algorithm: 'Ed25519',
      publicKey: GATEWAY_OFFICIAL_V1_PUBLIC_KEY,
      status: 'active',
    },
    {
      keyId: GATEWAY_OFFICIAL_V2_KEY_ID,
      publisherId: REFERENCE_PUBLISHER_ID,
      algorithm: 'Ed25519',
      publicKey: GATEWAY_OFFICIAL_V2_PUBLIC_KEY,
      status: 'active',
    },
    {
      keyId: 'yiimadara-key-1',
      publisherId: 'yiimadara-publisher',
      algorithm: 'Ed25519',
      publicKey: 'Vy7WjYmIdx6DIm-RJn7bCdIeVTCtosmKo8_ASDUYevY',
      status: 'active',
    },
    {
      keyId: 'asura-key-1',
      publisherId: 'brainervirus',
      algorithm: 'Ed25519',
      publicKey: 'IL917j1mzwEIWc7tNKz-59dCN2CFcpAAhvLMW3npde8',
      status: 'active',
    },
    {
      keyId: 'madara-family-key-1',
      publisherId: 'madara-family-publisher',
      algorithm: 'Ed25519',
      publicKey: 'dJ9eNGjRVhxcnPH00yLLuq-kWX7mOUgr0SWJdhyKG0U',
      status: 'active',
    },
    {
      keyId: 'mangabox-key-1',
      publisherId: 'brainervirus',
      algorithm: 'Ed25519',
      publicKey: 'kB9sm2LENjOI-NvRdKRBAzRQSTroizMV0HqfHruOfso',
      status: 'active',
    },
    {
      keyId: 'remanga-key-1',
      publisherId: 'brainervirus',
      algorithm: 'Ed25519',
      publicKey: 'Ecqktk8WfXU5QwWrBOKkTmFH8JRaYXG7gMnlygrimds',
      status: 'active',
    },
  ],
  revokedKeys: [],
  revokedDigests: [],
};
