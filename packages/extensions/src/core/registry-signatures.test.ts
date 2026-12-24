import { describe, expect, it } from 'vitest';
import type { AppResult } from '@app/shared';
import {
  canonicalDocumentText,
  recipeDocumentDigest,
  validateRecipeDocument,
  type Recipe,
} from '@app/extensions-sdk';

import {
  emptyCatalogTrustState,
  keyRotationSigningBytes,
  parseSignedRecipeDescriptor,
  verifyDescriptorAgainstRecipe,
  verifyEd25519Signature,
  verifySignedRecipeDescriptor,
  type CatalogTrustRoot,
  type PublisherKeyRecord,
  type CatalogTrustState,
  type SignedRecipeDescriptor,
} from './registry-signatures.js';

const GOLDEN_DESCRIPTOR: SignedRecipeDescriptor = {
  formatVersion: 2,
  descriptorType: 'recipe',
  registryId: 'official',
  publisherId: 'golden-publisher',
  providerId: 'golden-recipe',
  version: '1.0.0',
  revision: 1,
  keyId: 'golden-key-2026',
  digest: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  artifactLocator: 'https://catalog.example/recipes/golden.json',
  validFrom: '2026-01-01T00:00:00.000Z',
  validUntil: '2027-01-01T00:00:00.000Z',
  declaredDomains: ['api.golden.example', '*.cdn.golden.example'],
  permissions: ['network.http', 'storage.local'],
  operations: ['search', 'detail'],
  languages: ['en', 'es'],
  contentFlags: { nsfw: false, suggestive: true, violence: false },
  signature:
    'BqrOHao-oJJbY4UvCAobsiNAR2FqOHDCNZq6iGnU1jePp4X4D-qTIMrA3uisJSy6dEaSKqqYbJP-8IC88tXiCg',
};
const GOLDEN_SIGNING_TEXT =
  'mangaverse.descriptor.v2\n{"artifactLocator":"https://catalog.example/recipes/golden.json","contentFlags":{"nsfw":false,"suggestive":true,"violence":false},"declaredDomains":["api.golden.example","*.cdn.golden.example"],"descriptorType":"recipe","digest":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","formatVersion":2,"keyId":"golden-key-2026","languages":["en","es"],"operations":["search","detail"],"permissions":["network.http","storage.local"],"providerId":"golden-recipe","publisherId":"golden-publisher","registryId":"official","revision":1,"validFrom":"2026-01-01T00:00:00.000Z","validUntil":"2027-01-01T00:00:00.000Z","version":"1.0.0"}';
const GOLDEN_SIGNING_SHA256 = '304451acf4049e42c5fdb78e940fc35b4e5c8a29efbb68ed4e651310100433e1';

const GOLDEN_ROOT: CatalogTrustRoot = {
  formatVersion: 1,
  keys: [
    {
      keyId: 'golden-key-2026',
      publisherId: 'golden-publisher',
      algorithm: 'Ed25519',
      publicKey: '6oYUV-5xvMF9eQj-9czOxWg687vqB8-6mio_kXCEE_Y',
      status: 'active',
    },
  ],
};

const NOW_OUTSIDE_GOLDEN = Date.parse('2026-06-01T00:00:00.000Z');

function toBase64UrlHex(hex: string): string {
  return Buffer.from(hex, 'hex').toString('base64url');
}

function baseRecipe(overrides: Record<string, unknown> = {}): Recipe {
  const document = {
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev', 'meo.comick.pictures'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: true, violence: false },
    capabilities: ['search', 'detail'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/v1.0/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'hid', title: 'title' },
      },
      detail: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/comic/{mangaId}',
          params: { mangaId: { type: 'string', required: true, maxLength: 128 } },
        },
        items: 'json.comic',
        map: { mangaId: 'hid', title: 'title' },
      },
    },
    ...overrides,
  };
  const parsed = validateRecipeDocument(document);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

interface TestKey {
  readonly keyId: string;
  readonly publisherId: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: string;
  readonly keyRecord: PublisherKeyRecord;
}

async function createTestKey(
  keyId = 'test-key-2026',
  publisherId = 'test-publisher',
): Promise<TestKey> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const publicKey = Buffer.from(raw).toString('base64url');
  return {
    keyId,
    publisherId,
    privateKey: pair.privateKey,
    publicKey,
    keyRecord: {
      keyId,
      publisherId,
      algorithm: 'Ed25519',
      publicKey,
      status: 'active',
    },
  };
}

