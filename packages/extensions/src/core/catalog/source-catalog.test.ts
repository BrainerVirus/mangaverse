import { validateRecipeDocument } from '@app/extensions-sdk';
import { beforeAll, describe, expect, it } from 'vitest';

import golden from '../__tests__/golden-source-catalog.json' with { type: 'json' };
import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  type SignedTestKey,
} from '../__tests__/signed-fixture.js';
import { descriptorSigningText, type SignedRecipeDescriptor } from '../registry-signatures.js';
import {
  SOURCE_CATALOG_MAX_BYTES,
  SOURCE_CATALOG_PUBLIC_KEYS,
  sealSourceCatalog,
  sourceCatalogSigningText,
  verifySourceCatalog,
  type SourceCatalogFloor,
  type SourceCatalogKeys,
  type SourceCatalogPublicKey,
  type SourceCatalogVerificationOptions,
} from './index.js';

type Json = Record<string, unknown>;

const NOW = Date.parse('2027-01-05T00:00:00Z');
const OTHER_DIGEST = 'c'.repeat(64);

let active: SignedTestKey;
let backup: SignedTestKey;
let family: SignedTestKey;
let descriptor: SignedRecipeDescriptor;
let nightly: SignedTestKey;
let nightlyBackup: SignedTestKey;
let keys: SourceCatalogKeys;

beforeAll(async () => {
  active = await createSignedTestKey('catalog-active');
  backup = await createSignedTestKey('catalog-backup');
  nightly = await createSignedTestKey('nightly-active');
  nightlyBackup = await createSignedTestKey('nightly-backup');
  family = await createSignedTestKey('family-key', 'family-publisher');
  descriptor = await describeSource('edge-recipe');
  keys = {
    stable: [publicKey(active, 'active'), publicKey(backup, 'backup')],
    nightly: [publicKey(nightly, 'active'), publicKey(nightlyBackup, 'backup')],
  };
});

function publicKey(
  key: SignedTestKey,
  role: SourceCatalogPublicKey['role'],
): SourceCatalogPublicKey {
  return { keyId: key.keyId, role, publicKey: key.keyRecord.publicKey };
}

function describeSource(id: string, overrides: Json = {}, key = family) {
  const recipe = validateRecipeDocument(recipeEdgeDocument({ id }));
  if (!recipe.ok) throw new Error(recipe.error.message);
  return buildSignedDescriptor(key, recipe.value, overrides);
}

const text = (value: string) => ({ en: value, es: value });

function source(overrides: Json = {}): Json {
  return {
    id: 'edge-recipe',
    name: 'Edge',
    kind: 'manga',
    pitch: text('Pitch'),
    description: text('Line one\nLine two'),
    releaseNotes: text('Notes'),
    publishedAt: '2027-01-01T00:00:00Z',
    updatedAt: '2027-01-02T00:00:00Z',
    status: 'available',
    platforms: ['desktop'],
    bundleUrl: 'https://family.example/signed/edge-recipe.json',
    descriptor,
    webReleases: [],
    ...overrides,
  };
}

function catalog(overrides: Json = {}): Json {
  return {
    formatVersion: 1,
    catalogId: 'mangaverse',
    channel: 'stable',
    revision: 10,
    issuedAt: '2027-01-04T10:00:00Z',
    keyId: active.keyId,
    publisherKeys: [family.keyRecord],
    revokedKeys: [],
    revokedDigests: [],
    sources: [source()],
    ...overrides,
  };
}

const signer = (key: SignedTestKey) => async (bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, bytes.slice()));

const seal = (document: Json, key = active) => sealSourceCatalog(document, signer(key));

const verify = (envelope: string, options: Partial<SourceCatalogVerificationOptions> = {}) =>
  verifySourceCatalog(envelope, { channel: 'stable', floor: null, keys, nowMs: NOW, ...options });

