import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  rootForSignedKeys,
} from './__tests__/signed-fixture.js';
import {
  looksLikeSignedDescriptorDocument,
  parseSignedRecipeDescriptor,
  validateCatalogTrustRoot,
  verifyEd25519Signature,
  verifySignedRecipeDescriptor,
  type CatalogTrustRoot,
} from './registry-signatures.js';
import {
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
  confirmRecipeInstall,
} from './recipe-install.js';
import {
  prepareRegistryExtensionInstall,
  prepareProtocolExtensionInstall,
} from './prepare-install.js';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonRoutes(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl = vi.fn<FetchLike>(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (!(url in routes)) {
      return new Response('not found', { status: 404 });
    }
    return new Response(JSON.stringify(routes[url]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { fetchImpl, calls };
}

function recipe(): Recipe {
  const result = validateRecipeDocument(recipeEdgeDocument());
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const DESKTOP = { runtime: 'desktop' as const, appVersion: '0.0.3' };
const NOW = Date.parse('2026-06-01T00:00:00.000Z');

describe('registry signature edge branches', () => {
  it('validates trust root key encoding and reports malformed descriptors', async () => {
    for (const publicKey of ['', 'bad!', 'abcde']) {
      const root = {
        formatVersion: 1,
        keys: [
          {
            keyId: 'k',
            publisherId: 'p',
            algorithm: 'Ed25519',
            publicKey,
            status: 'active',
          },
        ],
      };
      expect(validateCatalogTrustRoot(root)).toMatchObject({
        ok: false,
        error: { code: 'extensions.catalog.trust_root_invalid' },
      });
    }
    expect(parseSignedRecipeDescriptor(null)).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.descriptor_invalid' },
    });
    expect(parseSignedRecipeDescriptor({ formatVersion: 2 })).toMatchObject({ ok: false });
    const badLocator = {
      formatVersion: 2,
      descriptorType: 'recipe',
      registryId: 'official',
      publisherId: 'p',
      providerId: 'p',
      version: '1.0.0',
      revision: 1,
      keyId: 'k',
      digest: '0'.repeat(64),
      artifactLocator: 'not-a-url',
      declaredDomains: ['api.example.com'],
      permissions: ['network.http'],
      operations: ['search'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      signature: Buffer.alloc(64).toString('base64url'),
    };
    expect(parseSignedRecipeDescriptor(badLocator)).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.descriptor_invalid' },
    });
  });

  it('rejects invalid base64url keys/signatures and maps runtime crypto failures', async () => {
    const message = new Uint8Array([1, 2, 3]);
    for (const input of [
      { publicKey: '', signature: '' },
      { publicKey: 'bad!', signature: 'bad!' },
      { publicKey: 'abcde', signature: 'abcde' },
      { publicKey: 'AA', signature: 'A'.repeat(86) },
      { publicKey: 'A'.repeat(43), signature: 'A'.repeat(86) },
    ]) {
      expect(await verifyEd25519Signature({ ...input, message })).toEqual({
        ok: true,
        value: false,
      });
    }
    const key = await createSignedTestKey();
    const validPublicKey = key.keyRecord.publicKey;
    const validSignature = Buffer.alloc(64).toString('base64url');
    expect(
      await verifyEd25519Signature({
        publicKey: validPublicKey,
        signature: 'A'.repeat(85) + 'B',
        message,
      }),
    ).toEqual({ ok: true, value: false });

    const rejections: readonly unknown[] = [new TypeError('boom'), 'plain string', null, {}];
    for (const thrown of rejections) {
      const subtle = {
        importKey: () => Promise.reject(thrown),
      } as unknown as SubtleCrypto;
      expect(
        await verifyEd25519Signature({
          publicKey: validPublicKey,
          signature: validSignature,
          message,
          subtle,
        }),
      ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.crypto_unsupported' } });
    }
    const unsupported = {
      importKey: () => Promise.reject(new DOMException('no', 'NotSupportedError')),
    } as unknown as SubtleCrypto;
    expect(
      await verifyEd25519Signature({
        publicKey: validPublicKey,
        signature: validSignature,
        message,
        subtle: unsupported,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.crypto_unsupported' } });
  });

  it('checks key validity windows, rotation cycles/depth, crypto capability and time', async () => {
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue, {
      validUntil: '2099-01-01T00:00:00.000Z',
    });
    expect(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: rootForSignedKeys([key]),
      }),
    ).toMatchObject({ ok: true });

    const notYet = {
      ...key.keyRecord,
      validFrom: '2027-01-01T00:00:00.000Z',
    };
    expect(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: { formatVersion: 1, keys: [notYet] },
        nowMs: NOW,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_not_yet_valid' } });

    const expired = { ...key.keyRecord, validUntil: '2026-01-01T00:00:00.000Z' };
    expect(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: { formatVersion: 1, keys: [expired] },
        nowMs: NOW,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_expired' } });

    const selfCycle = {
      ...key.keyRecord,
      rotatedFrom: { keyId: key.keyId, signature: Buffer.alloc(64).toString('base64url') },
    };
    expect(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: { formatVersion: 1, keys: [selfCycle] },
        nowMs: NOW,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_rotation_invalid' } });

    const chain: CatalogTrustRoot['keys'][number][] = [];
    for (let index = 0; index < 10; index += 1) {
      chain.push({
        keyId: `chain-${index}`,
        publisherId: key.publisherId,
        algorithm: 'Ed25519',
        publicKey: key.keyRecord.publicKey,
        status: 'active',
        ...(index < 9
          ? {
              rotatedFrom: {
                keyId: `chain-${index + 1}`,
                signature: Buffer.alloc(64).toString('base64url'),
              },
            }
          : {}),
      });
    }
    const deepDescriptor = await buildSignedDescriptor(key, recipeValue, {
      keyId: 'chain-0',
      validUntil: '2099-01-01T00:00:00.000Z',
    });
    expect(
      await verifySignedRecipeDescriptor(deepDescriptor, {
        trustRoot: { formatVersion: 1, keys: chain },
        nowMs: NOW,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_rotation_invalid' } });

    const rotatedDescriptor = await buildSignedDescriptor(key, recipeValue, {
      keyId: 'rot-a',
      validUntil: '2099-01-01T00:00:00.000Z',
    });
    const rotatedKey = {
      ...key.keyRecord,
      keyId: 'rot-a',
      rotatedFrom: { keyId: 'rot-b', signature: Buffer.alloc(64).toString('base64url') },
    };
    const previousKey = {
      ...key.keyRecord,
      keyId: 'rot-b',
    };
    expect(
      await verifySignedRecipeDescriptor(rotatedDescriptor, {
        trustRoot: { formatVersion: 1, keys: [rotatedKey, previousKey] },
        nowMs: NOW,
        subtle: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.crypto_unsupported' } });

    expect(
      await verifySignedRecipeDescriptor(descriptor, {
        trustRoot: rootForSignedKeys([key]),
        nowMs: Number.NaN,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.descriptor_invalid' } });

    expect(
      await verifySignedRecipeDescriptor(
        { signature: 'x' },
        { trustRoot: rootForSignedKeys([key]) },
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.descriptor_invalid' },
    });
  });

  it('classifies signed-looking documents', () => {
    expect(looksLikeSignedDescriptorDocument(null)).toBe(false);
    expect(looksLikeSignedDescriptorDocument([])).toBe(false);
    expect(looksLikeSignedDescriptorDocument({})).toBe(false);
    expect(looksLikeSignedDescriptorDocument({ signature: 'x', schemaVersion: 1 })).toBe(false);
    expect(looksLikeSignedDescriptorDocument({ signature: 'x' })).toBe(true);
    expect(looksLikeSignedDescriptorDocument({ formatVersion: 2 })).toBe(true);
    expect(looksLikeSignedDescriptorDocument({ descriptorType: 'recipe' })).toBe(true);
  });
});

describe('recipe install signed and review edges', () => {
  it('validates signed envelopes and pasted signed documents', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    const deps = { db, policy: DESKTOP, trustRoot: rootForSignedKeys([key]), now: () => NOW };

    expect(
      await prepareRecipeInstall({ kind: 'document', document: { descriptor } }, deps),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.descriptor_invalid' } });
    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor: {}, recipe: recipeEdgeDocument() } },
        deps,
      ),
    ).toMatchObject({ ok: false });
    expect(
      await prepareRecipeInstall({ kind: 'document', document: { descriptor, recipe: {} } }, deps),
    ).toMatchObject({ ok: false, error: { code: 'extensions.recipe.invalid' } });
    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: { formatVersion: 2, recipe: recipeEdgeDocument() } },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.descriptor_invalid' } });
    expect(
      await prepareRecipeInstall({ kind: 'document', document: descriptor }, deps),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.artifact_required' } });

    expect(
      await prepareRecipeInstall(
        { kind: 'text', text: JSON.stringify({ descriptor, recipe: recipeEdgeDocument() }) },
        deps,
      ),
    ).toMatchObject({ ok: true });
    expect(
      await prepareRecipeInstall({ kind: 'text', text: JSON.stringify(descriptor) }, deps),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.artifact_required' } });
    expect(
      await prepareRecipeInstall(
        { kind: 'text', text: JSON.stringify({ formatVersion: 2, recipe: recipeEdgeDocument() }) },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.descriptor_invalid' } });
  });

  it('covers signed descriptor URL failures and agreement checks', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    const trustRoot = rootForSignedKeys([key]);
    const deps = { db, policy: DESKTOP, trustRoot, now: () => NOW };

    const envelope = jsonRoutes({
      'https://example.com/recipe.json': { descriptor, recipe: recipeEdgeDocument() },
    });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/recipe.json',
        { fetch: envelope.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: true });

    for (const bad of [{}, { signature: '' }]) {
      const routes = jsonRoutes({
        'https://example.com/desc.json': bad,
      });
      expect(
        await prepareRecipeInstallFromUrl(
          'https://example.com/desc.json',
          { fetch: routes.fetchImpl },
          deps,
        ),
      ).toMatchObject({ ok: false });
    }

    const unsafeDescriptor = await buildSignedDescriptor(key, recipeValue, {
      artifactLocator: 'https://127.0.0.1/recipe.json',
    });
    const unsafeRoutes = jsonRoutes({
      'https://example.com/desc.json': unsafeDescriptor,
      'https://127.0.0.1/recipe.json': recipeEdgeDocument(),
    });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/desc.json',
        { fetch: unsafeRoutes.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.unsafe_origin' } });

    const descriptorRoutes = jsonRoutes({ 'https://example.com/desc.json': descriptor });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/desc.json',
        { fetch: descriptorRoutes.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.http_error' } });

    const invalidArtifact = jsonRoutes({
      'https://example.com/desc.json': descriptor,
      [descriptor.artifactLocator]: {},
    });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/desc.json',
        { fetch: invalidArtifact.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.recipe.invalid' } });

    const mismatch = jsonRoutes({
      'https://example.com/desc.json': descriptor,
      [descriptor.artifactLocator]: recipeEdgeDocument({ version: '2.0.0' }),
    });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/desc.json',
        { fetch: mismatch.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.artifact_digest_mismatch' } });

    const minHostDescriptor = await buildSignedDescriptor(key, recipeValue, {
      minHostVersion: '9.0.0',
    });
    const minHostRoutes = jsonRoutes({
      'https://example.com/desc.json': minHostDescriptor,
      [minHostDescriptor.artifactLocator]: recipeEdgeDocument(),
    });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/desc.json',
        { fetch: minHostRoutes.fetchImpl },
        deps,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.host_too_old' } });
  });

  it('validates minimum host versions across policy forms and runtime platform stubs', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const trustRoot = rootForSignedKeys([key]);
    const prepareWith = async (
      minHostVersion: string,
      policy: { runtime: 'desktop' | 'web'; appVersion?: string },
    ) => {
      const descriptor = await buildSignedDescriptor(key, recipeValue, { minHostVersion });
      return prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
        { db, policy, trustRoot, now: () => NOW },
      );
    };
    expect(await prepareWith('0.0.2', { runtime: 'desktop' })).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.host_version_invalid' },
    });
    expect(await prepareWith('0.0.2', { runtime: 'desktop', appVersion: 'bad' })).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.host_version_invalid' },
    });
    expect(
      await prepareWith('0.0.2', { runtime: 'desktop', appVersion: '99999999999999999999' }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.host_version_invalid' } });
    expect(await prepareWith('0.0.2', { runtime: 'desktop', appVersion: '0.0.1' })).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.host_too_old' },
    });
    expect(await prepareWith('0.0.2', { runtime: 'desktop', appVersion: '0.0.3' })).toMatchObject({
      ok: true,
    });
    expect(await prepareWith('1.0.0', { runtime: 'desktop', appVersion: '1' })).toMatchObject({
      ok: true,
    });
    expect(await prepareWith('1.0.0', { runtime: 'desktop', appVersion: '1.0.0.0' })).toMatchObject(
      { ok: true },
    );
    expect(await prepareWith('1.0.0', { runtime: 'desktop', appVersion: '7' })).toMatchObject({
      ok: true,
    });

    const global = globalThis as { mangaversePlatform?: unknown };
    const previous = global.mangaversePlatform;
    try {
      global.mangaversePlatform = { getCapabilities: () => ({}), appVersion: '0.0.3' };
      const descriptor = await buildSignedDescriptor(key, recipeValue, { minHostVersion: '0.0.2' });
      expect(
        await prepareRecipeInstall(
          { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
          { db, trustRoot, now: () => NOW },
        ),
      ).toMatchObject({ ok: true });
    } finally {
      global.mangaversePlatform = previous;
    }
  });

  it('refuses confirm on runtime/policy, reverification, and stale review states', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const trustRoot = rootForSignedKeys([key]);
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    const deps = { db, policy: DESKTOP, trustRoot, now: () => NOW };
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
      deps,
    );
    if (!prepared.ok) throw new Error(prepared.error.message);

    expect(
      await confirmRecipeInstall(prepared.value, {
        ...deps,
        policy: { runtime: 'mobile' },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.recipe_desktop_only' },
    });
    expect(
      await confirmRecipeInstall(prepared.value, {
        ...deps,
        trustRoot: rootForSignedKeys([]),
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_unknown' } });
    expect(
      await confirmRecipeInstall(prepared.value, {
        ...deps,
        policy: { runtime: 'desktop', appVersion: 'bad' },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.invalid_version' },
    });

    const unsigned = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument() },
      { db, policy: DESKTOP },
    );
    if (!unsigned.ok) throw new Error(unsigned.error.message);
    expect(
      await confirmRecipeInstall(prepared.value, {
        db,
        policy: DESKTOP,
        trustRoot,
        now: () => NOW,
      }),
    ).toMatchObject({ ok: true });
    expect(await confirmRecipeInstall(unsigned.value, { db, policy: DESKTOP })).toMatchObject({
      ok: false,
      error: { code: 'db.extensions.stale_review' },
    });
  });
});

describe('prepare install signed registry paths', () => {
  async function signedSetup() {
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    return { key, recipeValue, descriptor, trustRoot: rootForSignedKeys([key]) };
  }

  it('reviews signed registry entries and validates descriptor/locator agreement', async () => {
    const { descriptor, trustRoot } = await signedSetup();
    const routes = jsonRoutes({
      [descriptor.artifactLocator]: recipeEdgeDocument(),
      'https://other.example/recipe.json': recipeEdgeDocument(),
    });
    const env = { fetch: routes.fetchImpl };
    const prepared = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'Edge', manifestUrl: '', descriptor },
      env,
      DESKTOP,
      { trustRoot },
    );
    expect(prepared).toMatchObject({
      ok: true,
      value: {
        step: 'awaitingConfirmation',
        preview: {
          signatureStatus: 'verified',
          signaturePublisher: 'edge-publisher',
        },
      },
    });

    expect(
      await prepareRegistryExtensionInstall(
        'https://reg.example/index.json',
        { name: 'Bad', manifestUrl: '', descriptor: {} as never },
        env,
        DESKTOP,
        { trustRoot },
      ),
    ).toMatchObject({ ok: false });

    const mismatch = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'Mismatch', manifestUrl: 'https://other.example/recipe.json', descriptor },
      env,
      DESKTOP,
      { trustRoot },
    );
    expect(mismatch).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.artifact_mismatch' },
    });
    const badUrl = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'BadUrl', manifestUrl: 'file:///tmp/r.json', descriptor },
      env,
      DESKTOP,
      { trustRoot },
    );
    expect(badUrl).toMatchObject({ ok: false });
  });

  it('maps artifact, recipe, agreement, policy and trust failures for signed entries', async () => {
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    const trustRoot = rootForSignedKeys([key]);
    const baseEntry = { name: 'Edge', manifestUrl: '', descriptor };
    const registryUrl = 'https://reg.example/index.json';

    for (const routes of [
      {},
      { [descriptor.artifactLocator]: {} },
      { [descriptor.artifactLocator]: recipeEdgeDocument({ version: '2.0.0' }) },
    ]) {
      const env = { fetch: jsonRoutes(routes).fetchImpl };
      expect(
        await prepareRegistryExtensionInstall(registryUrl, baseEntry, env, DESKTOP, { trustRoot }),
      ).toMatchObject({ ok: false });
    }

    const validRoutes = jsonRoutes({ [descriptor.artifactLocator]: recipeEdgeDocument() });
    const webPolicy = await prepareRegistryExtensionInstall(
      registryUrl,
      baseEntry,
      { fetch: validRoutes.fetchImpl },
      { runtime: 'web', appVersion: '0.0.1' },
      { trustRoot },
    );
    expect(webPolicy).toMatchObject({
      ok: true,
      value: {
        step: 'awaitingConfirmation',
      },
    });

    const failingDb = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    expect(
      await prepareRegistryExtensionInstall(
        registryUrl,
        baseEntry,
        { fetch: validRoutes.fetchImpl },
        DESKTOP,
        { trustRoot, db: failingDb },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const unsafeDescriptor = await buildSignedDescriptor(key, recipeValue, {
      artifactLocator: 'https://127.0.0.1/recipe.json',
    });
    requireEdge(
      await prepareRegistryExtensionInstall(
        registryUrl,
        { name: 'Unsafe', manifestUrl: '', descriptor: unsafeDescriptor },
        { fetch: validRoutes.fetchImpl },
        DESKTOP,
        { trustRoot },
      ),
    );
  });

  it('enforces signed registry minimum host versions and protocol empty pending URLs', async () => {
    const { recipeValue } = await signedSetup();
    const key = await createSignedTestKey();
    const trustRoot = rootForSignedKeys([key]);
    const registryUrl = 'https://reg.example/index.json';
    const cases: readonly [string, { runtime: 'desktop'; appVersion?: string }, string | null][] = [
      ['0.0.2', { runtime: 'desktop' }, 'extensions.catalog.host_version_invalid'],
      [
        '0.0.2',
        { runtime: 'desktop', appVersion: 'bad' },
        'extensions.catalog.host_version_invalid',
      ],
      [
        '0.0.2',
        { runtime: 'desktop', appVersion: '99999999999999999999' },
        'extensions.catalog.host_version_invalid',
      ],
      ['0.0.2', { runtime: 'desktop', appVersion: '0.0.1' }, 'extensions.catalog.host_too_old'],
      ['0.0.2', { runtime: 'desktop', appVersion: '0.0.3' }, null],
      ['0.0.2', { runtime: 'desktop', appVersion: '0.0.4' }, null],
      ['1.0.0', { runtime: 'desktop', appVersion: '1' }, null],
      ['1.0.0', { runtime: 'desktop', appVersion: '1.0.0.0' }, null],
    ];
    for (const [minHostVersion, policy, code] of cases) {
      const descriptor = await buildSignedDescriptor(key, recipeValue, { minHostVersion });
      const routes = jsonRoutes({ [descriptor.artifactLocator]: recipeEdgeDocument() });
      const result = await prepareRegistryExtensionInstall(
        registryUrl,
        { name: 'Min', manifestUrl: '', descriptor },
        { fetch: routes.fetchImpl },
        policy,
        { trustRoot },
      );
      expect(result).toMatchObject({ ok: code === null });
    }

    for (const pending of ['', null]) {
      const adapter = {
        protocol: {
          getPendingInstallUrl: vi.fn<() => Promise<{ ok: true; value: string | null }>>(
            async () => ({ ok: true, value: pending }),
          ),
        },
      } as never;
      expect(
        await prepareProtocolExtensionInstall(adapter, { fetch: async () => new Response('{}') }),
      ).toMatchObject({
        ok: true,
        value: { step: 'idle' },
      });
    }
  });
});

function requireEdge(result: { readonly ok: boolean }): void {
  if (result.ok) throw new Error('expected failure');
}