async function signBytes(key: TestKey, bytes: Uint8Array): Promise<string> {
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    key.privateKey,
    bytes as unknown as BufferSource,
  );
  return Buffer.from(new Uint8Array(signature)).toString('base64url');
}

async function signedRecipeDescriptor(
  key: TestKey,
  recipe: Recipe,
  overrides: Record<string, unknown> = {},
): Promise<SignedRecipeDescriptor> {
  const digest = await recipeDocumentDigest(recipe);
  const payload = {
    formatVersion: 2,
    descriptorType: 'recipe',
    registryId: 'official',
    publisherId: key.publisherId,
    providerId: recipe.id,
    version: recipe.version,
    revision: 1,
    keyId: key.keyId,
    digest,
    artifactLocator: 'https://catalog.example/recipes/comick.json',
    validFrom: '2026-01-01T00:00:00.000Z',
    validUntil: '2027-01-01T00:00:00.000Z',
    declaredDomains: [...recipe.domains],
    permissions: ['network.http', 'storage.local'],
    operations: [...recipe.capabilities],
    languages: [...recipe.languages],
    contentFlags: { ...recipe.contentFlags },
    ...overrides,
  };
  const bytes = new TextEncoder().encode(
    `mangaverse.descriptor.v2\n${canonicalDocumentText(payload)}`,
  );
  const signature = await signBytes(key, bytes);
  // Use the module's canonical signing text helper through verification rather than
  // duplicating key ordering in every fixture.
  const signed = { ...payload, signature } as SignedRecipeDescriptor;
  const checked = parseSignedRecipeDescriptor(signed);
  if (!checked.ok) throw new Error(checked.error.message);
  return signed;
}

function rootFor(
  keys: readonly TestKey[],
  extra: Partial<CatalogTrustRoot> = {},
): CatalogTrustRoot {
  return {
    formatVersion: 1,
    keys: keys.map((key) => key.keyRecord),
    ...extra,
  };
}

async function expectError(result: AppResult<unknown>, code: string): Promise<void> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an error');
  expect(result.error.code).toBe(code);
}

