import type { AppError, ExtensionInstallMetadata } from '@app/shared';
import { createAppError } from '@app/shared';
import { claimsFor, isOfficialKey, type SourceTrust } from './catalog/trust.js';
import type { CatalogClaim } from './catalog/verify.js';
import { desktopOnlyError } from './install-policy.js';
import { signaturesEqual } from './signature-equality.js';

// Pin the signed releases reviewed for web. A family update requires review
// even if the Worker descriptor and its independent digest stay unchanged.
// Fallback for one stable release after the catalogue ships.
const releases = [
  {
    id: 'manhwaus',
    version: '1.0.0',
    publisherId: 'yiimadara-publisher',
    keyId: 'yiimadara-key-1',
    fingerprint: 'ZdBOh5FmDN5-kEBervir2c5EIDdYWBRuOQmKEqODo8o',
    digest: 'e1324b1408e745cbafbd61e646ca3bb50bca95381cc03af809dd211e79852e35',
    signature:
      'RTJ71qZoi8SF0_Eyy2v3IG1zK0otjVpYsNJVrnmPfYBtifpdpPPwxQDk9Sab3l_XP2GOOkNs3KDEOV8WZHjoAw',
    gatewayVersion: '1.0.0',
    plan: 'c1efd46b6559fa6af09298cb4211bb1247a2060406c0b0f0898e02669f2b897c',
  },
  {
    id: 'asurascans',
    version: '1.0.0',
    publisherId: 'brainervirus',
    keyId: 'asura-key-1',
    fingerprint: 'vhzOV3tCNqpT6kx9teYA_IgPF3AgeKeIRoRVhl7SC30',
    digest: '8b913e20d72f9c66896236fe692c8e831f19e5c6eae7ba3e4f9d5a49005e4a40',
    signature:
      '3pEsyhQCRpL0hwnP-MFC_NDvFuKVyk58J5iz-OqIabSUzgfMqAXacXQ6U6RAiIPbEnXRTWAqwqo-_mS1XV95DQ',
    gatewayVersion: '1.0.0',
    plan: 'cdfb2d8c9546bf0800b42abfcea5388090601db777ae4a6d548e8051ee7ec3fc',
  },
  {
    id: 'apollcomics',
    version: '1.0.0',
    publisherId: 'madara-family-publisher',
    keyId: 'madara-family-key-1',
    fingerprint: 'IcFY_PwYpYIDOlg8Zs5GhWHvsPnxLL6IpPKzYOT6C1I',
    digest: 'ec57fbedbc41bb89dde4502ab09e70e6bea4ed42bde81801f3aa33f184ff3b8d',
    signature:
      'HU_rAERMgu1efdNYtODm7ZlT2FQRZ60ysbURPtvTMAQgZ69FVSMeN9ukV10kStDNb9df1Nwkhe3-Db0nyuCjAg',
    gatewayVersion: '1.0.0',
    plan: 'cd4d294fc57dd073cffb7157c5dafac70393ed034817e93e8acfe673455183cb',
  },
  {
    id: 'mangagoku',
    version: '1.0.1',
    publisherId: 'brainervirus',
    keyId: 'mangabox-key-1',
    fingerprint: 'YHERsKHDLDx34FqqGoz2yvPFvSi-nbj_BKFvaULg6Cc',
    digest: '6777c788d3fb8611b00966cdd00289e161416a2439630052c1eeac67609c9bbd',
    signature:
      'UBbgwnkIKcG2VE4Q7_QMxXPexZhGVl4JpuEwdpBQBHuIQiNU_Yo7DNJJ0DBj_aXoLJsvBoRnzBaQod6ABEFGAg',
    gatewayVersion: '1.0.0',
    plan: 'b4732296238cfc5111acde0ebced19457dfe8f0c839627adae80ae51db09edff',
  },
];

interface VerifiedBinding {
  readonly publisherId: string;
  readonly keyId: string;
  readonly digest: string;
  readonly fingerprint: string;
}

type WebEntry = Pick<ExtensionInstallMetadata, 'manifest' | 'checksum' | 'id'>;

export interface WebGateway {
  readonly required: true;
  readonly version: string;
  readonly digest: string;
}

/**
 * The gateway plan an install may use on web. A release that an entry of its source does
 * not list never runs. For the listed ones, a current catalogue decides; the pins below cover
 * a source without a readable entry, and an expired catalogue, which approves nothing itself.
 *
 * Install confirmation verifies the signature; registration rehashes the recipe.
 */
export function officialWebGateway(
  entry: WebEntry,
  provenance: VerifiedBinding | undefined,
  trust?: SourceTrust,
): WebGateway | undefined {
  if (!isListedForWeb(entry, claimsFor(trust, String(entry.id)))) return undefined;
  const listing = trust?.catalog?.sources.find((source) => source.id === String(entry.id));
  if (trust === undefined || listing === undefined) return pinnedGateway(entry, provenance);
  const release = listing.webReleases.find((item) => item.recipeDigest === entry.checksum);
  const { manifest } = entry;
  const { publisherId } = listing.descriptor;
  if (
    release === undefined ||
    manifest.recipe === undefined ||
    manifest.signature === undefined ||
    String(manifest.id) !== listing.id ||
    manifest.checksum !== release.recipeDigest ||
    manifest.source.publisher !== publisherId ||
    provenance?.publisherId !== publisherId ||
    provenance.digest !== release.recipeDigest ||
    !isOfficialKey(provenance, trust)
  )
    return undefined;
  return { required: true, version: release.gatewayVersion, digest: release.gatewayDigest };
}

function isListedForWeb(
  { checksum }: Pick<WebEntry, 'checksum'>,
  claims: readonly CatalogClaim[],
): boolean {
  return claims.every((claim) => checksum !== undefined && claim.webDigests.includes(checksum));
}

/** Why web may not run a recipe that has no gateway plan. */
export function webRefusal(
  entry: Pick<WebEntry, 'id' | 'checksum'>,
  trust?: SourceTrust,
): AppError {
  const claims = claimsFor(trust, String(entry.id));
  const expired = trust?.catalog === null && claims.length > 0 && isListedForWeb(entry, claims);
  if (!expired) return desktopOnlyError();
  return createAppError({
    code: 'extensions.source.catalog_expired',
    message: 'The saved source catalogue has expired, so it no longer approves this source.',
    details: { providerId: String(entry.id) },
  });
}

function pinnedGateway(
  entry: WebEntry,
  provenance: VerifiedBinding | undefined,
): WebGateway | undefined {
  const { manifest } = entry;
  const release = releases.find((item) => item.id === entry.id && item.digest === entry.checksum);
  if (
    !release ||
    manifest.recipe === undefined ||
    manifest.id !== release.id ||
    manifest.version !== release.version ||
    manifest.checksum !== release.digest ||
    !signaturesEqual(manifest.signature, release.signature) ||
    manifest.source.publisher !== release.publisherId ||
    provenance?.publisherId !== release.publisherId ||
    provenance.digest !== release.digest ||
    provenance.keyId !== release.keyId ||
    provenance.fingerprint !== release.fingerprint
  )
    return undefined;
  return { required: true, version: release.gatewayVersion, digest: release.plan };
}
