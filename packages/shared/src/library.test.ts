import { describe, expect, it } from 'vitest';
import {
  compareLibraryCategories,
  librarySourceLabel,
  libraryStatusLabel,
  type LibraryCategory,
  type LibraryStatus,
} from './library.js';
import {
  toMangaId,
  toProviderId,
  toProviderMappingId,
  toProviderMangaId,
  type MangaIdentity,
} from './manga.js';
import { toCategoryId } from './library.js';

const category = (overrides: Partial<LibraryCategory> = {}): LibraryCategory => ({
  id: toCategoryId('c1'),
  name: 'Fantasy',
  ...overrides,
});

const identityWith = (
  mappings: MangaIdentity['providerMappings'],
  defaultId = 'map-a',
): MangaIdentity => ({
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
});

const mapping = (id: string, providerId: string) => ({
  id: toProviderMappingId(id),
  providerId: toProviderId(providerId),
  providerMangaId: toProviderMangaId(`pm-${id}`),
});

describe('libraryStatusLabel', () => {
  it.each([
    ['reading', 'Reading'],
    ['completed', 'Completed'],
    ['on_hold', 'On hold'],
    ['dropped', 'Dropped'],
    ['planned', 'Planned'],
  ] as const)('labels %s as %j', (status: LibraryStatus, label) => {
    expect(libraryStatusLabel(status)).toBe(label);
  });

  it('falls back to the raw value for a status the options do not list', () => {
    expect(libraryStatusLabel('archived' as LibraryStatus)).toBe('archived');
  });
});

describe('librarySourceLabel', () => {
  it('is undefined when no provider mapping is attached', () => {
    expect(librarySourceLabel(identityWith([]), { mangadex: 'MangaDex' })).toBeUndefined();
  });

  it('uses the registered display name of the primary mapping, trimmed', () => {
    const identity = identityWith([mapping('map-a', 'mangadex'), mapping('map-b', 'other')]);
    expect(librarySourceLabel(identity, { mangadex: ' MangaDex ' })).toBe('MangaDex');
  });

  it('humanizes the provider id when no label is registered for it', () => {
    const identity = identityWith([mapping('map-a', 'my-provider')]);
    expect(librarySourceLabel(identity, undefined)).toBe('My Provider');
    expect(librarySourceLabel(identity, { other: 'Other' })).toBe('My Provider');
    expect(librarySourceLabel(identity, { 'my-provider': '  ' })).toBe('My Provider');
  });

  it('never shows the raw id token for a single-word provider', () => {
    const identity = identityWith([mapping('map-a', 'mangadex')]);
    expect(librarySourceLabel(identity, undefined)).toBe('Mangadex');
  });

  it('attributes the card to the default mapping, else the first attached one', () => {
    const mappings = [mapping('map-a', 'first-src'), mapping('map-b', 'second-src')];
    const labels = { 'first-src': 'First', 'second-src': 'Second' };
    expect(librarySourceLabel(identityWith(mappings, 'map-b'), labels)).toBe('Second');
    expect(librarySourceLabel(identityWith(mappings, 'missing'), labels)).toBe('First');
  });
});

describe('compareLibraryCategories', () => {
  it('puts pinned categories first whatever their stored order or name', () => {
    const pinned = category({ name: 'Zulu', pinned: true, sortIndex: 99 });
    const plain = category({ name: 'Alpha', pinned: false, sortIndex: 0 });
    expect(compareLibraryCategories(pinned, plain)).toBeLessThan(0);
    expect(compareLibraryCategories(plain, pinned)).toBeGreaterThan(0);
  });

  it('treats absent pinned as unpinned', () => {
    const pinned = category({ pinned: true });
    const unpinned = category({ name: 'Aardvark' });
    expect(compareLibraryCategories(unpinned, pinned)).toBeGreaterThan(0);
    // Two unpinned rows fall through to the stored order.
    expect(
      compareLibraryCategories(category({ sortIndex: 1 }), category({ sortIndex: 2 })),
    ).toBeLessThan(0);
  });

  it('orders by sortIndex before name', () => {
    expect(
      compareLibraryCategories(
        category({ name: 'Zulu', sortIndex: 0 }),
        category({ name: 'Alpha', sortIndex: 1 }),
      ),
    ).toBeLessThan(0);
  });

  it('reads a missing sortIndex as 0', () => {
    // Missing (0) loses to a stored -1, and ties a stored 0 so the name decides.
    expect(
      compareLibraryCategories(
        category({ name: 'Alpha' }),
        category({ name: 'Beta', sortIndex: 0 }),
      ),
    ).toBeLessThan(0);
    expect(
      compareLibraryCategories(
        category({ name: 'Beta' }),
        category({ name: 'Alpha', sortIndex: -1 }),
      ),
    ).toBeGreaterThan(0);
  });

  it('uses numeric collation for equal order, so Title 2 precedes Title 10', () => {
    expect(
      compareLibraryCategories(
        category({ name: 'Title 2', sortIndex: 0 }),
        category({ name: 'Title 10', sortIndex: 0 }),
      ),
    ).toBeLessThan(0);
    expect(
      compareLibraryCategories(
        category({ name: 'Title 10', sortIndex: 0 }),
        category({ name: 'Title 2', sortIndex: 0 }),
      ),
    ).toBeGreaterThan(0);
    expect(compareLibraryCategories(category({ name: 'Same' }), category({ name: 'Same' }))).toBe(
      0,
    );
  });

  it('honours an injected collator', () => {
    const reversed = { compare: (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0) };
    expect(
      compareLibraryCategories(
        category({ name: 'Alpha' }),
        category({ name: 'Beta' }),
        reversed as unknown as Intl.Collator,
      ),
    ).toBeGreaterThan(0);
  });
});