describe('Ed25519 WebCrypto verification', () => {
  it('matches the independent RFC 8032 TEST 1 known-answer vector', async () => {
    const publicKey = toBase64UrlHex(
      'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    );
    const signature = toBase64UrlHex(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
    const empty = await verifyEd25519Signature({
      publicKey,
      signature,
      message: new Uint8Array(),
    });
    expect(empty).toEqual({ ok: true, value: true });

    const tampered = await verifyEd25519Signature({
      publicKey,
      signature,
      message: new TextEncoder().encode('tampered'),
    });
    expect(tampered).toEqual({ ok: true, value: false });
  });

  it('matches the independent RFC 8032 TEST 2 known-answer vector', async () => {
    const publicKey = toBase64UrlHex(
      '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    );
    const signature = toBase64UrlHex(
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    );
    const result = await verifyEd25519Signature({
      publicKey,
      signature,
      message: Uint8Array.from([0x72]),
    });
    expect(result).toEqual({ ok: true, value: true });
  });

  it('refuses typed when WebCrypto/Ed25519 is unavailable instead of skipping', async () => {
    const unsupported = await verifyEd25519Signature({
      publicKey: GOLDEN_ROOT.keys[0]!.publicKey,
      signature: GOLDEN_DESCRIPTOR.signature,
      message: new Uint8Array(),
      subtle: null,
    });
    expect(unsupported).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.crypto_unsupported' },
    });
  });
});

describe('signed descriptor golden vectors', () => {
  it('matches a pinned canonical signing payload and independently produced signature', async () => {
    const { descriptorSigningText, descriptorSigningBytes } =
      await import('./registry-signatures.js');
    const { signature: _signature, ...payload } = GOLDEN_DESCRIPTOR;
    expect(descriptorSigningText(payload)).toBe(GOLDEN_SIGNING_TEXT);
    const hash = await crypto.subtle.digest(
      'SHA-256',
      descriptorSigningBytes(payload) as unknown as BufferSource,
    );
    expect(Buffer.from(hash).toString('hex')).toBe(GOLDEN_SIGNING_SHA256);

    const verified = await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
      trustRoot: GOLDEN_ROOT,
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    expect(verified.ok).toBe(true);
  });

  it('accepts any canonical key order for the same signed descriptor (canonicalization-order attack)', async () => {
    const reordered = {
      signature: GOLDEN_DESCRIPTOR.signature,
      contentFlags: {
        violence: GOLDEN_DESCRIPTOR.contentFlags.violence,
        suggestive: GOLDEN_DESCRIPTOR.contentFlags.suggestive,
        nsfw: GOLDEN_DESCRIPTOR.contentFlags.nsfw,
      },
      languages: [...GOLDEN_DESCRIPTOR.languages],
      declaredDomains: [...GOLDEN_DESCRIPTOR.declaredDomains],
      permissions: [...GOLDEN_DESCRIPTOR.permissions],
      operations: [...GOLDEN_DESCRIPTOR.operations],
      validUntil: GOLDEN_DESCRIPTOR.validUntil,
      validFrom: GOLDEN_DESCRIPTOR.validFrom,
      artifactLocator: GOLDEN_DESCRIPTOR.artifactLocator,
      digest: GOLDEN_DESCRIPTOR.digest,
      keyId: GOLDEN_DESCRIPTOR.keyId,
      revision: GOLDEN_DESCRIPTOR.revision,
      version: GOLDEN_DESCRIPTOR.version,
      providerId: GOLDEN_DESCRIPTOR.providerId,
      publisherId: GOLDEN_DESCRIPTOR.publisherId,
      registryId: GOLDEN_DESCRIPTOR.registryId,
      descriptorType: GOLDEN_DESCRIPTOR.descriptorType,
      formatVersion: GOLDEN_DESCRIPTOR.formatVersion,
    };
    const verified = await verifySignedRecipeDescriptor(reordered, {
      trustRoot: GOLDEN_ROOT,
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    expect(verified.ok).toBe(true);
  });

  it('rejects a payload mutation, signature swap, key-id substitution and domain-separated replay', async () => {
    const tamperedPayload = {
      ...GOLDEN_DESCRIPTOR,
      declaredDomains: ['api.golden.example', '*.cdn.golden.example', 'evil.example'],
    };
    expect(
      await verifySignedRecipeDescriptor(tamperedPayload, {
        trustRoot: GOLDEN_ROOT,
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.signature_invalid' } });

    const keyA = await createTestKey('key-a', 'publisher-a');
    const keyB = await createTestKey('key-b', 'publisher-a');
    const recipe = baseRecipe();
    const entryA = await signedRecipeDescriptor(keyA, recipe, { revision: 1 });
    const entryB = await signedRecipeDescriptor(keyA, recipe, {
      revision: 2,
      digest: 'b'.repeat(64),
    });
    await expectError(
      await verifySignedRecipeDescriptor(
        { ...entryB, signature: entryA.signature },
        { trustRoot: rootFor([keyA]), nowMs: NOW_OUTSIDE_GOLDEN },
      ),
      'extensions.catalog.signature_invalid',
    );

    const swappedKeyId = { ...entryA, keyId: keyB.keyId };
    await expectError(
      await verifySignedRecipeDescriptor(swappedKeyId, {
        trustRoot: rootFor([keyA, keyB]),
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.signature_invalid',
    );

    const unknownKey = { ...entryA, keyId: 'not-in-root' };
    await expectError(
      await verifySignedRecipeDescriptor(unknownKey, {
        trustRoot: rootFor([keyA]),
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_unknown',
    );

    const publisherMismatch = await signedRecipeDescriptor(keyA, recipe);
    await expectError(
      await verifySignedRecipeDescriptor(
        { ...publisherMismatch, publisherId: 'other-publisher' },
        { trustRoot: rootFor([keyA]), nowMs: NOW_OUTSIDE_GOLDEN },
      ),
      'extensions.catalog.key_publisher_mismatch',
    );

    const { signature: _sig, ...payload } = entryA;
    const wrongDomainSignature = await signBytes(
      keyA,
      new TextEncoder().encode(`mangaverse.key-rotation.v1\n${canonicalDocumentText(payload)}`),
    );
    await expectError(
      await verifySignedRecipeDescriptor(
        { ...entryA, signature: wrongDomainSignature },
        { trustRoot: rootFor([keyA]), nowMs: NOW_OUTSIDE_GOLDEN },
      ),
      'extensions.catalog.signature_invalid',
    );
  });

  it('refuses missing signatures, malformed descriptors and unsupported WebCrypto typed', async () => {
    const { signature: _signature, ...unsigned } = GOLDEN_DESCRIPTOR;
    expect(parseSignedRecipeDescriptor(unsigned)).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.signature_required' },
    });
    await expectError(
      parseSignedRecipeDescriptor({ ...GOLDEN_DESCRIPTOR, digest: 'short' }),
      'extensions.catalog.descriptor_invalid',
    );
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: GOLDEN_ROOT,
        nowMs: NOW_OUTSIDE_GOLDEN,
        subtle: null,
      }),
      'extensions.catalog.crypto_unsupported',
    );
  });
});

describe('trust lifecycle: validity, revocation, rotation and revision floors', () => {
  it('refuses expired/not-yet-valid descriptors and revoked keys/digests', async () => {
    expect(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: GOLDEN_ROOT,
        nowMs: Date.parse('2025-01-01T00:00:00.000Z'),
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.descriptor_not_yet_valid' },
    });
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: GOLDEN_ROOT,
        nowMs: Date.parse('2028-01-01T00:00:00.000Z'),
      }),
      'extensions.catalog.descriptor_expired',
    );
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: {
          ...GOLDEN_ROOT,
          keys: GOLDEN_ROOT.keys.map((key) => ({ ...key, status: 'revoked' as const })),
        },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_revoked',
    );
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: { ...GOLDEN_ROOT, revokedKeys: ['golden-key-2026'] },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_revoked',
    );
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: { ...GOLDEN_ROOT, revokedDigests: [GOLDEN_DESCRIPTOR.digest] },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.digest_revoked',
    );
    await expectError(
      await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
        trustRoot: { ...GOLDEN_ROOT, formatVersion: 2 as never },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.trust_root_invalid',
    );
  });

  it('accepts a key rotation signed by the previous trusted key and refuses forged/revoked chains', async () => {
    const oldKey = await createTestKey('old-key', 'publisher-a');
    const newKey = await createTestKey('new-key', 'publisher-a');
    const recipe = baseRecipe();
    const statement = {
      formatVersion: 1 as const,
      descriptorType: 'key-rotation' as const,
      publisherId: 'publisher-a',
      previousKeyId: oldKey.keyId,
      nextKeyId: newKey.keyId,
      nextPublicKey: newKey.publicKey,
    };
    const rotationSignature = await signBytes(oldKey, keyRotationSigningBytes(statement));
    const rotatedNewKey: PublisherKeyRecord = {
      ...newKey.keyRecord,
      rotatedFrom: { keyId: oldKey.keyId, signature: rotationSignature },
    };
    const root: CatalogTrustRoot = {
      formatVersion: 1,
      keys: [oldKey.keyRecord, rotatedNewKey],
    };
    const descriptor = await signedRecipeDescriptor(newKey, recipe);
    const verified = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: root,
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    expect(verified.ok).toBe(true);

    const forgedRoot: CatalogTrustRoot = {
      formatVersion: 1,
      keys: [
        oldKey.keyRecord,
        {
          ...rotatedNewKey,
          rotatedFrom: {
            keyId: oldKey.keyId,
            signature: Buffer.from(new Uint8Array(64).fill(7)).toString('base64url'),
          },
        },
      ],
    };
    await expectError(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: forgedRoot,
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_rotation_invalid',
    );
    await expectError(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: {
          formatVersion: 1,
          keys: [{ ...oldKey.keyRecord, status: 'revoked' as const }, rotatedNewKey],
        },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_revoked',
    );
    await expectError(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: {
          formatVersion: 1,
          keys: [oldKey.keyRecord, { ...rotatedNewKey, publisherId: 'publisher-b' }],
        },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_publisher_mismatch',
    );
    await expectError(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: {
          formatVersion: 1,
          keys: [
            oldKey.keyRecord,
            rotatedNewKey,
            { ...oldKey.keyRecord, publicKey: newKey.publicKey },
          ],
        },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.key_conflict',
    );
  });

  it('enforces the revision floor and refuses stale replay or same-revision digest swap', async () => {
    const key = await createTestKey();
    const recipe = baseRecipe();
    const first = await signedRecipeDescriptor(key, recipe, { revision: 1 });
    const second = await signedRecipeDescriptor(key, recipe, { revision: 2 });
    const conflicting = await signedRecipeDescriptor(key, recipe, {
      revision: 2,
      digest: 'c'.repeat(64),
    });
    const root = rootFor([key]);
    const acceptedV2 = await verifySignedRecipeDescriptor(second, {
      trustRoot: root,
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    expect(acceptedV2.ok).toBe(true);
    if (!acceptedV2.ok) return;
    expect(acceptedV2.value.trustState.revisions['test-publisher/comick-recipe']).toMatchObject({
      revision: 2,
      digest: second.digest,
    });

    await expectError(
      await verifySignedRecipeDescriptor(first, {
        trustRoot: root,
        trustState: acceptedV2.value.trustState,
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.revision_rollback',
    );
    await expectError(
      await verifySignedRecipeDescriptor(conflicting, {
        trustRoot: root,
        trustState: acceptedV2.value.trustState,
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.revision_conflict',
    );
    const replay = await verifySignedRecipeDescriptor(second, {
      trustRoot: root,
      trustState: acceptedV2.value.trustState,
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    expect(replay.ok).toBe(true);

    await expectError(
      await verifySignedRecipeDescriptor(first, {
        trustRoot: root,
        trustState: { ...emptyCatalogTrustState(), formatVersion: 2 as never },
        nowMs: NOW_OUTSIDE_GOLDEN,
      }),
      'extensions.catalog.trust_state_invalid',
    );
  });
});

describe('descriptor/recipe artifact agreement', () => {
  it('requires exact digest, identity, domains, permissions, operations, languages and flags', async () => {
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    expect(await verifyDescriptorAgainstRecipe(descriptor, recipe)).toEqual({
      ok: true,
      value: undefined,
    });

    const wrongDigest = { ...descriptor, digest: 'd'.repeat(64) };
    await expectError(
      await verifyDescriptorAgainstRecipe(wrongDigest, recipe),
      'extensions.catalog.artifact_digest_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe({ ...descriptor, providerId: 'other' }, recipe),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe({ ...descriptor, version: '9.9.9' }, recipe),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe(
        { ...descriptor, declaredDomains: ['api.comick.dev'] },
        recipe,
      ),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe({ ...descriptor, permissions: ['network.http'] }, recipe),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe({ ...descriptor, operations: ['search'] }, recipe),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe({ ...descriptor, languages: ['fr'] }, recipe),
      'extensions.catalog.artifact_mismatch',
    );
    await expectError(
      await verifyDescriptorAgainstRecipe(
        {
          ...descriptor,
          contentFlags: { ...descriptor.contentFlags, violence: true },
        },
        recipe,
      ),
      'extensions.catalog.artifact_mismatch',
    );
  });
});

describe('one key id with two records of the same key', () => {
  const [official] = GOLDEN_ROOT.keys as [PublisherKeyRecord];
  const dated = { ...official, validUntil: '2028-01-01T00:00:00.000Z' };
  const verify = async (trustRoot: CatalogTrustRoot, state: Partial<CatalogTrustState>) => {
    const result = await verifySignedRecipeDescriptor(GOLDEN_DESCRIPTOR, {
      trustRoot,
      trustState: { ...emptyCatalogTrustState(), ...state },
      nowMs: NOW_OUTSIDE_GOLDEN,
    });
    return result.ok ? result.value.keyTrust.status : result.error.code;
  };
  const conflict = 'extensions.catalog.key_conflict';
  const noRoot = { ...GOLDEN_ROOT, keys: [] };

  it('uses the official one over the active one of this device', async () => {
    expect(await verify(GOLDEN_ROOT, { customKeys: [dated] })).toBe('official');
  });

  it('refuses when this device holds it as revoked', async () => {
    expect(await verify(GOLDEN_ROOT, { customKeys: [{ ...dated, status: 'revoked' }] })).toBe(
      conflict,
    );
  });

  it('refuses when both are official, or neither is', async () => {
    expect(await verify({ ...GOLDEN_ROOT, keys: [official, dated] }, {})).toBe(conflict);
    expect(await verify(noRoot, { customKeys: [official, dated] })).toBe(conflict);
  });

  it('refuses when this device ties the same key to another publisher', async () => {
    const elsewhere = { ...official, publisherId: 'someone-else' };
    expect(await verify(GOLDEN_ROOT, { customKeys: [elsewhere] })).toBe(conflict);
  });
});
