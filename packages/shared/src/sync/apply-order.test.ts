import { describe, expect, it } from 'vitest';
import {
  collectionRank,
  dependencyKey,
  dependencyOf,
  orderForApply,
  providedDependencyKey,
  type OrderedRecord,
} from './apply-order.js';
import type { SyncCollection } from '../sync-contract.js';
import { providerMappingKey } from './keys.js';
import { keyParts } from './keys.js';

const record = (
  collection: SyncCollection,
  record_key: string,
  server_seq: number,
  extra: Readonly<Record<string, unknown>> = {},
): OrderedRecord & Readonly<Record<string, unknown>> => ({
  collection,
  record_key,
  server_seq,
  ...extra,
});

describe('pull application order', () => {
  it('applies identities, then mappings, then dependents despite server_seq order', () => {
    const ordered = orderForApply([
      { collection: 'library_entries', record_key: 'i1', server_seq: 1 },
      { collection: 'manga_provider_mappings', record_key: 'm1', server_seq: 2 },
      { collection: 'manga_identities', record_key: 'i1', server_seq: 3 },
    ]);
    expect(ordered.map((record) => record.collection)).toEqual([
      'manga_identities',
      'manga_provider_mappings',
      'library_entries',
    ]);
  });

  it('keeps server_seq order within one rank', () => {
    const ordered = orderForApply([
      { collection: 'library_entries', record_key: 'b', server_seq: 5 },
      { collection: 'library_entries', record_key: 'a', server_seq: 4 },
    ]);
    expect(ordered.map((record) => record.record_key)).toEqual(['a', 'b']);
  });

  it('ranks chapter read state after mappings', () => {
    expect(collectionRank('manga_provider_mappings')).toBeLessThan(
      collectionRank('chapter_read_state'),
    );
  });

  it('assigns the exact rank ladder and ties the independent rank-30 collections', () => {
    expect(collectionRank('manga_identities')).toBe(10);
    expect(collectionRank('manga_provider_mappings')).toBe(20);
    for (const collection of [
      'manga_titles',
      'categories',
      'themes',
      'saved_searches',
      'extension_registries',
      'installed_extensions',
      'tracking_links',
      'reader_preferences',
      'theme_preferences',
    ] as const) {
      expect(collectionRank(collection)).toBe(30);
    }
    expect(collectionRank('library_entries')).toBe(40);
    expect(collectionRank('library_category_memberships')).toBe(50);
    expect(collectionRank('chapter_read_state')).toBe(60);
  });

  it('is stable for equal rank and server_seq, and does not mutate its input', () => {
    const input = [
      record('themes', 'first', 7),
      record('categories', 'second', 7),
      record('themes', 'third', 7),
      record('manga_identities', 'root', 99),
    ];
    const snapshot = [...input];
    const ordered = orderForApply(input);
    expect(ordered.map((entry) => entry.record_key)).toEqual(['root', 'first', 'second', 'third']);
    expect(input).toEqual(snapshot);
    expect(ordered).not.toBe(input);
  });

  it('preserves extra fields on the ordered records', () => {
    const [only] = orderForApply([record('themes', 't1', 1, { payload: { name: 'Ocean' } })]);
    expect(only).toMatchObject({ record_key: 't1', payload: { name: 'Ocean' } });
    expect(orderForApply([])).toEqual([]);
  });
});