async function accept(envelope: string, options?: Partial<SourceCatalogVerificationOptions>) {
  const result = await verify(envelope, options);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

async function refusal(envelope: string, options?: Partial<SourceCatalogVerificationOptions>) {
  const result = await verify(envelope, options);
  return result.ok ? 'accepted' : result.error.code.replace('extensions.source_catalog.', '');
}

/** Seals a catalogue with these entries and returns why each hidden one was refused. */
async function hidden(entries: readonly unknown[], envelope: Json = {}) {
  const channel = envelope['channel'] === 'nightly' ? 'nightly' : 'stable';
  const key = channel === 'nightly' ? nightly : active;
  const document = catalog({ ...envelope, keyId: key.keyId, sources: entries });
  const value = await accept(await seal(document, key), { channel });
  expect(value.sources.length + value.rejected.length).toBe(entries.length);
  return value.rejected.map((item) =>
    item.code.replace(/^extensions\.(source_catalog|catalog)\./, ''),
  );
}

describe('golden catalogue', () => {
  const goldenKeys: SourceCatalogKeys = {
    stable: [{ keyId: 'golden-catalog-key', role: 'active', publicKey: golden.catalogPublicKey }],
    nightly: [],
  };

  it('accepts a catalogue signed by an independent implementation', async () => {
    const value = await accept(JSON.stringify(golden.envelope), { keys: goldenKeys });
    expect(value).toMatchObject({
      channel: 'stable',
      revision: 42,
      keyId: 'golden-catalog-key',
      rejected: [],
      floor: { revision: 42, digest: golden.signingTextDigest, keyId: 'golden-catalog-key' },
    });
    expect(value.sources).toMatchObject([
      { id: 'kumo-scans', status: 'available', publisherKey: { keyId: 'golden-family-key' } },
    ]);
  });

  it('does not depend on key order or whitespace', async () => {
    const reversed = Object.fromEntries(Object.entries(golden.envelope).reverse());
    const value = await accept(JSON.stringify(reversed, null, 4), { keys: goldenKeys });
    expect(value.floor.digest).toBe(golden.signingTextDigest);
  });
});

describe('authenticity', () => {
  it('refuses every single-field change made after signing', async () => {
    const sealed = JSON.parse(await seal(catalog())) as Json;
    const changes: Json[] = [
      { revision: 11 },
      { channel: 'nightly' },
      { issuedAt: '2027-01-04T10:00:01Z' },
      { publisherKeys: [] },
      { revokedKeys: ['family-key'] },
      { sources: [] },
      { sources: [source({ name: 'Edgf' })] },
      { keyId: backup.keyId },
    ];
    const codes = await Promise.all(
      changes.map((change) => refusal(JSON.stringify({ ...sealed, ...change }))),
    );
    expect(codes).toEqual(changes.map(() => 'signature_invalid'));
  });

  it('refuses an unknown field that was not signed', async () => {
    const sealed = JSON.parse(await seal(catalog())) as Json;
    expect(await refusal(JSON.stringify({ ...sealed, extra: 1 }))).toBe('signature_invalid');
    const nested = { ...sealed, sources: [source({ extra: 1 })] };
    expect(await refusal(JSON.stringify(nested))).toBe('signature_invalid');
  });

  it('refuses a missing signature, an unknown key and an impostor using a known key id', async () => {
    expect(await refusal(JSON.stringify(catalog()))).toBe('invalid');
    expect(await refusal(await seal(catalog({ keyId: 'someone-else' })))).toBe('key_unknown');
    expect(await refusal(await seal(catalog(), family))).toBe('signature_invalid');
  });

  it('refuses a signature made for another kind of document', async () => {
    const document = catalog();
    const envelope = await sealSourceCatalog(document, () =>
      signer(active)(new TextEncoder().encode(descriptorSigningText(document))),
    );
    expect(await refusal(envelope)).toBe('signature_invalid');
  });

  it('accepts the backup key', async () => {
    const envelope = await seal(catalog({ keyId: backup.keyId }), backup);
    expect((await accept(envelope)).keyId).toBe(backup.keyId);
  });

  it('refuses when the runtime cannot verify Ed25519', async () => {
    expect(await refusal(await seal(catalog()), { subtle: null })).toBe(
      'extensions.catalog.crypto_unsupported',
    );
  });

  it('trusts only the shipped keys when the caller names none', async () => {
    const result = await verifySourceCatalog(await seal(catalog()), {
      channel: 'stable',
      floor: null,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'extensions.source_catalog.key_unknown' },
    });
  });

  it('ships at most one active and one backup key per channel, all of them distinct', () => {
    const { stable, nightly: nightlyKeys } = SOURCE_CATALOG_PUBLIC_KEYS;
    for (const list of [stable, nightlyKeys]) {
      expect(new Set(list.map((key) => key.role)).size).toBe(list.length);
    }
    const shipped = [...stable, ...nightlyKeys];
    const values = shipped.flatMap((key) => [key.keyId, key.publicKey]);
    expect(new Set(values).size).toBe(values.length);
    for (const key of shipped) {
      expect(Buffer.from(key.publicKey, 'base64url')).toHaveLength(32);
    }
  });
});

