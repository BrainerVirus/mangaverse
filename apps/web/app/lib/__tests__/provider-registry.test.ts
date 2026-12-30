/**
 * @vitest-environment node
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import { recipeChecksum, toRecipeAppMangaId } from '@app/extensions';
import { recipeDiscoverGenres, recipeDiscoverSections } from '@app/extensions/recipe-host';
import { validateRecipeDocument } from '@app/extensions-sdk';
import { applyBackupRestore, listInstalledExtensions } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import type { ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import {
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

// The fake db has no settings table; lifecycle refusals have their own suite
// (provider-refusals.test.ts) on a real sql.js database.
vi.mock('@app/extensions/core/install-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    loadInstallLifecycles: async () => ({ ok: true, value: new Map() }),
  };
});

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

const BROWSE_RECIPE = {
  schemaVersion: 2,
  id: 'browse-recipe',
  name: 'Browse recipe',
  version: '2.0.0',
  source: 'https://example.com',
  domains: ['api.example.com'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['browseLatest', 'browsePopular'],
  sections: {
    latest: { operation: 'browseLatest' },
    popular: { operation: 'browsePopular' },
  },
  operations: {
    browseLatest: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/titles?page={page}&sort=latest',
        params: { page: { type: 'integer', min: 1, default: 1 } },
      },
      pagination: { mode: 'page', pageParam: 'page' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
    browsePopular: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/titles?page={page}&sort=popular',
        params: { page: { type: 'integer', min: 1, default: 1 } },
      },
      pagination: { mode: 'page', pageParam: 'page' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function browseRecipeEntry(sections?: Record<string, unknown>) {
  const document = sections === undefined ? BROWSE_RECIPE : { ...BROWSE_RECIPE, sections };
  const parsed = validateRecipeDocument(document);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const checksum = await recipeChecksum(parsed.value);
  return {
    id: toExtensionInstallId('browse-recipe'),
    manifest: {
      id: toProviderId('browse-recipe'),
      name: 'Browse recipe',
      version: '2.0.0',
      source: { url: 'https://example.com' },
      compatibility: { platforms: ['desktop'] },
      network: { domains: ['api.example.com'] },
      capabilities: { 'discovery.latest': true, 'discovery.popular': true },
      permissions: ['network.http', 'storage.local'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksum,
      recipe: parsed.value as unknown as Readonly<Record<string, unknown>>,
    },
    sourceUrl: 'https://example.com',
    installedVersion: '2.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    checksum,
    state: 'installed' as const,
    health: 'ok' as const,
    warnings: [],
  };
}

describe('recipeDiscoverSections', () => {
  it('derives Discover sections from explicit recipe section declarations', async () => {
    const entry = await browseRecipeEntry();
    const parsed = validateRecipeDocument(entry.manifest.recipe);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(recipeDiscoverSections(parsed.value)).toMatchObject([
      {
        id: 'latest',
        title: 'Latest updates',
        capability: 'discovery.latest',
        browse: 'browseLatest',
      },
      { id: 'popular', title: 'Popular', capability: 'discovery.popular', browse: 'browsePopular' },
    ]);
  });

  it('omits an undeclared section instead of guessing one', async () => {
    const entry = await browseRecipeEntry({ latest: { operation: 'browseLatest' } });
    const parsed = validateRecipeDocument(entry.manifest.recipe);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(recipeDiscoverSections(parsed.value).map((section) => section.id)).toEqual(['latest']);
    expect(recipeDiscoverSections(recipeEntryRecipe())).toEqual([]);
  });

  it('registers recipe bindings with only the declared browse sections', async () => {
    useDesktopBridge();
    await registerInstalledRecipeProviders({} as never, [await browseRecipeEntry()]);
    const binding = getProviderBinding('browse-recipe');
    expect(binding?.sections.map((section) => section.id)).toEqual(['latest', 'popular']);
    // The app must know the shop sets the page length, or it cuts every page at its own.
    expect(binding?.sections.map((section) => section.ownPageSize)).toEqual([true, true]);
    expect(binding?.genres).toBeUndefined();
    const provider = binding?.createProvider();
    expect(typeof provider?.browseLatest).toBe('function');
    expect(typeof provider?.browsePopular).toBe('function');
  });

  it('derives extended Discover sections and genre tiles and registers them on the recipe binding', async () => {
    const listOp = (sort: string) => ({
      response: 'json',
      request: {
        method: 'GET',
        url: `https://api.example.com/titles?page={page}&sort=${sort}`,
        params: { page: { type: 'integer', min: 1, default: 1 } },
      },
      pagination: { mode: 'page', pageParam: 'page' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    });
    const fullDoc = {
      ...BROWSE_RECIPE,
      id: 'full-discover-recipe',
      capabilities: [
        'browseLatest',
        'browsePopular',
        'browseTrending',
        'browseRecent',
        'browseTopRated',
        'browseFinished',
        'browseGenre',
      ],
      sections: {
        latest: { operation: 'browseLatest' },
        popular: { operation: 'browsePopular' },
        trending: { operation: 'browseTrending' },
        recent: { operation: 'browseRecent' },
        topRated: { operation: 'browseTopRated' },
        finished: { operation: 'browseFinished' },
        genres: {
          operation: 'browseGenre',
          items: [
            { id: 'genre-action', title: 'Action', genre: 'accion' },
            { id: 'genre-romance', title: 'Romance', genre: 'romance' },
          ],
        },
      },
      operations: {
        browseLatest: listOp('latest'),
        browsePopular: listOp('popular'),
        browseTrending: listOp('trending'),
        browseRecent: listOp('recent'),
        browseTopRated: listOp('top-rated'),
        browseFinished: listOp('finished'),
        browseGenre: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/genre/{genre}?page={page}',
            params: {
              genre: { type: 'string', required: true },
              page: { type: 'integer', min: 1, default: 1 },
            },
          },
          pagination: { mode: 'page', pageParam: 'page' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    };
    const parsed = validateRecipeDocument(fullDoc);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(recipeDiscoverSections(parsed.value).map((section) => section.id)).toEqual([
      'latest',
      'trending',
      'popular',
      'recent',
      'top-rated',
      'finished',
    ]);
    expect(recipeDiscoverGenres(parsed.value)).toMatchObject([
      {
        id: 'genre-action',
        title: 'Action',
        capability: 'discovery.browse',
        browse: 'browseGenre',
        tagId: 'accion',
      },
      {
        id: 'genre-romance',
        title: 'Romance',
        capability: 'discovery.browse',
        browse: 'browseGenre',
        tagId: 'romance',
      },
    ]);

    useDesktopBridge();
    const checksum = await recipeChecksum(parsed.value);
    const fullEntry: ExtensionInstallMetadata = {
      id: toExtensionInstallId('full-discover-recipe'),
      manifest: {
        id: toProviderId('full-discover-recipe'),
        name: 'Full Discover',
        version: '2.0.0',
        source: { url: 'https://example.com' },
        compatibility: { platforms: ['desktop'] },
        network: { domains: ['api.example.com'] },
        capabilities: {
          'discovery.latest': true,
          'discovery.popular': true,
          'discovery.browse': true,
        },
        permissions: ['network.http', 'storage.local'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
        checksum,
        recipe: parsed.value as unknown as Readonly<Record<string, unknown>>,
      },
      sourceUrl: 'https://example.com',
      installedVersion: '2.0.0',
      enabled: true,
      installedAt: '2026-01-01T00:00:00Z',
      checksum,
      state: 'installed',
      health: 'ok',
      warnings: [],
    };
    await registerInstalledRecipeProviders({} as never, [fullEntry]);
    const binding = getProviderBinding('full-discover-recipe');
    expect(binding?.sections.map((section) => section.id)).toEqual([
      'latest',
      'trending',
      'popular',
      'recent',
      'top-rated',
      'finished',
    ]);
    expect(binding?.genres?.map((genre) => [genre.id, genre.tagId])).toEqual([
      ['genre-action', 'accion'],
      ['genre-romance', 'romance'],
    ]);
    const provider = binding?.createProvider();
    expect(typeof provider?.browseTrending).toBe('function');
    expect(typeof provider?.browseRecent).toBe('function');
    expect(typeof provider?.browseTopRated).toBe('function');
    expect(typeof provider?.browseFinished).toBe('function');
    expect(typeof provider?.browseGenre).toBe('function');
  });
});

function recipeEntryRecipe() {
  const parsed = validateRecipeDocument(RECIPE);
  if (!parsed.ok) throw new Error('The test recipe fixture is invalid.');
  return parsed.value;
}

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

  it('omits web bindings when a recipe lacks verified gateway provenance', async () => {
    await registerInstalledRecipeProviders({} as never, [
      await recipeEntry({ approvedForWeb: false }),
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
      schemaVersion: 4,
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

    // A legacy backup never promotes its recipe-backed install row; the safe
    // source reference cannot become a recipe binding, so detail and page
    // hydration cannot run the crafted document.
    const installed = await listInstalledExtensions(db);
    expect(installed).toEqual([]);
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
    // The desktop host checks its surface before I/O; the
    // typed stale failure replaces the old fetch-guard rejection.
    await expect(
      provider.search(
        { manifest: provider.manifest, providerId: 'comick-recipe', settings: {} } as never,
        { query: 'solo leveling', limit: 1 },
      ),
    ).rejects.toMatchObject({
      code: 'extensions.recipe.rpc.stale',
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
      code: 'extensions.recipe.rpc.stale',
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
