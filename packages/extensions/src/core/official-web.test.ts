import { createSqlJsHarness } from '@app/db/testing';
import { parseRecipeDocument } from '@app/extensions-sdk';
import { describe, expect, it } from 'vitest';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
} from './__tests__/signed-fixture.js';
import { refreshSourceCatalog, sealSourceCatalog } from './catalog/index.js';
import { loadSourceTrust, type SourceTrust } from './catalog/trust.js';
import { OFFICIAL_CATALOG_TRUST_ROOT } from './catalog-trust.js';
import { officialWebGateway } from './official-web.js';
import { emptyCatalogTrustState, publisherKeyFingerprint } from './registry-signatures.js';

const OFFICIAL_CASES = [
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
] as const;

interface OfficialCase {
  readonly id: string;
  readonly version: string;
  readonly publisherId: string;
  readonly keyId: string;
  readonly fingerprint: string;
  readonly digest: string;
  readonly signature: string;
  readonly plan: string;
}

function makeEntry(item: OfficialCase) {
  const manifest: ProviderManifest = {
    id: toProviderId(item.id),
    name: item.id,
    version: item.version,
    languages: ['en'],
    capabilities: {},
    permissions: [],
    network: { domains: ['example.org'] },
    compatibility: { minAppVersion: '0.1.0', platforms: ['desktop', 'web'] },
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    source: { url: 'https://example.org', publisher: item.publisherId },
    checksum: item.digest,
    signature: item.signature,
    recipe: { schemaVersion: 2 },
  };
  return {
    id: toExtensionInstallId(item.id),
    checksum: item.digest,
    manifest,
  };
}

/** What the app reads from a signed catalogue with these raw entries. */
async function trustFrom(
  sources: readonly unknown[],
  publisherKeys: readonly unknown[] = [],
): Promise<SourceTrust> {
  const { db } = await createSqlJsHarness();
  const key = await createSignedTestKey('catalog');
  const keys = {
    stable: [{ keyId: key.keyId, role: 'active', publicKey: key.keyRecord.publicKey }],
    nightly: [],
  } as const;
  const envelope = await sealSourceCatalog(
    {
      formatVersion: 1,
      catalogId: 'mangaverse',
      channel: 'stable',
      revision: 1,
      issuedAt: '2026-01-01T00:00:00Z',
      keyId: key.keyId,
      publisherKeys,
      revokedKeys: [],
      revokedDigests: [],
      sources,
    },
    async (bytes) =>
      new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, bytes.slice())),
  );
  const outcome = await refreshSourceCatalog(db, {
    channel: 'stable',
    keys,
    fetchCatalog: async () => ({ kind: 'current', revision: 1, envelope }),
  });
  expect(outcome).toMatchObject({ kind: 'updated' });
  const trust = await loadSourceTrust({ db, catalogKeys: keys }, emptyCatalogTrustState());
  if (!trust.ok) throw new Error(trust.error.message);
  return trust.value;
}