describe('envelope limits', () => {
  it('refuses an oversize document, counting bytes and not characters', async () => {
    const padded = async (length: number) =>
      seal(catalog({ sources: [], padding: 'é'.repeat(length) }));
    const overhead = new TextEncoder().encode(await padded(0)).byteLength;
    const fits = Math.floor((SOURCE_CATALOG_MAX_BYTES - overhead) / 2);
    expect(await refusal(await padded(fits))).toBe('accepted');
    expect(await refusal(await padded(fits + 1))).toBe('too_large');
  });

  it('refuses text that is not one JSON object', async () => {
    const inputs = ['', '{', '[]', 'null', '"x"', `${await seal(catalog())}{}`];
    const codes = await Promise.all(inputs.map((input) => refusal(input)));
    expect(codes).toEqual(inputs.map(() => 'invalid'));
  });

  it("refuses the other channel's keys, whatever channel the catalogue names", async () => {
    const signedBy = (key: SignedTestKey, channel: string) =>
      seal(catalog({ keyId: key.keyId, channel }), key);
    for (const key of [nightly, nightlyBackup]) {
      expect(await refusal(await signedBy(key, 'nightly'), { channel: 'nightly' })).toBe(
        'accepted',
      );
      expect(await refusal(await signedBy(key, 'stable'))).toBe('key_unknown');
      expect(await refusal(await signedBy(key, 'nightly'))).toBe('key_unknown');
    }
    for (const key of [active, backup]) {
      expect(await refusal(await signedBy(key, 'stable'))).toBe('accepted');
      expect(await refusal(await signedBy(key, 'nightly'), { channel: 'nightly' })).toBe(
        'key_unknown',
      );
    }
    // Using the other channel's key id does not help either.
    const impostor = await seal(catalog({ keyId: active.keyId }), nightly);
    expect(await refusal(impostor)).toBe('signature_invalid');
  });

  it('refuses a catalogue that names another channel than its key', async () => {
    const stable = await seal(catalog({ channel: 'nightly' }));
    expect(await refusal(stable)).toBe('wrong_channel');
    const other = await seal(catalog({ keyId: nightly.keyId }), nightly);
    expect(await refusal(other, { channel: 'nightly' })).toBe('wrong_channel');
  });

  it('asks for a newer app only when a newer format is authentic', async () => {
    const future = { formatVersion: 2, keyId: active.keyId, somethingElse: [] };
    expect(await refusal(await seal(future))).toBe('format_unsupported');
    expect(await refusal(await seal(future, family))).toBe('signature_invalid');
  });

  it('refuses an expired catalogue and an unreadable clock', async () => {
    const envelope = await seal(catalog({ expiresAt: '2027-01-05T00:00:00Z' }));
    expect(await refusal(envelope, { nowMs: NOW - 1 })).toBe('accepted');
    expect(await refusal(envelope, { nowMs: NOW })).toBe('expired');
    expect(await refusal(envelope, { nowMs: Number.NaN })).toBe('invalid');
  });

  it('refuses a missing or malformed envelope field', async () => {
    const { revokedKeys: _revokedKeys, ...withoutRevocations } = catalog();
    const documents: Json[] = [
      withoutRevocations,
      catalog({ catalogId: 'other' }),
      catalog({ revision: 0 }),
      catalog({ revision: 1.5 }),
      catalog({ issuedAt: 'soon' }),
      catalog({ expiresAt: 'later' }),
      catalog({ sources: {} }),
      catalog({ publisherKeys: [{ ...family.keyRecord, note: 'unknown field' }] }),
    ];
    const codes = await Promise.all(
      documents.map(async (document) => refusal(await seal(document))),
    );
    expect(codes).toEqual(documents.map(() => 'invalid'));
  });
});

