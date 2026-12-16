import { describe, expect, it } from 'vitest';
import {
  LIBRARY_VIEW_NAME_MAX_LENGTH,
  LIBRARY_VIEW_PREDICATE_VERSION,
  toCategoryId,
  toProviderId,
  validateLibraryFilter,
  validateLibraryViewName,
  validateLibraryViewPredicate,
} from './index.js';

describe('library filter predicate validation', () => {
  it('canonicalizes the supported fields and drops empty values', () => {
    const result = validateLibraryFilter({
      query: '  kur  ',
      categoryIds: [toCategoryId('c1'), toCategoryId('c1')],
      statuses: ['reading', 'reading'],
      favoritesOnly: true,
      providerIds: [toProviderId('p1')],
    });
    expect(result).toEqual({
      ok: true,
      value: {
        query: 'kur',
        categoryIds: ['c1'],
        statuses: ['reading'],
        favoritesOnly: true,
        providerIds: ['p1'],
      },
    });
    expect(validateLibraryFilter({ query: '   ', favoritesOnly: false, statuses: [] })).toEqual({
      ok: true,
      value: {},
    });
  });

  it.each([
    ['non-object', null, 'Library filter must be an object.'],
    ['unknown field', { sort: 'title' }, 'Unknown library filter field "sort".'],
    ['query type', { query: 7 }, 'Library query must be a string.'],
    ['category ids type', { categoryIds: 'c1' }, 'filter.categoryIds must be an array'],
    ['empty category id', { categoryIds: [''] }, 'filter.categoryIds must be an array'],
    ['unknown status', { statuses: ['archived'] }, 'Library statuses must be an array'],
    ['favorites type', { favoritesOnly: 'yes' }, 'Library favoritesOnly must be a boolean.'],
    ['provider ids type', { providerIds: [3] }, 'filter.providerIds must be an array'],
  ])('rejects %s', (_label, input, message) => {
    const result = validateLibraryFilter(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('library.view.filter_invalid');
    expect(result.error.message).toContain(message);
  });
});

describe('library view predicate wrapper', () => {
  it('requires the current version and rejects unknown wrapper fields', () => {
    expect(
      validateLibraryViewPredicate({
        version: LIBRARY_VIEW_PREDICATE_VERSION,
        filter: { statuses: ['completed'] },
      }),
    ).toEqual({
      ok: true,
      value: { version: 1, filter: { statuses: ['completed'] } },
    });

    const wrongVersion = validateLibraryViewPredicate({ version: 2, filter: {} });
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.error.code).toBe('library.view.predicate_invalid');

    const extra = validateLibraryViewPredicate({ version: 1, filter: {}, extra: true });
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.error.message).toContain('Unknown saved view predicate field');

    expect(validateLibraryViewPredicate({ version: 1 })).toMatchObject({
      ok: false,
      error: { message: 'Saved view predicate filter is required.' },
    });
  });
});

describe('library view name validation', () => {
  it('trims and accepts the length cap', () => {
    expect(validateLibraryViewName('  Reading  ')).toEqual({ ok: true, value: 'Reading' });
    expect(validateLibraryViewName('x'.repeat(LIBRARY_VIEW_NAME_MAX_LENGTH)).ok).toBe(true);
  });

  it.each([
    ['missing', undefined, 'View name must be text.'],
    ['empty', '   ', 'View name cannot be empty.'],
    [
      'too long',
      'x'.repeat(LIBRARY_VIEW_NAME_MAX_LENGTH + 1),
      `View name must be at most ${LIBRARY_VIEW_NAME_MAX_LENGTH} characters.`,
    ],
  ])('rejects %s', (_label, input, message) => {
    const result = validateLibraryViewName(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe(message);
  });
});
