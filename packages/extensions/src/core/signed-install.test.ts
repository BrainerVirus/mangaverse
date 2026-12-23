import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { listExtensionRegistries, listInstalledExtensions } from '@app/db';
import {
  canonicalDocumentText,
  recipeDocumentDigest,
  validateRecipeDocument,
  type Recipe,
} from '@app/extensions-sdk';

import {
  loadCatalogTrustState,
  trustCustomPublisherKey,
  CATALOG_TRUST_STATE_SETTING_KEY,
} from './catalog-trust-store.js';
import { getAppSetting, type AppDrizzleDb } from '@app/db';
import {
  confirmRecipeInstall,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';
import {
  fetchExtensionRegistryDocumentFromUrl,
  importExtensionRegistry,
  parseExtensionImportDocument,
  parseExtensionRegistryDocument,
  verifyExtensionImportPreview,
} from './registry-import.js';
import { prepareRegistryExtensionInstall } from './prepare-install.js';
import { confirmExtensionInstall } from './confirm-install.js';
import { checkInstalledRecipe } from './recipe-install.js';
import {
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
} from './update-check.js';
import {
  buildPublisherKeyTrustInfo,
  descriptorSigningText,
  publisherKeyFingerprint,
  type CatalogTrustRoot,
  type PublisherKeyRecord,
  type SignedRecipeDescriptor,
} from './registry-signatures.js';
import type * as OfficialWeb from './official-web.js';

// One release approved for web at 1.0.0 only, like the pins in `official-web.ts`.
vi.mock('./official-web.js', async (importOriginal) => {
  const actual = await importOriginal<typeof OfficialWeb>();
  return {
    ...actual,
    officialWebGateway: (...args: Parameters<typeof actual.officialWebGateway>) =>
      args[0].manifest.id === 'web-recipe' && args[0].manifest.version === '1.0.0'
        ? { required: true, version: '1.0.0', digest: 'plan' }
        : actual.officialWebGateway(...args),
  };
});

const FIXED_NOW = Date.parse('2026-06-01T00:00:00.000Z');
const policy = { runtime: 'desktop' as const, appVersion: '0.0.3' };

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
    keyRecord: {
      keyId,
      publisherId,
      algorithm: 'Ed25519',
      publicKey,
      status: 'active',
    },
  };
}