describe('revision floor', () => {
  it('refuses older revisions and accepts the same or a newer one', async () => {
    const { floor } = await accept(await seal(catalog()));
    expect(await refusal(await seal(catalog({ revision: 9 })), { floor })).toBe(
      'revision_rollback',
    );
    expect(await refusal(await seal(catalog()), { floor })).toBe('accepted');
    const next = await accept(await seal(catalog({ revision: 11 })), { floor });
    expect(next.floor.revision).toBe(11);
  });

  it('refuses different content under an accepted revision', async () => {
    const { floor } = await accept(await seal(catalog()));
    expect(await refusal(await seal(catalog({ sources: [] })), { floor })).toBe(
      'revision_conflict',
    );
    expect(await refusal(await seal(catalog({ addedLater: true })), { floor })).toBe(
      'revision_conflict',
    );
  });

  it('works the same after the floor was saved as JSON', async () => {
    const { floor } = await accept(await seal(catalog()));
    const stored = JSON.stringify(floor);
    const saved = JSON.parse(stored) as SourceCatalogFloor;
    expect(saved).toEqual(floor);
    expect(await refusal(await seal(catalog()), { floor: saved })).toBe('accepted');
    expect(await refusal(await seal(catalog({ revision: 9 })), { floor: saved })).toBe(
      'revision_rollback',
    );
  });

  it('refuses a damaged floor instead of treating it as absent', async () => {
    const envelope = await seal(catalog());
    const { floor } = await accept(envelope);
    const storedNaN = JSON.stringify({ ...floor, revision: Number.NaN });
    const damaged: unknown[] = [
      undefined,
      {},
      ...[null, '5', undefined, 0, -1, 1.5, 2 ** 53].map((revision) => ({ ...floor, revision })),
      ...[null, undefined, '', 5].map((digest) => ({ ...floor, digest })),
      ...[null, undefined, ''].map((keyId) => ({ ...floor, keyId })),
      // NaN becomes null in JSON.
      JSON.parse(storedNaN),
    ];
    const codes = await Promise.all(
      damaged.map((item) => refusal(envelope, { floor: item as SourceCatalogFloor })),
    );
    expect(codes).toEqual(damaged.map(() => 'floor_invalid'));
  });
});

describe('floors of the two channels', () => {
  it("refuses a floor signed by the other channel's key instead of ignoring it", async () => {
    const envelope = await seal(catalog());
    const { floor } = await accept(envelope);
    for (const key of [nightly, nightlyBackup]) {
      expect(await refusal(envelope, { floor: { ...floor, keyId: key.keyId } })).toBe(
        'floor_invalid',
      );
    }
    // A key this app version no longer ships on either channel is still ignored.
    expect(await refusal(envelope, { floor: { ...floor, keyId: 'retired' } })).toBe('accepted');
  });
});

