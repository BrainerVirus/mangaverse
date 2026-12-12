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
  getProviderBinding,
  registerInstalledRecipeProviders,
  resolveInstalledProvider,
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

describe('gateFor', () => {
  it('Given the same provider, When the binding resolves twice, Then both share one gate', () => {
    const first = gateFor('shared-test-provider', 40);
    const second = gateFor('shared-test-provider', 40);
    expect(second).toBe(first);
    expect(gateFor('another-test-provider', 40)).not.toBe(first);
  });
});
