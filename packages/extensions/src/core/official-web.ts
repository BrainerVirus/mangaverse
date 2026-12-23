import type { ExtensionInstallMetadata } from '@app/shared';
import { isOfficialKey, type SourceTrust } from './catalog/trust.js';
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
 * The gateway plan an install may use on web. When the catalogue lists the source, only the
 * releases it approves run; the pins below cover a source it does not list. An expired
 * catalogue approves nothing new, but a release it left out stays out.
 *
 * Install confirmation verifies the signature; registration rehashes the recipe.
 */
export function officialWebGateway(
  entry: WebEntry,
  provenance: VerifiedBinding | undefined,
  trust?: SourceTrust,
): WebGateway | undefined {
  const listing = trust?.limits?.sources.find((source) => source.id === String(entry.id));
  if (trust === undefined || listing === undefined) return pinnedGateway(entry, provenance);
  const release = listing.webReleases.find((item) => item.recipeDigest === entry.checksum);
  if (release === undefined) return undefined;
  if (trust.catalog === null) return pinnedGateway(entry, provenance);
  const { manifest } = entry;
  const { publisherId } = listing.descriptor;
  if (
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
  return { required: true, version: '1.0.0', digest: release.plan };
}
