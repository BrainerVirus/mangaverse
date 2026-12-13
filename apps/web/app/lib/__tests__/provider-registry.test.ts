/**
 * @vitest-environment node
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import { recipeChecksum, toRecipeAppMangaId } from '@app/extensions';
import { validateRecipeDocument } from '@app/extensions-sdk';
import { applyBackupRestore, listInstalledExtensions } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import type { ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import {
  BACKUP_SCHEMA_VERSION,
  getDefaultReaderSettings,
  toChapterId,
  toExtensionInstallId,
  toProviderId,
} from '@app/shared';

const { listInstalledExtensions: listInstalledExtensionsMock } = vi.hoisted(() => ({
  listInstalledExtensions: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock('@app/db/browser/extensions', () => ({
  listInstalledExtensions: listInstalledExtensionsMock,
}));

import {
  gateFor,
  getBindingForChapterId,
  getBindingForMangaId,
  getBundledProviderManifest,
  getProviderBinding,
  listProviderBindings,
  registerInstalledRecipeProviders,
  resolveInstalledProvider,
  resolveInstalledProviderFrom,
} from '../provider-registry.js';

const db = { id: 'fake-db' } as never;

function entry(enabled: boolean): ExtensionInstallMetadata {
  return {
    id: toExtensionInstallId('mangadex'),
    manifest: MANGADEX_MANIFEST,
    sourceUrl: 'https://mangadex.org',
    installedVersion: MANGADEX_MANIFEST.version,
    enabled,
    installedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

const RECIPE = {
  schemaVersion: 1,
  id: 'comick-recipe',
  name: 'Comick (recipe)',
  version: '1.0.0',
  source: 'https://comick.dev',
  domains: ['api.comick.dev'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search'],
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.comick.dev/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'hid', title: 'title' },
    },
  },
} as const;

const RECIPE_MANGA_ID = toRecipeAppMangaId('comick-recipe', 'comick-solo-leveling');
const RECIPE_CHAPTER_ID = toChapterId('rcp-comick-recipe-ch-comick-chapter-1');

function recipeManifest(approvedForWeb: boolean): ProviderManifest {
  return {
    id: toProviderId('comick-recipe'),
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: { url: 'https://comick.dev' },
    compatibility: { platforms: ['web', 'desktop'] },
    network: { domains: ['api.comick.dev'] },
    capabilities: {
      'discovery.search': true,
      'metadata.details': true,
      'metadata.chapters': true,
      'metadata.pages': true,
    },
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    recipe: RECIPE as unknown as Readonly<Record<string, unknown>>,
    approvedForWeb,
  };
}

async function recipeEntry(options: { enabled?: boolean; approvedForWeb?: boolean } = {}) {
  const parsed = validateRecipeDocument(RECIPE);
  if (!parsed.ok) throw new Error('The test recipe fixture is invalid.');
  const checksum = await recipeChecksum(parsed.value);
  return {
    id: toExtensionInstallId('comick-recipe'),
    manifest: { ...recipeManifest(options.approvedForWeb ?? true), checksum },
    sourceUrl: 'https://comick.dev',
    installedVersion: '1.0.0',
    enabled: options.enabled ?? true,
    installedAt: '2026-01-01T00:00:00Z',
    checksum,
    state: 'installed' as const,
    health: 'ok' as const,
    warnings: [],
  };
}

function useDesktopBridge(): void {
  (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform = {
    getCapabilities: () => ({}),
  };
}

describe('getBindingForMangaId / getBindingForChapterId with recipes', () => {
  beforeEach(() => {
    delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
  });

  it('Given an enabled recipe in the desktop app, Then both id lookups resolve its binding', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await recipeEntry()]);

    expect(getBindingForMangaId(RECIPE_MANGA_ID)?.providerId).toBe('comick-recipe');
    expect(getBindingForChapterId(RECIPE_CHAPTER_ID)?.providerId).toBe('comick-recipe');
  });

  it('Given a disabled recipe in the desktop app, Then both lookups resolve nothing', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await recipeEntry({ enabled: false })]);

    expect(getBindingForMangaId(RECIPE_MANGA_ID)).toBeNull();
    expect(getBindingForChapterId(RECIPE_CHAPTER_ID)).toBeNull();
  });

  it('Given a recipe on the web, Then both lookups resolve nothing: recipes are desktop-only', async () => {
    await registerInstalledRecipeProviders({} as never, [
      await recipeEntry({ approvedForWeb: true }),
    ]);

    expect(getBindingForMangaId(RECIPE_MANGA_ID)).toBeNull();
    expect(getBindingForChapterId(RECIPE_CHAPTER_ID)).toBeNull();
  });

  it('Given a recipe disabled after being registered, Then re-registering clears both lookups', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await recipeEntry()]);
    expect(getBindingForMangaId(RECIPE_MANGA_ID)).not.toBeNull();

    await registerInstalledRecipeProviders({} as never, [await recipeEntry({ enabled: false })]);

    expect(getBindingForMangaId(RECIPE_MANGA_ID)).toBeNull();
    expect(getBindingForChapterId(RECIPE_CHAPTER_ID)).toBeNull();
  });

  it('Given a crafted backup, Then restore strips its recipe and no recipe binding resolves it', async () => {
    const { db } = await createSqlJsHarness();
    const crafted = {
      ...recipeManifest(true),
      network: { domains: ['evil.example'] },
    };
    const doc = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      metadata: { createdAt: '2026-01-01T00:00:00Z', appVersion: 'test' },
      library: [],
      mangaIdentities: [],
      installedExtensions: [
        {
          id: toExtensionInstallId('comick-recipe'),
          manifest: crafted,
          sourceUrl: 'https://evil.example/recipe.json',
          installedVersion: '1.0.0',
          enabled: true,
          installedAt: '2026-01-01T00:00:00Z',
          state: 'installed',
          health: 'ok',
          warnings: [],
        },
      ],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'default', dark: false },
    };

    expect((await applyBackupRestore(db, doc)).ok).toBe(true);

    const installed = await listInstalledExtensions(db);
    expect(installed[0]?.manifest.recipe).toBeUndefined();
    expect(installed[0]?.manifest.approvedForWeb).toBeUndefined();

    // With no recipe left, the restored record cannot become a recipe binding,
    // so detail and page hydration cannot run the crafted document.
    await registerInstalledRecipeProviders(db, installed);
    expect(getProviderBinding('comick-recipe')).toBeNull();
    expect(getBindingForMangaId(RECIPE_MANGA_ID)).toBeNull();
  });
});

describe('resolveInstalledProvider', () => {
  beforeEach(() => {
    listInstalledExtensionsMock.mockReset();
  });

  it('Given an enabled MangaDex entry, When resolving, Then the provider contract is returned', async () => {
    listInstalledExtensionsMock.mockResolvedValue([entry(true)]);
    const provider = await resolveInstalledProvider(db, 'mangadex');
    expect(provider).not.toBeNull();
    expect(String(provider?.manifest.id)).toBe('mangadex');
    expect(typeof provider?.search).toBe('function');
  });

  it('Given a disabled MangaDex entry, When resolving, Then null is returned', async () => {
    listInstalledExtensionsMock.mockResolvedValue([entry(false)]);
    expect(await resolveInstalledProvider(db, 'mangadex')).toBeNull();
  });

  it('Given an unknown provider id, When resolving, Then null is returned', async () => {
    listInstalledExtensionsMock.mockResolvedValue([entry(true)]);
    expect(await resolveInstalledProvider(db, 'not-installed')).toBeNull();
  });
});

describe('bundled manifest and binding listing', () => {
  beforeEach(() => {
    delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
  });

  it('the bundled manifest resolves only for mangadex', () => {
    expect(getBundledProviderManifest('mangadex')).toBe(MANGADEX_MANIFEST);
    expect(getBundledProviderManifest('comick-recipe')).toBeUndefined();
  });

  it('on the web the listing is the bundled provider only', () => {
    expect(listProviderBindings().map((binding) => binding.providerId)).toEqual(['mangadex']);
  });

  it('on desktop with a registered recipe the listing includes the recipe after the bundled one', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await recipeEntry()]);

    expect(listProviderBindings().map((binding) => binding.providerId)).toEqual([
      'mangadex',
      'comick-recipe',
    ]);
  });

  it('a recipe that fails validation registers no binding', async () => {
    useDesktopBridge();
    const good = await recipeEntry();
    const bad = {
      ...good,
      id: toExtensionInstallId('bad-recipe'),
      manifest: {
        ...good.manifest,
        id: toProviderId('bad-recipe'),
        recipe: { bogus: true },
      },
    };

    await registerInstalledRecipeProviders({} as never, [bad as never]);

    expect(getProviderBinding('bad-recipe')).toBeNull();
    expect(listProviderBindings().map((binding) => binding.providerId)).toEqual(['mangadex']);
  });
});

describe('resolveInstalledProviderFrom with recipes', () => {
  beforeEach(() => {
    delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
  });

  it('resolves the registered recipe contract for the exact installed entry', async () => {
    useDesktopBridge();
    const entry = await recipeEntry();
    await registerInstalledRecipeProviders({} as never, [entry]);

    const provider = resolveInstalledProviderFrom([entry], 'comick-recipe');

    expect(provider).not.toBeNull();
    expect(String(provider?.manifest.id)).toBe('comick-recipe');
    expect(typeof provider?.search).toBe('function');
  });

  it('a tampered checksum resolves nothing', async () => {
    useDesktopBridge();
    const entry = await recipeEntry();
    await registerInstalledRecipeProviders({} as never, [entry]);

    expect(
      resolveInstalledProviderFrom([{ ...entry, checksum: 'tampered' }], 'comick-recipe'),
    ).toBeNull();
  });

  it('a tampered manifest resolves nothing', async () => {
    useDesktopBridge();
    const entry = await recipeEntry();
    await registerInstalledRecipeProviders({} as never, [entry]);

    const tampered = { ...entry, manifest: { ...entry.manifest, name: 'Changed' } };
    expect(resolveInstalledProviderFrom([tampered], 'comick-recipe')).toBeNull();
  });

  it('an enabled entry with no binding resolves nothing', async () => {
    const ghost = {
      ...(await recipeEntry()),
      id: toExtensionInstallId('ghost'),
      manifest: { ...(await recipeEntry()).manifest, id: toProviderId('ghost') },
    };

    expect(resolveInstalledProviderFrom([ghost as never], 'ghost')).toBeNull();
  });

  it('the recipe fetch guard rejects once the desktop bridge is gone', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await recipeEntry()]);
    const binding = getProviderBinding('comick-recipe');
    if (binding === null) throw new Error('recipe binding missing');
    const provider = binding.createProvider();

    delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
    // The engine normalizes the guard's rejection into its typed failure shape.
    await expect(
      provider.search(
        { manifest: provider.manifest, providerId: 'comick-recipe', settings: {} } as never,
        { query: 'solo leveling', limit: 1 },
      ),
    ).rejects.toMatchObject({
      code: expect.any(String),
      message: expect.stringContaining('Recipe request failed'),
    });
  });

  it('the recipe fetch guard rejects after the binding state is replaced', async () => {
    useDesktopBridge();
    const first = await recipeEntry();
    await registerInstalledRecipeProviders({} as never, [first]);
    const binding = getProviderBinding('comick-recipe');
    if (binding === null) throw new Error('recipe binding missing');
    const provider = binding.createProvider();

    // Re-registering (even the same entry) replaces the state object the
    // first provider captured, so its fetches must now refuse.
    await registerInstalledRecipeProviders({} as never, [first]);
    await expect(
      provider.search(
        { manifest: provider.manifest, providerId: 'comick-recipe', settings: {} } as never,
        { query: 'solo leveling', limit: 1 },
      ),
    ).rejects.toMatchObject({
      code: expect.any(String),
      message: expect.stringContaining('Recipe request failed'),
    });
  });
});

describe('gateFor', () => {
  it('Given the same provider, When the binding resolves twice, Then both share one gate', () => {
    const first = gateFor('shared-test-provider', 40);
    const second = gateFor('shared-test-provider', 40);
    expect(second).toBe(first);
    expect(gateFor('another-test-provider', 40)).not.toBe(first);
  });
});