describe('dependencyOf', () => {
  it('returns no dependency for a tombstone (null payload) in any collection', () => {
    for (const collection of [
      'manga_provider_mappings',
      'library_entries',
      'chapter_read_state',
      'reader_preferences',
    ] as const) {
      expect(dependencyOf({ collection, payload: null })).toBeUndefined();
    }
  });

  it.each([
    'manga_provider_mappings',
    'manga_titles',
    'library_entries',
    'tracking_links',
  ] as const)('%s waits for the identity named by mangaId', (collection) => {
    expect(dependencyOf({ collection, payload: { mangaId: 'm-1' } })).toEqual({
      collection: 'manga_identities',
      recordKey: 'm-1',
    });
  });

  it.each([{}, { mangaId: 42 }, { mangaId: null }, { identityId: 'm-1' }] as const)(
    'manga_titles with payload %j has no usable identity dependency',
    (payload) => {
      expect(dependencyOf({ collection: 'manga_titles', payload })).toBeUndefined();
    },
  );

  it('library_category_memberships falls back to identityId when mangaId is absent', () => {
    expect(
      dependencyOf({
        collection: 'library_category_memberships',
        payload: { identityId: 'm-2' },
      }),
    ).toEqual({ collection: 'manga_identities', recordKey: 'm-2' });
    // mangaId wins when both name an identity.
    expect(
      dependencyOf({
        collection: 'library_category_memberships',
        payload: { mangaId: 'm-3', identityId: 'm-2' },
      }),
    ).toEqual({ collection: 'manga_identities', recordKey: 'm-3' });
    expect(
      dependencyOf({ collection: 'library_category_memberships', payload: {} }),
    ).toBeUndefined();
  });

  it('chapter_read_state waits for the provider mapping built from its split fields', () => {
    const dependency = dependencyOf({
      collection: 'chapter_read_state',
      payload: { providerId: 'mangadex', providerMangaId: 'abc:123' },
    });
    expect(dependency).toEqual({
      collection: 'manga_provider_mappings',
      recordKey: providerMappingKey('mangadex', 'abc:123'),
    });
    // The key stays unambiguous even when a component itself contains a colon.
    expect(dependency && keyParts(dependency.recordKey)).toEqual(['mangadex', 'abc:123']);
  });

  it.each([
    { providerId: 'mangadex' },
    { providerMangaId: 'abc' },
    { providerId: 7, providerMangaId: 'abc' },
    { providerId: 'mangadex', providerMangaId: null },
    {},
  ])('chapter_read_state with payload %j waits for nothing', (payload) => {
    expect(dependencyOf({ collection: 'chapter_read_state', payload })).toBeUndefined();
  });

  it('reader_preferences waits only for a per-title row, via id or rowId', () => {
    expect(
      dependencyOf({ collection: 'reader_preferences', payload: { id: 'title:m-9' } }),
    ).toEqual({ collection: 'manga_identities', recordKey: 'm-9' });
    expect(
      dependencyOf({ collection: 'reader_preferences', payload: { rowId: 'title:m-10' } }),
    ).toEqual({ collection: 'manga_identities', recordKey: 'm-10' });
    expect(
      dependencyOf({ collection: 'reader_preferences', payload: { id: 'global' } }),
    ).toBeUndefined();
    expect(dependencyOf({ collection: 'reader_preferences', payload: {} })).toBeUndefined();
    expect(dependencyOf({ collection: 'reader_preferences', payload: { id: 42 } })).toBeUndefined();
  });

  it.each([
    'manga_identities',
    'categories',
    'themes',
    'saved_searches',
    'extension_registries',
    'installed_extensions',
    'theme_preferences',
  ] as const)('%s is a root even when its payload names a mangaId', (collection) => {
    expect(dependencyOf({ collection, payload: { mangaId: 'm-1' } })).toBeUndefined();
  });
});

describe('dependency keys', () => {
  it('joins collection and record key with a NUL separator', () => {
    expect(dependencyKey({ collection: 'manga_identities', recordKey: 'm-1' })).toBe(
      'manga_identities\u0000m-1',
    );
    expect(providedDependencyKey({ collection: 'manga_identities', record_key: 'm-1' })).toBe(
      'manga_identities\u0000m-1',
    );
  });

  it('a provided key matches the dependency key a dependent waits on', () => {
    const dependency = dependencyOf({
      collection: 'library_entries',
      payload: { mangaId: 'm-7' },
    });
    expect(dependency).toBeDefined();
    if (dependency === undefined) return;
    expect(providedDependencyKey({ collection: 'manga_identities', record_key: 'm-7' })).toBe(
      dependencyKey(dependency),
    );
    expect(dependencyKey(dependency)).not.toBe(
      dependencyKey({ collection: 'manga_identities', recordKey: 'm-8' }),
    );
  });
});
