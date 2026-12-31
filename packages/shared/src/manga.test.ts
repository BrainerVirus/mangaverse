import { describe, expect, it } from 'vitest';
import {
  getAllTitles,
  getAlternativeTitles,
  getCanonicalTitle,
  getDefaultProviderMapping,
  getMangaCoverUrl,
  getPrimaryProviderMapping,
  humanizeProviderId,
  mangaStatusLabel,
  parseMangaDemographic,
  parseMangaStatus,
  parseReleaseYear,
  providerDisplayName,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  toProviderMangaId,
  type MangaIdentity,
  type MangaStatus,
} from './manga';

describe('manga identity', () => {
  it('supports multiple provider mappings and a default', () => {
    const identity: MangaIdentity = {
      id: toMangaId('m1'),
      canonicalTitle: 'Test Manga',
      alternativeTitles: [{ value: 'Alternate Title' }],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      language: 'en',
      merged: false,
      defaultProviderMappingId: toProviderMappingId('map-b'),
      providerMappings: [
        {
          id: toProviderMappingId('map-a'),
          providerId: toProviderId('p1'),
          providerMangaId: toProviderMangaId('pm1'),
        },
        {
          id: toProviderMappingId('map-b'),
          providerId: toProviderId('p2'),
          providerMangaId: toProviderMangaId('pm2'),
        },
      ],
    };

    expect(identity.providerMappings).toHaveLength(2);
    const def = getDefaultProviderMapping(identity);
    expect(def?.providerId).toEqual(toProviderId('p2'));
  });

  it('getDefaultProviderMapping returns undefined when default id missing', () => {
    const identity: MangaIdentity = {
      id: toMangaId('m1'),
      canonicalTitle: 'Missing Default',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'unknown',
      contentRating: 'unknown',
      merged: false,
      defaultProviderMappingId: toProviderMappingId('missing'),
      providerMappings: [
        {
          id: toProviderMappingId('map-a'),
          providerId: toProviderId('p1'),
          providerMangaId: toProviderMangaId('pm1'),
        },
      ],
    };
    expect(getDefaultProviderMapping(identity)).toBeUndefined();
  });

  it('getCanonicalTitle and getAllTitles work', () => {
    const identity: MangaIdentity = {
      id: toMangaId('m1'),
      canonicalTitle: 'Canon',
      alternativeTitles: [{ value: 'Alt1' }, { value: 'Alt2' }],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      merged: false,
      defaultProviderMappingId: toProviderMappingId('map-a'),
      providerMappings: [
        {
          id: toProviderMappingId('map-a'),
          providerId: toProviderId('p1'),
          providerMangaId: toProviderMangaId('pm1'),
        },
      ],
    };
    expect(getCanonicalTitle(identity)).toBe('Canon');
    const all = getAllTitles(identity);
    expect(all).toHaveLength(3);
    expect(all).toContain('Canon');
    expect(all).toContain('Alt1');
    expect(all).toContain('Alt2');
  });

  it('prefers the custom cover override and falls back to provider art', () => {
    const identity: MangaIdentity = {
      id: toMangaId('m1'),
      canonicalTitle: 'Cover',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      merged: false,
      coverImageUrl: 'https://example.com/provider.jpg',
      defaultProviderMappingId: toProviderMappingId('map-a'),
      providerMappings: [],
    };

    expect(getMangaCoverUrl(identity)).toBe('https://example.com/provider.jpg');
    expect(
      getMangaCoverUrl({
        ...identity,
        userOverrides: { coverImageUrl: 'https://example.com/custom.jpg' },
      }),
    ).toBe('https://example.com/custom.jpg');
    // An override object without a cover still falls back to provider art.
    expect(getMangaCoverUrl({ ...identity, userOverrides: { title: 'Renamed' } })).toBe(
      'https://example.com/provider.jpg',
    );
    const { coverImageUrl: _omitted, ...withoutCover } = identity;
    expect(getMangaCoverUrl(withoutCover)).toBeUndefined();
  });

  it('getAlternativeTitles maps values only', () => {
    const identity: MangaIdentity = {
      id: toMangaId('m1'),
      canonicalTitle: 'Canon',
      alternativeTitles: [{ value: 'Alt1' }, { value: 'Alt2', locale: 'ja' }],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      merged: false,
      defaultProviderMappingId: toProviderMappingId('map-a'),
      providerMappings: [],
    };
    expect(getAlternativeTitles(identity)).toEqual(['Alt1', 'Alt2']);
    expect(getAlternativeTitles({ ...identity, alternativeTitles: [] })).toEqual([]);
  });
});