describe('officialWebGateway', () => {
  it.each(OFFICIAL_CASES)(
    'approves pinned official family $id with its publisherId and returns its Worker plan digest',
    (item) => {
      const result = officialWebGateway(makeEntry(item), {
        publisherId: item.publisherId,
        keyId: item.keyId,
        digest: item.digest,
        fingerprint: item.fingerprint,
      });
      expect(result).toEqual({ required: true, version: '1.0.0', digest: item.plan });
    },
  );

  it('rejects mismatched publisher, signature, or missing provenance', () => {
    const first = OFFICIAL_CASES[0];
    const entry = makeEntry(first);
    const provenance = {
      publisherId: first.publisherId,
      keyId: first.keyId,
      digest: first.digest,
      fingerprint: first.fingerprint,
    };

    expect(officialWebGateway(entry, undefined)).toBeUndefined();
    expect(
      officialWebGateway(entry, { ...provenance, publisherId: 'brainervirus' }),
    ).toBeUndefined();
    expect(
      officialWebGateway(
        { ...entry, manifest: { ...entry.manifest, signature: 'tampered' } },
        provenance,
      ),
    ).toBeUndefined();
    expect(
      officialWebGateway(
        { ...entry, manifest: { ...entry.manifest, version: '9.9.9' } },
        provenance,
      ),
    ).toBeUndefined();
  });

  describe('with a catalogue', () => {
    const item = OFFICIAL_CASES[3];
    const provenance = {
      publisherId: item.publisherId,
      keyId: item.keyId,
      digest: item.digest,
      fingerprint: item.fingerprint,
    };
    const pinned = { required: true, version: '1.0.0', digest: item.plan };
    /** An entry the catalogue hides, because nothing else about it is readable. */
    const hidden = async (overrides: Record<string, unknown> = {}) =>
      trustFrom([
        {
          id: item.id,
          status: 'available',
          descriptor: { publisherId: item.publisherId, digest: 'a'.repeat(64) },
          webReleases: [],
          ...overrides,
        },
      ]);

    it('drops a pinned release that a hidden entry withdrew', async () => {
      expect(officialWebGateway(makeEntry(item), provenance, await hidden())).toBeUndefined();
      expect(
        officialWebGateway(makeEntry(item), provenance, await hidden({ webReleases: 'all' })),
      ).toBeUndefined();
    });

    it('keeps a pinned release that a hidden entry still lists, and sources without an entry', async () => {
      const kept = await hidden({ webReleases: [{ recipeDigest: item.digest }] });
      expect(officialWebGateway(makeEntry(item), provenance, kept)).toEqual(pinned);
      expect(officialWebGateway(makeEntry(item), provenance, await trustFrom([]))).toEqual(pinned);
    });

    it('needs every copy of a repeated entry to list the release', async () => {
      const copy = (digests: readonly string[]) => ({
        id: item.id,
        status: 'available',
        descriptor: { publisherId: item.publisherId, digest: 'a'.repeat(64) },
        webReleases: digests.map((recipeDigest) => ({ recipeDigest })),
      });
      const approve = async (...copies: unknown[]) =>
        officialWebGateway(makeEntry(item), provenance, await trustFrom(copies));
      expect(await approve(copy([item.digest]), copy([item.digest]))).toEqual(pinned);
      expect(await approve(copy([item.digest]), copy([]))).toBeUndefined();
      expect(await approve(copy([]), copy([item.digest]))).toBeUndefined();
    });

    it('approves both 1.0.0 and 1.1.0 with distinct gateway versions from the catalogue', async () => {
      const publisherKey = await createSignedTestKey('asura-test-key', 'asura-test-publisher');
      const fpResult = await publisherKeyFingerprint(publisherKey.keyRecord);
      if (!fpResult.ok) throw new Error(fpResult.error.message);
      const parsed100 = parseRecipeDocument(
        JSON.stringify(recipeEdgeDocument({ id: 'asurascans', version: '1.0.0' })),
      );
      const parsed110 = parseRecipeDocument(
        JSON.stringify(recipeEdgeDocument({ id: 'asurascans', version: '1.1.0' })),
      );
      if (!parsed100.ok || !parsed110.ok) throw new Error('test recipe failed to parse');
      const desc100 = await buildSignedDescriptor(publisherKey, parsed100.value, { revision: 1 });
      const desc110 = await buildSignedDescriptor(publisherKey, parsed110.value, {
        revision: 2,
        minHostVersion: '0.2.2',
      });
      const plan100 = 'a'.repeat(64);
      const plan110 = 'b'.repeat(64);
      const trust = await trustFrom(
        [
          {
            id: 'asurascans',
            name: 'Asura Scans',
            kind: 'manhwa',
            pitch: { en: 'Action manhwa', es: 'Manhwa de acción' },
            description: { en: 'Action manhwa.', es: 'Manhwa de acción.' },
            releaseNotes: { en: '1.1.0', es: '1.1.0' },
            publishedAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-26T00:00:00Z',
            status: 'available',
            platforms: ['desktop', 'web'],
            bundleUrl: 'https://catalog.example/signed/asurascans.json',
            descriptor: desc110,
            webReleases: [
              { recipeDigest: desc100.digest, gatewayVersion: '1.0.0', gatewayDigest: plan100 },
              { recipeDigest: desc110.digest, gatewayVersion: '1.1.0', gatewayDigest: plan110 },
            ],
          },
        ],
        [publisherKey.keyRecord],
      );

      for (const [desc, version, plan] of [
        [desc100, '1.0.0', plan100],
        [desc110, '1.1.0', plan110],
      ] as const) {
        const entry = makeEntry({
          id: 'asurascans',
          version,
          publisherId: publisherKey.publisherId,
          keyId: publisherKey.keyId,
          fingerprint: fpResult.value,
          digest: desc.digest,
          signature: desc.signature,
          plan,
        });
        expect(
          officialWebGateway(
            entry,
            {
              publisherId: publisherKey.publisherId,
              keyId: publisherKey.keyId,
              digest: desc.digest,
              fingerprint: fpResult.value,
            },
            trust,
          ),
        ).toEqual({ required: true, version, digest: plan });
      }
    });
  });

  it('ships all official family keys in OFFICIAL_CATALOG_TRUST_ROOT with matching fingerprints', async () => {
    for (const item of OFFICIAL_CASES) {
      const key = OFFICIAL_CATALOG_TRUST_ROOT.keys.find(
        (candidate) => candidate.keyId === item.keyId,
      );
      expect(key).toBeDefined();
      expect(key?.publisherId).toBe(item.publisherId);
      const fingerprint = await publisherKeyFingerprint(key!);
      expect(fingerprint.ok && fingerprint.value).toBe(item.fingerprint);
    }
    const brainervirusKeys = OFFICIAL_CATALOG_TRUST_ROOT.keys
      .filter((key) => key.publisherId === 'brainervirus')
      .map((key) => key.keyId);
    expect(brainervirusKeys).toEqual(
      expect.arrayContaining(['asura-key-1', 'mangabox-key-1', 'remanga-key-1']),
    );
  });
});
