import { describe, expect, it } from 'vitest';
import { normalizeChapterLanguage, toMangaId, toProviderMangaId } from '@app/shared';

import {
  createRecipeIdentityMapping,
  parseRecipeAppMangaId,
  toRecipeAppMangaId,
} from './recipe-identity.js';

describe('recipe identity mapping flows', () => {
  it('mints and parses provider-scoped app manga ids without cross-provider collisions', () => {
    const mapping = createRecipeIdentityMapping('alpha', 'https://example.com');
    const mangaId = toRecipeAppMangaId('alpha', 'm-1');
    expect(String(mangaId)).toBe('rcp-alpha-m-1');
    expect(mapping.isAppMangaId(mangaId)).toBe(true);
    expect(mapping.isAppMangaId(toMangaId('rcp-beta-m-1'))).toBe(false);
    expect(mapping.parseAppMangaId(mangaId)).toBe('m-1');
    expect(mapping.parseAppMangaId(toMangaId('other'))).toBeNull();
    expect(parseRecipeAppMangaId('alpha', toMangaId('rcp-alpha-x'))).toBe('x');
  });

  it('maps search results and only attaches a cover when one is present', () => {
    const mapping = createRecipeIdentityMapping('alpha', 'https://example.com');
    const results = mapping.toSearchIdentities([
      {
        providerMangaId: toProviderMangaId('m-1'),
        title: 'First',
        coverUrl: 'https://cdn.example.com/1.png',
      },
      { providerMangaId: toProviderMangaId('m-2'), title: 'Second' },
    ]);
    expect(results[0]).toMatchObject({
      id: 'rcp-alpha-m-1',
      canonicalTitle: 'First',
      coverImageUrl: 'https://cdn.example.com/1.png',
      providerMappings: [
        {
          id: 'rcp-alpha-map-m-1',
          providerId: 'alpha',
          providerMangaId: 'm-1',
          providerTitle: 'First',
          providerUrl: 'https://example.com',
        },
      ],
      defaultProviderMappingId: 'rcp-alpha-map-m-1',
      merged: false,
      status: 'unknown',
      contentRating: 'unknown',
    });
    expect(results[1]).not.toHaveProperty('coverImageUrl');
  });

  it('maps detail data with localized alternative titles, tags, rating, chapters, and continuation', () => {
    const mapping = createRecipeIdentityMapping('alpha', 'https://example.com');
    const detail = mapping.toMangaDetailData(
      'm-1',
      {
        providerMangaId: toProviderMangaId('m-1'),
        titles: [
          { value: 'Primary', locale: 'en' },
          { value: 'Alt', locale: 'ja' },
          { value: 'Plain' },
        ],
        description: 'Desc',
        coverUrl: 'https://cdn.example.com/1.png',
        contentRating: 'mature',
        tags: [{ id: 'action', label: 'Action' }],
      },
      [
        {
          id: 'raw-1',
          releaseId: 'rel-1',
          language: 'pt-br',
          title: 'One',
          index: 1,
          publishedAt: '2026-01-01',
        },
      ],
    );
    expect(detail.libraryEntry).toBeUndefined();
    expect(detail.manga).toMatchObject({
      id: 'rcp-alpha-m-1',
      canonicalTitle: 'Primary',
      alternativeTitles: [{ value: 'Alt', locale: 'ja' }, { value: 'Plain' }],
      description: 'Desc',
      coverImageUrl: 'https://cdn.example.com/1.png',
      contentRating: 'mature',
      tags: [{ id: 'action', label: 'Action' }],
      providerMappings: [{ providerTitle: 'Primary', providerUrl: 'https://example.com' }],
    });
    expect(detail.chapters).toEqual([
      {
        id: 'rcp-alpha-ch-rel-1',
        mangaId: 'rcp-alpha-m-1',
        providerId: 'alpha',
        providerChapterId: 'raw-1',
        releaseId: 'rel-1',
        language: normalizeChapterLanguage('pt-br'),
        title: 'One',
        index: 1,
        publishedAt: '2026-01-01',
        pages: [],
      },
    ]);
    expect(detail.continueChapterId).toBe(detail.chapters[0]?.id);
  });

  it('falls back to Untitled and unknown rating for sparse details with no chapters', () => {
    const mapping = createRecipeIdentityMapping('alpha', 'https://example.com');
    const detail = mapping.toMangaDetailData(
      'm-2',
      { providerMangaId: toProviderMangaId('m-2'), titles: [] },
      [],
    );
    expect(detail.manga.canonicalTitle).toBe('Untitled');
    expect(detail.manga.tags).toEqual([]);
    expect(detail.manga.contentRating).toBe('unknown');
    expect(detail.manga).not.toHaveProperty('description');
    expect(detail.manga).not.toHaveProperty('coverImageUrl');
    expect(detail.continueChapterId).toBeUndefined();
  });

  it('maps page images with release-scoped ids', () => {
    const mapping = createRecipeIdentityMapping('alpha', 'https://example.com');
    expect(
      mapping.toChapterPages('rel-1', [
        { index: 0, imageUrl: 'https://cdn.example.com/1.png' },
        { index: 2, imageUrl: 'https://cdn.example.com/3.png' },
      ]),
    ).toEqual([
      { id: 'rcp-alpha-page-rel-1-0', index: 0, image: { url: 'https://cdn.example.com/1.png' } },
      { id: 'rcp-alpha-page-rel-1-2', index: 2, image: { url: 'https://cdn.example.com/3.png' } },
    ]);
  });
});
