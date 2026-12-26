import { describe, expect, it } from 'vitest';

import { mangadexLargeCoverUrl, toChapters, toDetails, toPages, toSearchItem } from './mapping.js';
import type { MdChapterEntity, MdMangaEntity } from './schemas.js';

function manga(
  overrides: Partial<MdMangaEntity['attributes']> = {},
  relationships: MdMangaEntity['relationships'] = [],
): MdMangaEntity {
  return {
    id: 'manga-1',
    attributes: {
      title: {},
      ...overrides,
    },
    relationships,
  };
}

describe('MangaDex mapping branch behavior', () => {
  it('Given Spanish preferences, When mapping, Then localized alternate titles and descriptions win without changing identity', () => {
    const entity = manga({
      title: { en: 'English' },
      altTitles: [{ 'es-la': 'Latino' }, { es: 'Español' }],
      description: { en: 'Story', 'es-la': 'Historia' },
    });
    expect(toSearchItem(entity, ['es', 'es-la'])).toEqual({
      providerMangaId: 'manga-1',
      title: 'Español',
      description: 'Historia',
    });
    expect(toDetails(entity, ['es-la'])).toMatchObject({
      providerMangaId: 'manga-1',
      titles: [{ value: 'Latino' }, { value: 'English' }, { value: 'Español' }],
      description: 'Historia',
    });
    expect(toSearchItem(entity, ['es-419'])).toEqual({
      providerMangaId: 'manga-1',
      title: 'Latino',
      description: 'Historia',
    });
    expect(toDetails(entity, ['es-419']).description).toBe('Historia');
    expect(toSearchItem(entity, ['fr']).title).toBe('English');
  });

  it('lists the languages the title has chapters in, in canonical form, only when the source says', () => {
    expect(
      toDetails(manga({ availableTranslatedLanguages: ['en', 'es-la', 'en'] })).availableLanguages,
    ).toEqual(['en', 'es-419']);
    expect(toDetails(manga({}))).not.toHaveProperty('availableLanguages');
  });

  it('picks localized titles and descriptions with deterministic fallbacks', () => {
    const jaRo = toSearchItem(manga({ title: { 'ja-ro': 'Romaji' } }));
    expect(jaRo.title).toBe('Romaji');
    expect(jaRo).not.toHaveProperty('coverUrl');

    const ja = toSearchItem(manga({ title: { ja: 'Japanese' } }));
    expect(ja.title).toBe('Japanese');

    const firstLocale = toSearchItem(manga({ title: { fr: 'French' } }));
    expect(firstLocale.title).toBe('French');

    const untitled = toSearchItem(manga({ title: {} }));
    expect(untitled.title).toBe('Untitled');

    const details = toDetails(
      manga(
        {
          title: { en: 'Canonical', fr: 'Canonique' },
          altTitles: [{ en: 'Canonical' }, { ja: '  ' }, { es: 'Alterno' }],
          description: {
            en: 'English desc',
            fr: 'Description',
          },
          contentRating: 'erotica',
          tags: [
            { attributes: {} },
            { attributes: { name: { en: '' } } },
            { attributes: { name: { en: 'Action' } } },
            { attributes: { name: { fr: 'Romance' } } },
          ],
        },
        [{ id: 'rel-1', type: 'cover_art', attributes: { fileName: 'cover.jpg' } }],
      ),
    );
    expect(details).toMatchObject({
      titles: [
        { value: 'Canonical', locale: 'en' },
        { value: 'Canonique', locale: 'fr' },
        { value: 'Alterno', locale: 'es' },
      ],
      description: 'English desc',
      coverUrl: 'https://uploads.mangadex.org/covers/manga-1/cover.jpg.256.jpg',
      contentRating: 'explicit',
      tags: [
        { id: 'action', label: 'Action' },
        { id: 'romance', label: 'Romance' },
      ],
    });

    const stringDescription = toDetails(
      manga({ title: { en: 'T' }, description: 'Plain desc' as never }),
    );
    expect(stringDescription.description).toBe('Plain desc');
    const emptyDescription = toDetails(manga({ title: { en: 'T' }, description: '' as never }));
    expect(emptyDescription).not.toHaveProperty('description');
    const emptyObjectDescription = toDetails(manga({ title: { en: 'T' }, description: {} }));
    expect(emptyObjectDescription).not.toHaveProperty('description');

    expect(
      toDetails(manga({ title: { en: 'T' }, contentRating: 'pornographic' })).contentRating,
    ).toBe('explicit');
    expect(toDetails(manga({ title: { en: 'T' }, contentRating: 'safe' })).contentRating).toBe(
      'safe',
    );
    expect(toDetails(manga({ title: { en: 'T' }, contentRating: 'weird' })).contentRating).toBe(
      'unknown',
    );
  });

  it('formats chapter titles for every combination and drops unreadable/duplicate entries', () => {
    const entities: MdChapterEntity[] = [
      {
        id: 'c-both',
        attributes: {
          chapter: ' 2 ',
          title: ' Both ',
          pages: 5,
          translatedLanguage: 'en',
          publishAt: '2026-01-01T00:00:00Z',
        },
      },
      {
        id: 'c-title',
        attributes: { title: 'Title only', pages: 2 },
      },
      {
        id: 'c-number',
        attributes: { chapter: '3', pages: 2 },
      },
      {
        id: 'c-none',
        attributes: { pages: 2 },
      },
      {
        id: 'c-drop',
        attributes: { chapter: '4', title: 'Dropped', pages: 0 },
      },
      {
        id: 'c-both',
        attributes: { chapter: '9', title: 'Duplicate', pages: 2 },
      },
      {
        id: 'a-tie',
        attributes: { chapter: '2', title: 'Same index tie', pages: 2 },
      },
    ];
    const chapters = toChapters(entities, 10);
    expect(chapters.map((chapter) => ({ id: chapter.id, title: chapter.title }))).toEqual([
      { id: 'a-tie', title: 'Ch. 2 - Same index tie' },
      { id: 'c-both', title: 'Ch. 2 - Both' },
      { id: 'c-number', title: 'Chapter 3' },
      { id: 'c-title', title: 'Title only' },
      { id: 'c-none', title: 'Chapter' },
    ]);
    expect(chapters[0]?.index).toBe(2);
    expect(chapters[3]?.index).toBe(11);
    expect(chapters[4]?.index).toBe(13);
    expect(chapters[0]?.language).toBeUndefined();
    expect(chapters[1]?.language).toBe('en');
    expect(chapters[1]?.publishedAt).toBe('2026-01-01T00:00:00Z');
  });

  it('keeps the data-saver folder with data files only when saver files exist', () => {
    expect(
      toPages(
        { baseUrl: 'https://x.example', hash: 'h', data: ['1.png'], dataSaver: ['s1.png'] },
        'data-saver',
      ),
    ).toEqual([
      {
        index: 0,
        imageUrl: 'https://x.example/data-saver/h/s1.png',
        locatorExpiresAt: expect.any(String) as unknown as string,
      },
    ]);
    expect(
      toPages({ baseUrl: 'https://x.example', hash: 'h', data: ['1.png'], dataSaver: [] }, 'data'),
    ).toEqual([
      {
        index: 0,
        imageUrl: 'https://x.example/data/h/1.png',
        locatorExpiresAt: expect.any(String) as unknown as string,
      },
    ]);
  });
});

describe('mangadexLargeCoverUrl', () => {
  it('Given a card cover, Then it names the 512px rendition of the same file', () => {
    expect(
      mangadexLargeCoverUrl('https://uploads.mangadex.org/covers/manga-1/cover.png.256.jpg'),
    ).toBe('https://uploads.mangadex.org/covers/manga-1/cover.png.512.jpg');
  });

  it('Given any other URL, Then there is no larger one', () => {
    for (const url of [
      'https://uploads.mangadex.org/covers/manga-1/cover.png',
      'https://example.test/covers/manga-1/cover.png.256.jpg',
    ]) {
      expect(mangadexLargeCoverUrl(url)).toBeUndefined();
    }
  });
});