describe('recovery with the backup key', () => {
  const recovery = (overrides: Json = {}) =>
    seal(catalog({ keyId: backup.keyId, revision: 11, ...overrides }), backup);
  const poison = () => seal(catalog({ revision: Number.MAX_SAFE_INTEGER, sources: [] }));

  it('replaces a poisoned revision and then refuses the leaked key', async () => {
    const poisoned = await accept(await poison());
    const recovered = await accept(await recovery(), { floor: poisoned.floor });
    expect(recovered.floor).toMatchObject({ revision: 11, keyId: backup.keyId });
    expect(recovered.sources).toHaveLength(1);

    const { floor } = recovered;
    expect(await refusal(await poison(), { floor })).toBe('key_retired');
    expect(await refusal(await seal(catalog({ revision: 12 })), { floor })).toBe('key_retired');
  });

  it('does not let a backup catalogue be rolled back or replaced', async () => {
    const { floor } = await accept(await recovery());
    expect(await refusal(await recovery({ revision: 10 }), { floor })).toBe('revision_rollback');
    expect(await refusal(await recovery({ sources: [] }), { floor })).toBe('revision_conflict');
    expect(await refusal(await recovery(), { floor })).toBe('accepted');
    expect(await refusal(await recovery({ revision: 12 }), { floor })).toBe('accepted');
  });

  it('needs a real backup signature to override', async () => {
    const { floor } = await accept(await poison());
    const forged = await seal(catalog({ keyId: backup.keyId, revision: 11 }));
    expect(await refusal(forged, { floor })).toBe('signature_invalid');
  });

  it('continues in an app version that makes the backup the active key', async () => {
    const promoted: SourceCatalogKeys = {
      ...keys,
      stable: [publicKey(backup, 'active'), publicKey(family, 'backup')],
    };
    const { floor: recovered } = await accept(await recovery());
    const { floor: poisoned } = await accept(await poison());
    const next = await recovery({ revision: 12 });
    expect(await refusal(next, { keys: promoted, floor: recovered })).toBe('accepted');
    expect(
      await refusal(await recovery({ revision: 10 }), { keys: promoted, floor: recovered }),
    ).toBe('revision_rollback');
    // Updated while poisoned, without ever seeing the recovery.
    expect(await refusal(next, { keys: promoted, floor: poisoned })).toBe('accepted');
    // The new backup can recover from a leak of the promoted key too.
    const second = await seal(catalog({ keyId: family.keyId, revision: 1 }), family);
    expect(await refusal(second, { keys: promoted, floor: recovered })).toBe('accepted');
  });
});

describe('publisher keys', () => {
  it('refuses a repeated key id and one that redefines a shipped key', async () => {
    expect(
      await refusal(await seal(catalog({ publisherKeys: [family.keyRecord, family.keyRecord] }))),
    ).toBe('key_conflict');
    const fakeAsura = { ...family.keyRecord, keyId: 'asura-key-1', publisherId: 'brainervirus' };
    expect(await refusal(await seal(catalog({ publisherKeys: [fakeAsura] })))).toBe('key_conflict');
  });

  it('hides sources whose family key is absent, revoked or expired', async () => {
    const revoked = { ...family.keyRecord, status: 'revoked' };
    const expired = { ...family.keyRecord, validUntil: '2027-01-01T00:00:00Z' };
    expect(await hidden([source()], { publisherKeys: [] })).toEqual(['key_unknown']);
    expect(await hidden([source()], { publisherKeys: [revoked] })).toEqual(['key_revoked']);
    expect(await hidden([source()], { publisherKeys: [expired] })).toEqual(['key_expired']);
    expect(await hidden([source()], { revokedKeys: [family.keyId] })).toEqual(['key_revoked']);
  });
});

