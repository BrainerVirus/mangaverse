import { describe, expect, it } from 'vitest';
import {
  LIBRARY_SHELF_PREDICATE_VERSION,
  canonicalizeLibraryShelfRules,
  libraryFilterToShelfPredicate,
  libraryShelfPredicateToLegacyFilter,
  libraryShelfPredicatesEqual,
  matchesLibraryShelfPredicate,
  serializeLibraryShelfPredicate,
  toCategoryId,
  toProviderId,
  validateLibraryFilter,
  validateLibraryShelfPredicate,
  type LibraryShelfPredicate,
  type LibraryShelfSubject,
} from './index.js';

function subject(
  overrides: Omit<Partial<LibraryShelfSubject>, 'progressPercent'> & {
    readonly progressPercent?: number | undefined;
  } = {},
): LibraryShelfSubject {
  return {
    title: 'Kuro no Shoukanshi',
    alternativeTitles: ['The Black Summoner'],
    categoryIds: ['cat-fantasy'],
    status: 'reading',
    favorite: true,
    providerIds: ['prov-a'],
    unreadCount: 3,
    progressPercent: 50,
    ...overrides,
  } as LibraryShelfSubject;
}

function valid(input: unknown): LibraryShelfPredicate {
  const result = validateLibraryShelfPredicate(input);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('smart shelf predicate v1 compatibility', () => {
  it('normalizes the legacy version 1 wrapper into equivalent canonical v2 rules', () => {
    const legacyFilter = {
      query: '  Kur ',
      categoryIds: [toCategoryId('cat-b'), toCategoryId('cat-a')],
      statuses: ['reading', 'completed'] as const,
      favoritesOnly: true,
      providerIds: [toProviderId('prov-b')],
    };
    const predicate = valid({ version: 1, filter: legacyFilter });
    expect(predicate.version).toBe(LIBRARY_SHELF_PREDICATE_VERSION);
    expect(predicate.match).toBe('all');
    expect(predicate).toEqual({
      version: 2,
      match: 'all',
      rules: [
        { field: 'category', op: 'in', values: [toCategoryId('cat-a'), toCategoryId('cat-b')] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'provider', op: 'in', values: [toProviderId('prov-b')] },
        { field: 'query', op: 'contains', value: 'Kur' },
        { field: 'status', op: 'in', values: ['completed', 'reading'] },
      ].sort((a, b) => {
        const left = JSON.stringify(a);
        const right = JSON.stringify(b);
        return left < right ? -1 : left > right ? 1 : 0;
      }),
    });
  });

  it('drops empty legacy values and maps an empty filter to the whole library', () => {
    const filter = validateLibraryFilter({ query: '  ', favoritesOnly: false, statuses: [] });
    expect(filter.ok).toBe(true);
    if (!filter.ok) return;
    const predicate = libraryFilterToShelfPredicate(filter.value);
    expect(predicate).toEqual({ version: 2, match: 'all', rules: [] });
    expect(serializeLibraryShelfPredicate(predicate)).toBe(
      '{"version":2,"match":"all","rules":[]}',
    );
  });

  it('rejects the legacy wrapper with unknown fields or versions', () => {
    expect(validateLibraryShelfPredicate({ version: 1, filter: {}, extra: true })).toMatchObject({
      ok: false,
      error: { code: 'library.shelf.predicate_invalid' },
    });
    expect(validateLibraryShelfPredicate({ version: 1 })).toMatchObject({ ok: false });
    expect(validateLibraryShelfPredicate({ version: 1, filter: { sort: 'title' } })).toMatchObject({
      ok: false,
    });
  });
});

describe('smart shelf predicate grammar validation and canonicalization', () => {
  it('accepts every field and operator and fixes property order', () => {
    const predicate = valid({
      rules: [
        { op: 'contains', value: '  Kuro ', field: 'query' },
        { values: ['cat-a', 'cat-b', 'cat-a'], op: 'not_in', field: 'category' },
        { values: ['reading', 'completed', 'reading'], op: 'in', field: 'status' },
        { value: false, op: 'is', field: 'favorite' },
        { values: ['prov-b', 'prov-a'], op: 'in', field: 'provider' },
        { value: 4, op: 'gte', field: 'unreadCount' },
        { value: 90, op: 'lte', field: 'progress' },
      ],
      match: 'any',
      version: 2,
    });
    expect(predicate.match).toBe('any');
    expect(predicate.rules).toHaveLength(7);
    expect(JSON.parse(serializeLibraryShelfPredicate(predicate))).toEqual(predicate);
    const asRule = predicate.rules.find((rule) => rule.field === 'query');
    expect(asRule).toEqual({ field: 'query', op: 'contains', value: 'Kuro' });
    expect(JSON.stringify(asRule)).toBe('{"field":"query","op":"contains","value":"Kuro"}');
  });

  it('defaults match to all, empty rules to all, and dedupes/sorts rules deterministically', () => {
    const first = valid({
      version: 2,
      match: 'any',
      rules: [
        { field: 'favorite', op: 'is', value: true },
        { field: 'favorite', op: 'is', value: true },
        { field: 'status', op: 'in', values: ['reading', 'reading'] },
      ],
    });
    const second = valid({
      version: 2,
      rules: [
        { field: 'status', op: 'in', values: ['reading'] },
        { field: 'favorite', op: 'is', value: true },
      ],
      match: 'any',
    });
    expect(first).toEqual(second);
    expect(first.rules).toHaveLength(2);
    expect(libraryShelfPredicatesEqual(first, second)).toBe(true);
    expect(serializeLibraryShelfPredicate(first)).toBe(serializeLibraryShelfPredicate(second));

    expect(valid({ version: 2, rules: [] })).toEqual({ version: 2, match: 'all', rules: [] });
    expect(valid({ version: 2, match: 'any' })).toEqual({ version: 2, match: 'all', rules: [] });
    expect(valid({ version: 2 })).toEqual({ version: 2, match: 'all', rules: [] });
    expect(
      canonicalizeLibraryShelfRules('any', [{ field: 'query', op: 'contains', value: 'x' }]),
    ).toEqual({
      version: 2,
      match: 'any',
      rules: [{ field: 'query', op: 'contains', value: 'x' }],
    });
  });

  it.each([
    ['non-object', null, 'Smart shelf predicate must be an object.'],
    ['array', [], 'Smart shelf predicate must be an object.'],
    ['unknown version', { version: 3, match: 'all', rules: [] }, 'Unsupported smart shelf'],
    ['missing version', { match: 'all', rules: [] }, 'Unsupported smart shelf'],
    ['string version', { version: '2' }, 'Unsupported smart shelf'],
    [
      'unknown field',
      { version: 2, rules: [], sort: 'title' },
      'Unknown smart shelf predicate field',
    ],
    ['bad match', { version: 2, match: 'some', rules: [] }, 'match must be'],
    ['non-array rules', { version: 2, rules: {} }, 'rules must be an array'],
    ['non-object rule', { version: 2, rules: ['x'] }, 'rule must be an object'],
    [
      'unknown rule field',
      { version: 2, rules: [{ field: 'rating' }] },
      'Unknown smart shelf rule field',
    ],
    [
      'extra rule key',
      { version: 2, rules: [{ field: 'favorite', op: 'is', value: true, x: 1 }] },
      'Unknown smart shelf rule field',
    ],
    [
      'unknown operator',
      { version: 2, rules: [{ field: 'favorite', op: 'not', value: true }] },
      'Unknown smart shelf operator',
    ],
    [
      'query operator',
      { version: 2, rules: [{ field: 'query', op: 'equals', value: 'x' }] },
      'Unknown smart shelf operator',
    ],
    [
      'blank query',
      { version: 2, rules: [{ field: 'query', op: 'contains', value: '   ' }] },
      'cannot be empty',
    ],
    [
      'query type',
      { version: 2, rules: [{ field: 'query', op: 'contains', value: 7 }] },
      'must be text',
    ],
    [
      'empty categories',
      { version: 2, rules: [{ field: 'category', op: 'in', values: [] }] },
      'non-empty array',
    ],
    [
      'duplicate blank category',
      { version: 2, rules: [{ field: 'category', op: 'in', values: [''] }] },
      'non-empty array',
    ],
    [
      'unknown status',
      { version: 2, rules: [{ field: 'status', op: 'in', values: ['archived'] }] },
      'known status',
    ],
    [
      'favorite value type',
      { version: 2, rules: [{ field: 'favorite', op: 'is', value: 'yes' }] },
      'true or false',
    ],
    [
      'provider operator',
      { version: 2, rules: [{ field: 'provider', op: 'eq', values: ['a'] }] },
      'Unknown smart shelf operator',
    ],
    [
      'negative unread',
      { version: 2, rules: [{ field: 'unreadCount', op: 'gte', value: -1 }] },
      'whole number',
    ],
    [
      'fractional unread',
      { version: 2, rules: [{ field: 'unreadCount', op: 'gte', value: 1.5 }] },
      'whole number',
    ],
    [
      'huge unread',
      { version: 2, rules: [{ field: 'unreadCount', op: 'gte', value: 1_000_001 }] },
      'whole number',
    ],
    [
      'progress over 100',
      { version: 2, rules: [{ field: 'progress', op: 'lte', value: 101 }] },
      'whole number',
    ],
    [
      'progress type',
      { version: 2, rules: [{ field: 'progress', op: 'lte', value: '50' }] },
      'whole number',
    ],
  ])('rejects %s', (_label, input, message) => {
    const result = validateLibraryShelfPredicate(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('library.shelf.predicate_invalid');
    expect(result.error.message).toContain(message);
  });

  it('projects legacy-representable predicates and refuses smart ones', () => {
    expect(
      libraryShelfPredicateToLegacyFilter(
        valid({
          version: 1,
          filter: {
            query: 'Kuro',
            categoryIds: [toCategoryId('cat-a')],
            statuses: ['reading'],
            favoritesOnly: true,
            providerIds: [toProviderId('prov-a')],
          },
        }),
      ),
    ).toEqual({
      query: 'Kuro',
      categoryIds: ['cat-a'],
      statuses: ['reading'],
      favoritesOnly: true,
      providerIds: ['prov-a'],
    });
    expect(libraryShelfPredicateToLegacyFilter(valid({ version: 2, rules: [] }))).toEqual({});
    expect(
      libraryShelfPredicateToLegacyFilter(
        valid({
          version: 2,
          rules: [{ field: 'unreadCount', op: 'gte', value: 1 }],
        }),
      ),
    ).toBeUndefined();
    expect(
      libraryShelfPredicateToLegacyFilter(
        valid({
          version: 2,
          rules: [{ field: 'favorite', op: 'is', value: false }],
        }),
      ),
    ).toBeUndefined();
    expect(
      libraryShelfPredicateToLegacyFilter(
        valid({
          version: 2,
          rules: [{ field: 'category', op: 'not_in', values: [toCategoryId('cat-a')] }],
        }),
      ),
    ).toBeUndefined();
    expect(
      libraryShelfPredicateToLegacyFilter(
        valid({
          version: 2,
          match: 'any',
          rules: [{ field: 'favorite', op: 'is', value: true }],
        }),
      ),
    ).toBeUndefined();
  });

  it('round-trips canonical serialization through JSON and validation', () => {
    const original = valid({
      version: 2,
      match: 'all',
      rules: [
        { field: 'query', op: 'contains', value: 'Kuro' },
        { field: 'category', op: 'not_in', values: [toCategoryId('cat-drop')] },
        { field: 'status', op: 'in', values: ['reading', 'on_hold'] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'provider', op: 'in', values: [toProviderId('prov-a')] },
        { field: 'unreadCount', op: 'gte', value: 1 },
        { field: 'progress', op: 'lte', value: 99 },
      ],
    });
    const json = serializeLibraryShelfPredicate(original);
    expect(valid(JSON.parse(json))).toEqual(original);
    expect(JSON.stringify(original)).toBe(json);
  });
});

describe('smart shelf predicate evaluation', () => {
  it('matches every rule kind and combines with all/any', () => {
    const predicate = valid({
      version: 2,
      match: 'all',
      rules: [
        { field: 'query', op: 'contains', value: 'black' },
        { field: 'category', op: 'in', values: ['cat-fantasy'] },
        { field: 'category', op: 'not_in', values: ['cat-hidden'] },
        { field: 'status', op: 'in', values: ['reading'] },
        { field: 'status', op: 'not_in', values: ['dropped'] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'provider', op: 'in', values: ['prov-a'] },
        { field: 'provider', op: 'not_in', values: ['prov-z'] },
        { field: 'unreadCount', op: 'gte', value: 3 },
        { field: 'unreadCount', op: 'lte', value: 5 },
        { field: 'progress', op: 'gte', value: 50 },
        { field: 'progress', op: 'lte', value: 60 },
      ],
    });
    expect(matchesLibraryShelfPredicate(predicate, subject())).toBe(true);
    expect(matchesLibraryShelfPredicate(predicate, subject({ favorite: false }))).toBe(false);
    expect(matchesLibraryShelfPredicate(predicate, subject({ unreadCount: 2 }))).toBe(false);
    expect(matchesLibraryShelfPredicate(predicate, subject({ unreadCount: 6 }))).toBe(false);
    expect(matchesLibraryShelfPredicate(predicate, subject({ progressPercent: 49 }))).toBe(false);
    expect(matchesLibraryShelfPredicate(predicate, subject({ progressPercent: undefined }))).toBe(
      false,
    );
    expect(matchesLibraryShelfPredicate(predicate, subject({ providerIds: ['prov-b'] }))).toBe(
      false,
    );
    expect(matchesLibraryShelfPredicate(predicate, subject({ categoryIds: ['cat-hidden'] }))).toBe(
      false,
    );
    // Query matches alternative titles and ignores case.
    expect(
      matchesLibraryShelfPredicate(
        valid({ version: 2, rules: [{ field: 'query', op: 'contains', value: 'summoner' }] }),
        subject(),
      ),
    ).toBe(true);
  });

  it('treats a missing progress value as zero and combines any-of rules', () => {
    const any = valid({
      version: 2,
      match: 'any',
      rules: [
        { field: 'progress', op: 'lte', value: 0 },
        { field: 'favorite', op: 'is', value: false },
      ],
    });
    expect(matchesLibraryShelfPredicate(any, subject({ progressPercent: undefined }))).toBe(true);
    expect(matchesLibraryShelfPredicate(any, subject({ progressPercent: 1, favorite: true }))).toBe(
      false,
    );
    const empty = valid({ version: 2, rules: [] });
    expect(matchesLibraryShelfPredicate(empty, subject())).toBe(true);
  });

  it('keeps legacy v1 behavior identical across every dimension', () => {
    const legacyFilter = {
      query: 'kuro',
      categoryIds: [toCategoryId('cat-fantasy')],
      statuses: ['reading'] as const,
      favoritesOnly: true,
      providerIds: [toProviderId('prov-a')],
    };
    const legacy = valid({ version: 1, filter: legacyFilter });
    const subjects: LibraryShelfSubject[] = [
      subject(),
      subject({ title: 'Other', alternativeTitles: [] }),
      subject({ categoryIds: ['cat-other'] }),
      subject({ status: 'completed' }),
      subject({ favorite: false }),
      subject({ providerIds: ['prov-b'] }),
    ];
    const legacyMatches = (row: LibraryShelfSubject): boolean =>
      (row.title.toLowerCase().includes('kuro') ||
        (row.alternativeTitles ?? []).some((title) => title.toLowerCase().includes('kuro'))) &&
      row.categoryIds.includes('cat-fantasy') &&
      row.status === 'reading' &&
      row.favorite &&
      row.providerIds.includes('prov-a');
    for (const row of subjects) {
      expect(matchesLibraryShelfPredicate(legacy, row)).toBe(legacyMatches(row));
    }
  });
});