async function signedRecipeDescriptor(
  key: TestKey,
  recipe: Recipe,
  overrides: Record<string, unknown> = {},
): Promise<SignedRecipeDescriptor> {
  const digest = await recipeDocumentDigest(recipe);
  const payload: Record<string, unknown> = {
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
  const signedPayload = { ...payload, signature: '' };
  const signatureInput = descriptorSigningText(signedPayload).slice(
    'mangaverse.descriptor.v2\n'.length,
  );
  expect(signatureInput).toBe(canonicalDocumentText(payload));
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    key.privateKey,
    new TextEncoder().encode(descriptorSigningText(signedPayload)),
  );
  return {
    ...payload,
    signature: Buffer.from(new Uint8Array(signature)).toString('base64url'),
  } as SignedRecipeDescriptor;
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

/**
 * Mutates the final signature character to a guaranteed different one. Replacing
 * a suffix with a fixed literal could be a no-op for a random key whose
 * signature already ends that way (e.g. 1/4096 chance for 'AA').
 */
function tamperSignature(signature: string): string {
  const last = signature.slice(-1);
  const replacement = last === 'A' ? 'B' : 'A';
  return `${signature.slice(0, -1)}${replacement}`;
}

function jsonFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (!(url in routes)) {
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(routes[url]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { fetch, calls };
}

async function expectError(
  result: { readonly ok: boolean; readonly error?: { code: string } },
  code: string,
) {
  expect(result.ok).toBe(false);
  expect(result.error?.code).toBe(code);
}

describe('signed recipe install and update', () => {
  it('reviews and installs a signed bundle with verified publisher proof persisted device-locally', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };

    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: { descriptor, recipe } },
      deps,
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.authenticity).toMatchObject({
      status: 'verified',
      registryId: 'official',
      publisherId: 'test-publisher',
      keyId: 'test-key-2026',
      revision: 1,
      keyTrust: { status: 'official', trusted: true },
    });

    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error('expected stored trust state');
    expect(state.value.revisions['test-publisher/comick-recipe']).toMatchObject({
      revision: 1,
      digest: descriptor.digest,
    });

    expect(await confirmRecipeInstall(prepared.value, deps)).toEqual({
      ok: true,
      value: undefined,
    });
    const installed = await listInstalledExtensions(db);
    expect(installed[0]?.manifest.signature).toBe(descriptor.signature);
    expect(installed[0]?.manifest.source.publisher).toBe('test-publisher');
    expect(installed[0]?.manifest.checksum).toBe(descriptor.digest);
    const checked = await checkInstalledRecipe(installed[0]!, policy);
    expect(checked.ok).toBe(true);
  });

  it('refuses tampered bundles, unknown/revoked keys and unsupported WebCrypto typed with zero writes', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };

    const tamperedRecipe = baseRecipe({
      domains: ['api.comick.dev', 'meo.comick.pictures', 'evil.example'],
    });
    await expectError(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe: tamperedRecipe } },
        deps,
      ),
      'extensions.catalog.artifact_digest_mismatch',
    );

    await expectError(
      await prepareRecipeInstall(
        {
          kind: 'document',
          document: {
            descriptor: { ...descriptor, declaredDomains: ['evil.example'] },
            recipe,
          },
        },
        deps,
      ),
      'extensions.catalog.signature_invalid',
    );
    await expectError(
      await prepareRecipeInstall(
        {
          kind: 'document',
          document: {
            descriptor: { ...descriptor, keyId: 'missing-key' },
            recipe,
          },
        },
        deps,
      ),
      'extensions.catalog.key_unknown',
    );
    await expectError(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe } },
        {
          ...deps,
          trustRoot: { ...rootFor([key]), revokedKeys: [key.keyId] },
        },
      ),
      'extensions.catalog.key_revoked',
    );
    await expectError(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe } },
        { ...deps, subtle: null },
      ),
      'extensions.catalog.crypto_unsupported',
    );
    await expectError(
      await prepareRecipeInstall({ kind: 'document', document: descriptor }, deps),
      'extensions.catalog.artifact_required',
    );

    expect(await listInstalledExtensions(db)).toEqual([]);
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('keeps unsigned manual desktop recipes explicitly unverified', async () => {
    const { db } = await createSqlJsHarness();
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe() },
      { db, policy },
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.authenticity).toEqual({
      status: 'unverified',
      reason: 'unsigned-manual',
    });
  });

  it('verifies a signed descriptor URL before fetching its artifact and refuses tamper with zero artifact I/O', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const descriptorUrl = 'https://catalog.example/descriptor.json';
    const artifactUrl = descriptor.artifactLocator;
    const routes = {
      [descriptorUrl]: { ...descriptor, declaredDomains: ['evil.example'] },
      [artifactUrl]: recipe,
    };
    const { fetch, calls } = jsonFetch(routes);
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };

    await expectError(
      await prepareRecipeInstallFromUrl(descriptorUrl, { fetch }, deps),
      'extensions.catalog.signature_invalid',
    );
    expect(calls).toEqual([descriptorUrl]);
    expect(await listInstalledExtensions(db)).toEqual([]);
  });

  it('installs from a signed descriptor URL, updates through a signed descriptor, and refuses unsigned downgrade', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const descriptorUrl = 'https://catalog.example/descriptor.json';
    const artifactUrl = descriptor.artifactLocator;
    const routes: Record<string, unknown> = {
      [descriptorUrl]: descriptor,
      [artifactUrl]: recipe,
    };
    const { fetch, calls } = jsonFetch(routes);
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };

    const prepared = await prepareRecipeInstallFromUrl(descriptorUrl, { fetch }, deps);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.manifestUrl).toBe(descriptorUrl);
    expect(prepared.value.authenticity.status).toBe('verified');
    expect(calls).toEqual([descriptorUrl, artifactUrl]);
    expect(await confirmRecipeInstall(prepared.value, deps)).toMatchObject({ ok: true });
    const listed = await listInstalledExtensions(db);
    expect(listed[0]?.manifestUrl).toBe(descriptorUrl);

    const updatedRecipe = baseRecipe({ version: '1.1.0' });
    const updatedDescriptor = await signedRecipeDescriptor(key, updatedRecipe, {
      revision: 2,
    });
    routes[descriptorUrl] = updatedDescriptor;
    routes[artifactUrl] = updatedRecipe;
    const update = await checkProviderUpdate('comick-recipe', {
      db,
      fetch,
      policy,
      trustRoot: rootFor([key]),
      verificationNow: () => FIXED_NOW,
    });
    expect(update).toMatchObject({ status: 'available', remoteVersion: '1.1.0' });
    if (update.remoteManifest === undefined) throw new Error('missing update');
    expect(
      await applyProviderUpdate('comick-recipe', update.remoteManifest, {
        db,
        policy,
        trustRoot: rootFor([key]),
        now: () => FIXED_NOW,
      }),
    ).toMatchObject({ ok: true });

    // An unsigned recipe at the signed descriptor URL is refused as an update.
    routes[descriptorUrl] = baseRecipe({ version: '1.2.0' });
    const downgrade = await checkProviderUpdate('comick-recipe', {
      db,
      fetch,
      policy,
      trustRoot: rootFor([key]),
      verificationNow: () => FIXED_NOW,
    });
    expect(downgrade).toMatchObject({ status: 'invalid' });
  });

  async function installSignedFromUrl(ids: readonly string[]) {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const routes: Record<string, unknown> = {};
    const { fetch } = jsonFetch(routes);
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };
    const publish = async (
      id: string,
      overrides: Record<string, unknown>,
      revision: number,
      signer: TestKey = key,
    ) => {
      const recipe = baseRecipe({ id, ...overrides });
      const artifactLocator = `https://catalog.example/recipes/${id}.json`;
      routes[`https://catalog.example/${id}.json`] = await signedRecipeDescriptor(signer, recipe, {
        revision,
        artifactLocator,
      });
      routes[artifactLocator] = recipe;
    };
    for (const id of ids) {
      await publish(id, {}, 1);
      const prepared = await prepareRecipeInstallFromUrl(
        `https://catalog.example/${id}.json`,
        { fetch },
        deps,
      );
      if (!prepared.ok) throw new Error(prepared.error.message);
      expect(await confirmRecipeInstall(prepared.value, deps)).toMatchObject({ ok: true });
    }
    const check = {
      db,
      fetch,
      policy,
      trustRoot: rootFor([key]),
      verificationNow: () => FIXED_NOW,
    };
    return { db, key, publish, check };
  }

  it('keeps every provider revision floor when signed checks run concurrently', async () => {
    const ids = ['one-recipe', 'two-recipe', 'three-recipe'];
    const { db, publish, check } = await installSignedFromUrl(ids);
    for (const id of ids) await publish(id, { version: '1.1.0' }, 5);

    const results = await checkAllProviderUpdates(check);

    expect(results.map((result) => result.status)).toEqual(['available', 'available', 'available']);
    expect(results.map((result) => result.requiresConfirmation)).toEqual([false, false, false]);
    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error(state.error.message);
    expect(JSON.stringify(state.value).match(/"revision":5/g)).toHaveLength(3);
  });

  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  /** Pauses the `nth` call of one crypto method until released. */
  function gatedSubtle(method: 'digest' | 'verify', nth: number) {
    const reached = deferred();
    const gate = deferred();
    let calls = 0;
    const subtle = new Proxy(crypto.subtle, {
      get(target, name) {
        const value = Reflect.get(target, name) as (...args: unknown[]) => Promise<unknown>;
        if (name !== method) return value.bind(target);
        return async (...args: unknown[]) => {
          if (++calls === nth) {
            reached.resolve();
            await gate.promise;
          }
          return value.apply(target, args);
        };
      },
    });
    return { subtle, reached: reached.promise, release: () => gate.resolve() };
  }

  /** Lets `task` finish if nothing holds it back, without waiting on the lock. */
  const settleOrWait = (task: Promise<unknown>) =>
    Promise.race([task, new Promise((resolve) => setTimeout(resolve, 250))]);

  async function otherKeyTrust() {
    const other = await createTestKey('other-key', 'other-publisher');
    const fingerprint = await publisherKeyFingerprint(other.keyRecord);
    if (!fingerprint.ok) throw new Error(fingerprint.error.message);
    return buildPublisherKeyTrustInfo(other.keyRecord, fingerprint.value, 'first-use');
  }

  async function expectKeyAndFloor(db: AppDrizzleDb) {
    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error(state.error.message);
    expect(state.value.customKeys.map((entry) => entry.keyId)).toContain('other-key');
    expect(Object.values(state.value.revisions).map((floor) => floor.revision)).toEqual([5]);
  }

  it('keeps the revision floor when a key is trusted while a check runs', async () => {
    const { db, key, publish, check } = await installSignedFromUrl(['one-recipe']);
    await publish('one-recipe', { version: '1.1.0' }, 5);
    const paused = gatedSubtle('digest', 2);

    const trusting = trustCustomPublisherKey(db, {
      key: await otherKeyTrust(),
      trustRoot: rootFor([key]),
      subtle: paused.subtle,
    });
    await paused.reached;
    const checking = checkAllProviderUpdates(check);
    await settleOrWait(checking);
    paused.release();

    expect(await trusting).toMatchObject({ ok: true });
    await checking;
    await expectKeyAndFloor(db);
  });

  it('keeps a key the user trusted while a check was saving', async () => {
    const { db, key, publish, check } = await installSignedFromUrl(['one-recipe']);
    await publish('one-recipe', { version: '1.1.0' }, 5);
    // The second verification is the one inside the check's read-verify-write.
    const paused = gatedSubtle('verify', 2);

    const checking = checkAllProviderUpdates({ ...check, subtle: paused.subtle });
    await paused.reached;
    const trusting = trustCustomPublisherKey(db, {
      key: await otherKeyTrust(),
      trustRoot: rootFor([key]),
    });
    await settleOrWait(trusting);
    paused.release();

    await checking;
    expect(await trusting).toMatchObject({ ok: true });
    await expectKeyAndFloor(db);
  });

  it('asks for review on web when an update loses web approval', async () => {
    const { publish, check } = await installSignedFromUrl(['web-recipe']);
    await publish('web-recipe', { version: '1.1.0' }, 2);

    const [onWeb] = await checkAllProviderUpdates({
      ...check,
      policy: { runtime: 'web', appVersion: '0.0.3' },
    });
    const [onDesktop] = await checkAllProviderUpdates(check);

    expect(onWeb).toMatchObject({
      status: 'available',
      requiresConfirmation: true,
      reviewReasons: ['web-access'],
    });
    expect(onDesktop).toMatchObject({ requiresConfirmation: false, reviewReasons: [] });
  });

  it('asks for confirmation when a signed update rotates to another publisher key', async () => {
    const { publish, check, key } = await installSignedFromUrl(['one-recipe']);
    const next = await createTestKey('next-key', key.publisherId);
    await publish('one-recipe', { version: '1.1.0' }, 2, next);

    const [result] = await checkAllProviderUpdates({
      ...check,
      trustRoot: rootFor([key, next]),
    });

    expect(result).toMatchObject({
      status: 'available',
      requiresConfirmation: true,
      reviewReasons: ['publisher-key'],
    });
  });

  it('rejects a replayed older signed descriptor after a newer revision is accepted', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe1 = baseRecipe();
    const descriptor1 = await signedRecipeDescriptor(key, recipe1, { revision: 1 });
    const recipe2 = baseRecipe({ version: '1.1.0' });
    const descriptor2 = await signedRecipeDescriptor(key, recipe2, { revision: 2 });
    const deps = { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW };

    const second = await prepareRecipeInstall(
      { kind: 'document', document: { descriptor: descriptor2, recipe: recipe2 } },
      deps,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(await confirmRecipeInstall(second.value, deps)).toMatchObject({ ok: true });

    const replay = await prepareRecipeInstall(
      { kind: 'document', document: { descriptor: descriptor1, recipe: recipe1 } },
      deps,
    );
    await expectError(replay, 'extensions.catalog.revision_rollback');
  });
});