describe('source entries', () => {
  it('ignores signed unknown fields and does not expose them', async () => {
    const envelope = catalog({ later: 1, sources: [source({ later: { any: ['thing'] } })] });
    const value = await accept(await seal(envelope));
    expect(value.rejected).toEqual([]);
    expect(value.sources).toHaveLength(1);
    expect(value).not.toHaveProperty('later');
    expect(value.sources[0]).not.toHaveProperty('later');
  });

  it('hides a bad entry, says which one, and keeps the others', async () => {
    const other = source({ id: 'other', descriptor: await describeSource('other') });
    const value = await accept(
      await seal(catalog({ sources: [source({ kind: 'novel' }), 'junk', other] })),
    );
    expect(value.sources.map((item) => item.id)).toEqual(['other']);
    expect(value.rejected).toMatchObject([
      { index: 0, id: 'edge-recipe', code: 'extensions.source_catalog.source_invalid' },
      { index: 1, code: 'extensions.source_catalog.source_invalid' },
    ]);
  });

  it.each<[string, Json]>([
    ['unknown status', { status: 'retired' }],
    ['pause without a reason', { status: 'paused' }],
    ['missing Spanish text', { pitch: { en: 'Only English' } }],
    ['bad text in another locale', { pitch: { ...text('ok'), fr: '' } }],
    ['text too long', { name: 'x'.repeat(81) }],
    ['line break in a name', { name: 'Edge\nScans' }],
    ['direction override', { description: text('abc\u202Edef') }],
    ['colour that is not hex', { palette: { sky: 'url(https://evil.example)' } }],
    ['web without desktop', { platforms: ['web'] }],
    [
      'web releases on a desktop-only source',
      {
        webReleases: [
          { recipeDigest: OTHER_DIGEST, gatewayVersion: '1.0.0', gatewayDigest: OTHER_DIGEST },
        ],
      },
    ],
    ['insecure bundle address', { bundleUrl: 'http://family.example/a.json' }],
    ['script bundle address', { bundleUrl: 'javascript:alert(1)' }],
    [
      'repeated web release',
      {
        platforms: ['desktop', 'web'],
        webReleases: Array.from({ length: 2 }, () => ({
          recipeDigest: OTHER_DIGEST,
          gatewayVersion: '1.0.0',
          gatewayDigest: OTHER_DIGEST,
        })),
      },
    ],
  ])('hides an entry with %s', async (_name, overrides) => {
    expect(await hidden([source(overrides)])).toEqual(['source_invalid']);
  });

  it('hides an entry whose descriptor carries an unknown field, even when signed', async () => {
    const extended = await describeSource('edge-recipe', { extra: true });
    expect(await hidden([source({ descriptor: extended })])).toEqual(['source_invalid']);
  });

  it('hides altered, expired and revoked descriptors', async () => {
    const altered = { ...descriptor, declaredDomains: ['evil.example'] };
    const expired = await describeSource('edge-recipe', { validUntil: '2027-01-01T00:00:00Z' });
    expect(await hidden([source({ descriptor: altered })])).toEqual(['signature_invalid']);
    expect(await hidden([source({ descriptor: expired })])).toEqual(['descriptor_expired']);
    expect(await hidden([source()], { revokedDigests: [descriptor.digest] })).toEqual([
      'digest_revoked',
    ]);
  });

  it('hides mismatched, reserved and repeated ids', async () => {
    const mangadex = source({ id: 'mangadex', descriptor: await describeSource('mangadex') });
    expect(await hidden([source({ id: 'renamed' })])).toEqual(['source_mismatch']);
    expect(await hidden([mangadex])).toEqual(['source_reserved']);
    expect(await hidden([source(), source({ name: 'Copy' })])).toEqual([
      'source_duplicate',
      'source_duplicate',
    ]);
  });

  it('shows drafts on nightly only', async () => {
    const draft = source({ status: 'draft' });
    expect(await hidden([draft])).toEqual(['source_draft']);
    expect(await hidden([draft], { channel: 'nightly' })).toEqual([]);
  });

  it('keeps the pause reason and drops web approval for a revoked release', async () => {
    const release = (recipeDigest: string) => ({
      recipeDigest,
      gatewayVersion: '1.0.0',
      gatewayDigest: 'd'.repeat(64),
    });
    const paused = source({
      status: 'paused',
      platforms: ['desktop', 'web'],
      pausedReason: text('Site is moving'),
      webReleases: [release(descriptor.digest), release(OTHER_DIGEST)],
    });
    const value = await accept(
      await seal(catalog({ sources: [paused], revokedDigests: [OTHER_DIGEST] })),
    );
    expect(value.sources).toMatchObject([
      { status: 'paused', pausedReason: { en: 'Site is moving' } },
    ]);
    expect(value.sources[0]?.webReleases).toEqual([release(descriptor.digest)]);
  });
});

it('signs the document without its signature field', () => {
  expect(sourceCatalogSigningText({ b: 1, signature: 'x', a: 2 })).toBe(
    'mangaverse.catalog.v1\n{"a":2,"b":1}',
  );
});
