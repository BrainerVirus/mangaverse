import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { upsertInstalledExtension, type AppDrizzleDb } from '@app/db';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  rootForSignedKeys,
} from './__tests__/signed-fixture.js';
import { validateProviderSettings } from './settings.js';
import { confirmExtensionInstall } from './confirm-install.js';
import { listInstalledProviders, updateInstalledProviderManifest } from './providers-ops.js';
import { createExtensionInstallSession, transitionExtensionInstall } from './install-session.js';
import {
  confirmRecipeInstall,
  installedRecipe,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';
import {
  draftFromSettings,
  emptyProviderSettingsDraft,
  providerSettingsSelectionPreview,
} from '../settings-draft.js';
import { recordExtensionLog, listProviderActivity } from './extension-logs.js';
import { fetchManifestFromUrl } from './manifest-fetch.js';
import { createRecipeIdentityMapping } from '../recipe-identity.js';
import { parseCollectionResponse } from '../mangadex/schemas.js';
import { recipeChecksum, recipeToManifest } from './recipe-manifest.js';

type JsonObject = Record<string, unknown>;

function manifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  return {
    id: toProviderId('remain-demo'),
    name: 'Remain demo',
    version: '1.0.0',
    source: { url: 'https://example.com/provider' },
    compatibility: { platforms: ['web', 'desktop'] },
    capabilities: {},
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    ...overrides,
  };
}

function preview(m: ProviderManifest, url: string) {
  return {
    providerName: m.name,
    providerId: m.id,
    version: m.version,
    sourceUrl: m.source.url,
    manifestUrl: url,
    domains: [],
    platforms: m.compatibility.platforms,
    capabilities: m.capabilities,
    capabilityLimitations: [],
    permissions: m.permissions,
    languages: m.languages,
    contentFlags: m.contentFlags,
    checksumStatus: 'absent' as const,
    signatureStatus: 'absent' as const,
    warnings: [],
  };
}