describe('signed registry import and install', () => {
  const registryUrl = 'https://catalog.example/registry.json';

  it('parses, verifies and imports a signed registry document, refusing tampered entries with no writes', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const document = {
      name: 'Official',
      registryUrl,
      entries: [{ name: 'Comick (recipe)', descriptor }],
    };
    const parsed = parseExtensionRegistryDocument(document);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.entries[0]?.descriptor).toEqual(descriptor);
    expect(parsed.value.entries[0]?.manifestUrl).toBe(descriptor.artifactLocator);
    expect(parsed.value.entries[0]?.verification).toBeUndefined();

    const { fetch } = jsonFetch({ [registryUrl]: document });
    const fetched = await fetchExtensionRegistryDocumentFromUrl(
      registryUrl,
      { fetch },
      { trustRoot: rootFor([key]), now: () => FIXED_NOW },
    );
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.entries[0]?.verification).toMatchObject({
      registryId: 'official',
      publisherId: 'test-publisher',
      keyId: 'test-key-2026',
      revision: 1,
      keyTrust: { status: 'official', trusted: true },
    });

    const imported = await importExtensionRegistry(
      { document },
      { db },
      { trustRoot: rootFor([key]), now: () => FIXED_NOW },
    );
    expect(imported.ok).toBe(true);
    expect(await listExtensionRegistries(db)).toHaveLength(1);
    const state = await loadCatalogTrustState(db);
    expect(state.ok && state.value.revisions['test-publisher/comick-recipe']?.revision).toBe(1);

    const tamperedDoc = {
      ...document,
      entries: [
        {
          name: 'Comick (recipe)',
          descriptor: { ...descriptor, revision: 2, digest: 'e'.repeat(64) },
        },
      ],
    };
    const tampered = await importExtensionRegistry(
      { document: tamperedDoc },
      { db },
      { trustRoot: rootFor([key]), now: () => FIXED_NOW },
    );
    await expectError(tampered, 'extensions.catalog.signature_invalid');

    const unsignedDoc = {
      name: 'Broken',
      registryUrl,
      entries: [
        { name: 'Comick (recipe)', manifestUrl: descriptor.artifactLocator, signature: 'x' },
      ],
    };
    const malformed = parseExtensionRegistryDocument(unsignedDoc);
    expect(malformed.ok).toBe(false);
  });

  it('verifies a pasted registry preview async without fetching, preserving verified and unverified states', async () => {
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const signed = parseExtensionImportDocument({
      name: 'Official',
      registryUrl,
      entries: [{ name: 'Comick (recipe)', descriptor }],
    });
    if (!signed.ok) throw new Error(signed.error.message);
    const verified = await verifyExtensionImportPreview(signed.value, {
      trustRoot: rootFor([key]),
      now: () => FIXED_NOW,
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value.entries[0]?.verification).toMatchObject({
      registryId: 'official',
      publisherId: 'test-publisher',
      keyId: 'test-key-2026',
      revision: 1,
      keyTrust: { status: 'official', trusted: true },
    });

    const tamperedPreview = {
      ...signed.value,
      entries: [
        {
          ...signed.value.entries[0]!,
          descriptor: { ...descriptor, revision: 2, digest: 'f'.repeat(64) },
        },
      ],
    };
    await expectError(
      await verifyExtensionImportPreview(tamperedPreview, {
        trustRoot: rootFor([key]),
        now: () => FIXED_NOW,
      }),
      'extensions.catalog.signature_invalid',
    );

    const legacy = parseExtensionImportDocument({
      name: 'Legacy',
      registryUrl,
      entries: [{ name: 'Unsigned', manifestUrl: 'https://example.com/manifest.json' }],
    });
    if (!legacy.ok) throw new Error(legacy.error.message);
    const legacyVerified = await verifyExtensionImportPreview(legacy.value, {
      trustRoot: rootFor([key]),
      now: () => FIXED_NOW,
    });
    expect(legacyVerified.ok).toBe(true);
    if (!legacyVerified.ok) return;
    expect(legacyVerified.value.entries[0]?.verification).toBeUndefined();
    expect(legacyVerified.value.entries[0]?.descriptor).toBeUndefined();
  });

  it('prepares a signed registry install after verifying descriptor/artifact agreement and shows verified proof', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const parsed = parseExtensionRegistryDocument({
      name: 'Official',
      registryUrl,
      entries: [{ name: 'Comick (recipe)', descriptor }],
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const entry = parsed.value.entries[0]!;
    const { fetch, calls } = jsonFetch({ [descriptor.artifactLocator]: recipe });
    const deps = { trustRoot: rootFor([key]), now: () => FIXED_NOW };
    const prepared = await prepareRegistryExtensionInstall(registryUrl, entry, { fetch }, policy, {
      db,
      ...deps,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.step).toBe('awaitingConfirmation');
    expect(prepared.value.preview?.signatureStatus).toBe('verified');
    expect(prepared.value.preview?.signatureKeyId).toBe('test-key-2026');
    expect(prepared.value.preview?.signaturePublisher).toBe('test-publisher');
    expect(prepared.value.signedDescriptor).toEqual(descriptor);
    expect(calls).toEqual([descriptor.artifactLocator]);

    const confirmed = await confirmExtensionInstall(
      prepared.value,
      { db, policy, trustRoot: rootFor([key]), now: () => FIXED_NOW },
      true,
    );
    expect(confirmed.ok).toBe(true);
    const rows = await listInstalledExtensions(db);
    expect(rows[0]?.manifest.signature).toBe(descriptor.signature);
    expect(rows[0]?.manifest.source.publisher).toBe('test-publisher');
    expect(await checkInstalledRecipe(rows[0]!, policy)).toMatchObject({ ok: true });
  });

  it('refuses invalid signed registry artifacts before any artifact fetch and typed on artifact tamper', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createTestKey();
    const recipe = baseRecipe();
    const descriptor = await signedRecipeDescriptor(key, recipe);
    const parsed = parseExtensionRegistryDocument({
      name: 'Official',
      registryUrl,
      entries: [{ name: 'Comick (recipe)', descriptor }],
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const entry = parsed.value.entries[0]!;
    const deps = { trustRoot: rootFor([key]), now: () => FIXED_NOW };

    const badSignatureFetch = vi.fn<typeof globalThis.fetch>();
    const badSignature = await prepareRegistryExtensionInstall(
      registryUrl,
      {
        ...entry,
        descriptor: { ...descriptor, signature: tamperSignature(descriptor.signature) },
      },
      { fetch: badSignatureFetch },
      policy,
      { db, ...deps },
    );
    await expectError(badSignature, 'extensions.catalog.signature_invalid');
    expect(badSignatureFetch).not.toHaveBeenCalled();

    const revokedFetch = vi.fn<typeof globalThis.fetch>();
    const revoked = await prepareRegistryExtensionInstall(
      registryUrl,
      entry,
      { fetch: revokedFetch },
      policy,
      { db, ...deps, trustRoot: { ...rootFor([key]), revokedKeys: [key.keyId] } },
    );
    await expectError(revoked, 'extensions.catalog.key_revoked');
    expect(revokedFetch).not.toHaveBeenCalled();

    const tamperedArtifact = baseRecipe({ languages: ['fr'] });
    const { fetch } = jsonFetch({ [descriptor.artifactLocator]: tamperedArtifact });
    const mismatch = await prepareRegistryExtensionInstall(registryUrl, entry, { fetch }, policy, {
      db,
      ...deps,
    });
    await expectError(mismatch, 'extensions.catalog.artifact_digest_mismatch');
    expect(await listInstalledExtensions(db)).toEqual([]);
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });
});