describe('primary provider mapping', () => {
  const mapping = (id: string, providerId: string) => ({
    id: toProviderMappingId(id),
    providerId: toProviderId(providerId),
    providerMangaId: toProviderMangaId(`pm-${id}`),
  });

  const identityWith = (defaultId: string, mappings: MangaIdentity['providerMappings']) =>
    ({
      id: toMangaId('m1'),
      canonicalTitle: 'Canon',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      merged: false,
      defaultProviderMappingId: toProviderMappingId(defaultId),
      providerMappings: mappings,
    }) satisfies MangaIdentity;

  it('prefers the default mapping even when it is not first', () => {
    const identity = identityWith('map-b', [mapping('map-a', 'p1'), mapping('map-b', 'p2')]);
    expect(getPrimaryProviderMapping(identity)?.id).toBe(toProviderMappingId('map-b'));
  });

  it('falls back to the first attached mapping when the default is missing', () => {
    const identity = identityWith('missing', [mapping('map-a', 'p1'), mapping('map-b', 'p2')]);
    expect(getPrimaryProviderMapping(identity)?.id).toBe(toProviderMappingId('map-a'));
  });

  it('is undefined when no mapping is attached', () => {
    expect(getPrimaryProviderMapping(identityWith('map-a', []))).toBeUndefined();
  });
});

describe('providerDisplayName', () => {
  it.each([
    ['mangadex', { mangadex: 'MangaDex' }, 'MangaDex'],
    ['mangadex', { mangadex: '  MangaDex  ' }, 'MangaDex'],
    ['mangadex', undefined, undefined],
    ['mangadex', {}, undefined],
    ['mangadex', { other: 'Other' }, undefined],
    ['mangadex', { mangadex: '   ' }, undefined],
    ['mangadex', { mangadex: '' }, undefined],
  ] as const)('providerDisplayName(%j, %j) -> %j', (providerId, labels, expected) => {
    expect(providerDisplayName(providerId, labels)).toBe(expected);
  });
});

describe('humanizeProviderId', () => {
  it.each([
    ['mangadex', 'Mangadex'],
    ['my-provider', 'My Provider'],
    ['my_provider-thing here', 'My Provider Thing Here'],
    ['--lead--trail--', 'Lead Trail'],
    ['provider2', 'Provider2'],
    ['myPROVIDER', 'MyPROVIDER'],
    ['', ''],
    ['---', '---'],
    ['___', '___'],
  ] as const)('humanizeProviderId(%j) -> %j', (providerId, expected) => {
    expect(humanizeProviderId(providerId)).toBe(expected);
  });
});

describe('mangaStatusLabel', () => {
  it.each(['ongoing', 'completed', 'hiatus', 'cancelled'] as const)(
    'labels the supplied status %s verbatim',
    (status: MangaStatus) => {
      expect(mangaStatusLabel(status)).toBe(status);
    },
  );

  it('gives unknown no badge', () => {
    expect(mangaStatusLabel('unknown')).toBeUndefined();
  });
});

describe('what a source says about a series', () => {
  it.each([
    ['Ongoing', 'ongoing'],
    [' PUBLISHING ', 'ongoing'],
    ['En curso', 'ongoing'],
    ['Finalizado', 'completed'],
    ['On Hold', 'hiatus'],
    ['Season End', 'hiatus'],
    ['Discontinued', 'cancelled'],
    ['Coming soon', undefined],
    ['', undefined],
  ])('reads the status %j as %s', (word, status) => {
    expect(parseMangaStatus(word)).toBe(status);
  });

  it.each([
    [2018, 2018],
    ['2018', 2018],
    ['2018-04-02', 2018],
    ['20184', undefined],
    ['in 2018', undefined],
    [0, undefined],
    [null, undefined],
  ])('reads the year %j as %s', (value, year) => {
    expect(parseReleaseYear(value)).toBe(year);
  });

  it.each([
    ['Shonen', 'shounen'],
    ['shoujo', 'shoujo'],
    ['Kids', undefined],
    [null, undefined],
  ])('reads the audience %j as %s', (value, demographic) => {
    expect(parseMangaDemographic(value)).toBe(demographic);
  });
});