function recipeValue(document: JsonObject = recipeEdgeDocument()): Recipe {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('remaining small branch edges', () => {
  it('covers auth capability branches and rejects auth placeholders without auth', () => {
    const placeholder = { authStatePlaceholder: 'anonymous' as const };
    expect(
      validateProviderSettings(manifest({ capabilities: { 'auth.logout': true } }), placeholder).ok,
    ).toBe(true);
    expect(
      validateProviderSettings(manifest({ capabilities: { 'auth.library': true } }), placeholder)
        .ok,
    ).toBe(true);
    expect(validateProviderSettings(manifest({ capabilities: {} }), placeholder)).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.settings.unsupported' },
    });
  });

  it('previews an all override and an incomplete only override with an only app choice', () => {
    const draft = { ...emptyProviderSettingsDraft(), contentSelection: 'all' as const };
    expect(
      providerSettingsSelectionPreview(draft, { kind: 'only', tags: ['en'] }, ['en', 'ja']),
    ).toMatchObject({ selection: { kind: 'all' } });
    const overridden = draftFromSettings({ contentSelection: { kind: 'all' } });
    expect(overridden.contentSelection).toBe('all');

    const incomplete = { ...emptyProviderSettingsDraft(), contentSelection: 'only' as const };
    expect(
      providerSettingsSelectionPreview(incomplete, { kind: 'only', tags: ['ja'] }, ['en', 'ja']),
    ).toMatchObject({ source: 'app', languages: ['ja'], noMatch: false });
  });

  it('records filtered details and maps missing error fields', async () => {
    const { db } = await createSqlJsHarness();
    await recordExtensionLog(db, {
      providerId: 'p',
      level: 'warn',
      code: 'extensions.remaining',
      message: 'Filtered details',
      details: { token: 'secret' },
    });
    await recordExtensionLog(db, {
      providerId: 'p',
      level: 'warn',
      code: 'extensions.remaining',
      message: 'Empty details',
      details: {},
    });
    const entries = await listProviderActivity(db, 'p');
    expect(entries).toHaveLength(2);
  });

  it('returns an aborted fetch error when abort happens during a failed body read', async () => {
    const controller = new AbortController();
    const fetchImpl = async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      controller.abort();
      return new Response(
        new ReadableStream({
          start(streamController) {
            streamController.error(new Error('read failed'));
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const result = await fetchManifestFromUrl('https://example.com/m.json', {
      fetch: fetchImpl,
      signal: controller.signal,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.fetch.aborted' },
    });
  });

  it('updates a provider without a manifest URL and maps chapter volume', async () => {
    const { db } = await createSqlJsHarness();
    const m = manifest({
      id: toProviderId('no-url-provider'),
      name: 'No url',
      capabilities: { 'discovery.search': true },
    });
    await upsertInstalledExtension(db, {
      id: toExtensionInstallId(String(m.id)),
      manifest: m,
      sourceUrl: m.source.url,
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    const updated = await updateInstalledProviderManifest(
      toExtensionInstallId(String(m.id)),
      { ...m, version: '2.0.0' },
      { db },
    );
    expect(updated.ok).toBe(true);
    const listed = await listInstalledProviders(db);
    expect(listed).toMatchObject({ ok: true });
    if (!listed.ok) return;
    expect(listed.value[0]?.manifest.source.manifestUrl).toBeUndefined();
    expect(listed.value[0]?.installedVersion).toBe('2.0.0');

    const mapping = createRecipeIdentityMapping('edge', 'https://example.com');
    const detail = mapping.toMangaDetailData(
      'm1',
      { providerMangaId: 'm1' as never, titles: [{ value: 'T' }] },
      [{ id: 'c1', title: 'C', index: 1, volume: '3' }],
    );
    expect(detail.chapters[0]?.volume).toBe('3');
  });

  it('returns a non-empty string description from MangaDex collection parsing', () => {
    const collection = parseCollectionResponse(
      {
        data: [
          {
            id: 'a',
            attributes: { title: { en: 'Title' }, description: 'Plain description' },
          },
        ],
      },
      '/manga',
    );
    expect(collection.entities[0]?.attributes.description).toBe('Plain description');
  });
});

describe('confirm and recipe install remaining branches', () => {
  async function signedSetup() {
    const key = await createSignedTestKey();
    const recipe = recipeValue();
    const descriptor = await buildSignedDescriptor(key, recipe);
    return { key, recipe, descriptor, trustRoot: rootForSignedKeys([key]) };
  }

  it('uses default verification options, failing trust state and revoked trust during confirm', async () => {
    const { db } = await createSqlJsHarness();
    const { key, recipe, descriptor, trustRoot } = await signedSetup();
    const defaultOptions = await prepareRecipeInstall(
      { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
      { db, policy: { runtime: 'desktop', appVersion: '0.0.3' } },
    );
    expect(defaultOptions).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.key_unknown' },
    });

    const failingDb = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
        { db: failingDb, policy: { runtime: 'desktop', appVersion: '0.0.3' }, trustRoot },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const url = 'https://example.com/recipe.json';
    const manifest = recipeToManifest(recipe, {
      checksum: await recipeChecksum(recipe),
      manifestUrl: url,
      publisher: key.publisherId,
      signature: descriptor.signature,
    });
    let session = createExtensionInstallSession();
    session = transitionExtensionInstall(session, { type: 'startFromManualUrl', url });
    session = transitionExtensionInstall(session, {
      type: 'manifestFetched',
      manifest,
      preview: preview(manifest, url),
      source: { kind: 'manual', manifestUrl: url },
      signedDescriptor: descriptor,
    });

    expect(
      await confirmExtensionInstall(session, {
        db,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
        trustRoot: rootForSignedKeys([]),
        now: () => Date.parse('2026-06-01T00:00:00.000Z'),
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_unknown' } });

    expect(
      await confirmExtensionInstall(session, {
        db,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
        subtle: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.key_unknown' } });
    expect(
      await confirmExtensionInstall(session, {
        db,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
        trustRoot,
        subtle: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.crypto_unsupported' } });

    expect(
      await confirmExtensionInstall(session, {
        db: failingDb,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
        trustRoot,
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const proxyDb = withBrokenWrites(db);
    expect(
      await confirmExtensionInstall(session, {
        db: proxyDb,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
        trustRoot,
        now: () => Date.parse('2026-06-01T00:00:00.000Z'),
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });
  });

  it('confirms a reviewed session without preview warnings and rejects unsigned with defaults', async () => {
    const { db } = await createSqlJsHarness();
    const m = manifest({
      id: toProviderId('confirm-warnings'),
      name: 'Warnings',
      capabilities: { 'discovery.search': true },
    });
    const url = 'https://example.com/confirm-warnings.json';
    let session = createExtensionInstallSession();
    session = transitionExtensionInstall(session, { type: 'startFromManualUrl', url });
    session = transitionExtensionInstall(session, {
      type: 'manifestFetched',
      manifest: m,
      preview: preview(m, url),
      source: { kind: 'manual', manifestUrl: url },
    });
    delete (session as unknown as { preview?: unknown }).preview;
    expect(await confirmExtensionInstall(session, { db })).toMatchObject({ ok: true });

    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument() },
      { db, policy: { runtime: 'desktop', appVersion: '0.0.3' } },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    const unsupported = { db, policy: { runtime: 'mobile' as const } };
    expect(await confirmRecipeInstall(prepared.value, unsupported)).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.recipe_desktop_only' },
    });
    expect(
      await prepareRecipeInstall({ kind: 'document', document: recipeEdgeDocument() }, unsupported),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.recipe_desktop_only' } });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/recipe.json',
        { fetch: async () => new Response('{}') },
        unsupported,
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.recipe_desktop_only' } });
  });

  it('covers review policy failures, saved failures, descriptor URL trust failure and update flow', async () => {
    const { db } = await createSqlJsHarness();
    const { descriptor, trustRoot } = await signedSetup();
    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: recipeEdgeDocument() },
        { db, policy: { runtime: 'desktop', appVersion: 'bad' } },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.invalid_version' } });

    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
        { db, policy: { runtime: 'desktop', appVersion: 'bad' }, trustRoot },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.invalid_version' } });

    const failingDb = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    const descriptorFetch = async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(descriptor), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/descriptor.json',
        { fetch: descriptorFetch },
        { db: failingDb, policy: { runtime: 'desktop', appVersion: '0.0.3' }, trustRoot },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const proxyDb = withBrokenWrites(db);
    expect(
      await prepareRecipeInstall(
        { kind: 'document', document: { descriptor, recipe: recipeEdgeDocument() } },
        {
          db: proxyDb,
          policy: { runtime: 'desktop', appVersion: '0.0.3' },
          trustRoot,
          now: () => Date.parse('2026-06-01T00:00:00.000Z'),
        },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const valid = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument() },
      { db, policy: { runtime: 'desktop', appVersion: '0.0.3' } },
    );
    if (!valid.ok) throw new Error(valid.error.message);
    expect(
      await confirmRecipeInstall(valid.value, {
        db,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
      }),
    ).toMatchObject({
      ok: true,
    });

    const update = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument({ version: '1.1.0' }) },
      { db, policy: { runtime: 'desktop', appVersion: '0.0.3' } },
    );
    if (!update.ok) throw new Error(update.error.message);
    expect(
      await confirmRecipeInstall(update.value, {
        db,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
      }),
    ).toMatchObject({
      ok: true,
    });

    const listed = await listInstalledProviders(db);
    if (!listed.ok) throw new Error('expected listed');
    expect(installedRecipe(listed.value[0]!)).not.toBeNull();

    const writeErr = {
      ok: false as const,
      error: { code: 'db.extensions.write_failed', message: 'write failed' },
    };
    const writeProxy = withBrokenWrites(db, writeErr);
    const failingReview = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument({ id: 'write-fail', name: 'Write fail' }) },
      { db, policy: { runtime: 'desktop', appVersion: '0.0.3' } },
    );
    if (!failingReview.ok) throw new Error(failingReview.error.message);
    expect(
      await confirmRecipeInstall(failingReview.value, {
        db: writeProxy,
        policy: { runtime: 'desktop', appVersion: '0.0.3' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.extensions.write_failed' } });
  });

  it('fails a signed registry save when the trust store cannot write', async () => {
    const { db } = await createSqlJsHarness();
    const { descriptor, trustRoot } = await signedSetup();
    const proxyDb = withBrokenWrites(db);
    const { prepareRegistryExtensionInstall } = await import('./prepare-install.js');
    expect(
      await prepareRegistryExtensionInstall(
        'https://reg.example/index.json',
        { name: 'Signed', manifestUrl: '', descriptor },
        {
          fetch: async () =>
            new Response(JSON.stringify(recipeEdgeDocument()), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        },
        { runtime: 'desktop', appVersion: '0.0.3' },
        { trustRoot, db: proxyDb, now: () => Date.parse('2026-06-01T00:00:00.000Z') },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.trust_store_failed' } });

    const hostPolicyUndefined = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      {
        name: 'Min',
        manifestUrl: '',
        descriptor: await buildSignedDescriptor(await createSignedTestKey(), parsedRecipe(), {
          minHostVersion: '0.0.1',
        }),
      },
      { fetch: async () => new Response('{}') },
      undefined,
      {},
    );
    expect(hostPolicyUndefined.ok).toBe(false);
  });
});

function parsedRecipe() {
  return recipeValue();
}

function withBrokenWrites(db: AppDrizzleDb, transactionResult?: unknown): AppDrizzleDb {
  const handler: ProxyHandler<AppDrizzleDb> = {
    get(target, property) {
      if (property === 'transaction') {
        return () => {
          if (transactionResult !== undefined) return transactionResult;
          throw new Error('write blocked');
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  };
  return new Proxy(db, handler);
}
