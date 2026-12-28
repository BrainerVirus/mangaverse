// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderContract } from '@app/extensions-sdk';
import { createSqlJsHarness } from '@app/db/testing';
import { getChapter } from '@app/db';
import { toProviderId } from '@app/shared';

import { persistMangaDetailToDb } from '../../lib/manga-detail-persist.js';
import {
  loadRecipeRuntimeHostModule,
  type ProviderAppBinding,
} from '../../lib/provider-registry.js';
import type * as ProviderRegistryModule from '../../lib/provider-registry.js';
import type * as ExtensionsModule from '@app/extensions';

const controls = vi.hoisted(() => ({
  binding: null as unknown as ProviderAppBinding,
  provider: null as unknown as ProviderContract,
  getPages: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock('../../lib/provider-registry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderRegistryModule>();
  return {
    ...actual,
    getBindingForChapterId: () => controls.binding,
    getProviderBinding: () => controls.binding,
    resolveInstalledProvider: async () => controls.provider,
    listProviderBindings: () => [],
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    loadProviderSettings: async () => ({}),
    applyExplicitContentGate: <T>(value: T): T => value,
    recordProviderFailure: async () => {},
  };
});

vi.mock('../../lib/provider-reachability.js', () => ({
  markProviderReachable: () => {},
}));

import { ensureProviderChapterPages } from '../provider-query-options.js';

describe('recipe chapter page hydration when releaseId differs from chapterId (#942)', () => {
  beforeEach(() => {
    controls.getPages.mockReset();
  });

  it('hydrates an Asura-shaped chapter using chapter.providerChapterId instead of releaseId and persists release-keyed page ids', async () => {
    const { db } = await createSqlJsHarness();
    const { createRecipeIdentityMapping } = await loadRecipeRuntimeHostModule();
    const identity = createRecipeIdentityMapping('asurascans', 'https://asurascans.com', {
      languages: ['en'],
    });

    const detail = identity.toMangaDetailData(
      'the-academy-veteran-breaks-the-game',
      { titles: [{ value: 'The Academy Veteran Breaks the Game' }] },
      [
        {
          id: '1',
          releaseId: '272814',
          title: '1',
          index: 1,
          publishedAt: '2026-12-26T16:48:55.546Z',
        },
      ],
    );
    await persistMangaDetailToDb(db, detail);

    const chapterId = detail.chapters[0]!.id;
    expect(String(chapterId)).toBe('rcp-asurascans-ch-272814');

    controls.getPages.mockImplementation(async (_ctx, mangaId, requestedChapterId) => {
      // Mirrors api.asurascans.com/api/series/{slug}/chapters/{number}:
      // requesting by releaseId ("272814") returns HTTP 404, while chapter number ("1") succeeds.
      if (requestedChapterId !== '1') {
        throw {
          code: 'extensions.sdk.request.http_error',
          message: 'Recipe request failed: extensions.sdk.request.http_error (HTTP 404).',
          status: 404,
        };
      }
      expect(String(mangaId)).toBe('the-academy-veteran-breaks-the-game');
      return [
        {
          index: 0,
          imageUrl:
            'https://cdn.asurascans.com/asura-images/chapters/the-academy-veteran-breaks-the-game/1/01c070.webp',
        },
        {
          index: 1,
          imageUrl:
            'https://cdn.asurascans.com/asura-images/chapters/the-academy-veteran-breaks-the-game/1/b6d53f.webp',
        },
      ];
    });

    controls.provider = {
      manifest: {
        id: toProviderId('asurascans'),
        name: 'Asura Scans',
        version: '1.2.0',
        source: { url: 'https://asurascans.com' },
        compatibility: { platforms: ['web', 'desktop'] },
        capabilities: { 'metadata.pages': true },
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: true },
      },
      getPages: controls.getPages,
    } as unknown as ProviderContract;

    controls.binding = {
      providerId: 'asurascans',
      createProvider: () => controls.provider,
      sections: [],
      ...identity,
    };

    await ensureProviderChapterPages(db, chapterId);

    expect(controls.getPages).toHaveBeenCalledTimes(1);
    expect(controls.getPages).toHaveBeenCalledWith(
      expect.anything(),
      'the-academy-veteran-breaks-the-game',
      '1',
    );

    const hydrated = await getChapter(db, chapterId);
    expect(hydrated?.providerChapterId).toBe('1');
    expect(hydrated?.releaseId).toBe('272814');
    expect(hydrated?.pages.map((page) => [String(page.id), page.image.url])).toEqual([
      [
        'rcp-asurascans-page-272814-0',
        'https://cdn.asurascans.com/asura-images/chapters/the-academy-veteran-breaks-the-game/1/01c070.webp',
      ],
      [
        'rcp-asurascans-page-272814-1',
        'https://cdn.asurascans.com/asura-images/chapters/the-academy-veteran-breaks-the-game/1/b6d53f.webp',
      ],
    ]);
  });
});
