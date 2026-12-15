// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deriveSearchContentNoMatch } from './content-no-match.js';
import type { SearchLanguageScope } from './types.js';

const base = {
  hasQuery: true,
  resultCount: 0,
  pending: false,
  failed: false,
  temporaryFilter: undefined,
} as const;

const scope = (overrides: Partial<SearchLanguageScope> = {}): SearchLanguageScope => ({
  providerId: 'prov-a',
  label: 'Provider A',
  available: ['en', 'ja'],
  noMatch: false,
  source: 'app',
  ...overrides,
});

describe('deriveSearchContentNoMatch', () => {
  it('returns nothing without a query or when every provider matches', () => {
    expect(
      deriveSearchContentNoMatch({ ...base, hasQuery: false, scopes: [scope({ noMatch: true })] }),
    ).toBeUndefined();
    expect(deriveSearchContentNoMatch({ ...base, scopes: [scope()] })).toBeUndefined();
  });

  it('surfaces a saved-selection no-match with every affected source and its choices', () => {
    const state = deriveSearchContentNoMatch({
      ...base,
      scopes: [
        scope({ providerId: 'prov-a', label: 'Provider A' }),
        scope({
          providerId: 'prov-b',
          label: 'Provider B',
          noMatch: true,
          available: ['fr'],
          source: 'provider',
        }),
      ],
    });
    expect(state).toEqual({
      kind: 'selection',
      sources: [{ providerId: 'prov-b', label: 'Provider B', available: ['fr'] }],
    });
  });

  it('lets the temporary filter overlay take precedence and name the excluded sources', () => {
    const state = deriveSearchContentNoMatch({
      ...base,
      temporaryFilter: 'haw',
      scopes: [
        scope({ noMatch: true, source: 'search', available: ['en', 'ja'] }),
        scope({ providerId: 'prov-b', label: 'Provider B', source: 'app' }),
      ],
    });
    expect(state).toEqual({
      kind: 'temporary-filter',
      temporaryFilter: 'haw',
      sources: [{ providerId: 'prov-a', label: 'Provider A', available: ['en', 'ja'] }],
    });
  });

  it('surfaces an empty temporary-filter search once settled, listing available choices', () => {
    const state = deriveSearchContentNoMatch({
      ...base,
      temporaryFilter: 'en',
      resultCount: 0,
      scopes: [scope(), scope({ providerId: 'prov-b', label: 'Provider B', available: ['ja'] })],
    });
    expect(state).toEqual({
      kind: 'temporary-filter',
      temporaryFilter: 'en',
      sources: [
        { providerId: 'prov-a', label: 'Provider A', available: ['en', 'ja'] },
        { providerId: 'prov-b', label: 'Provider B', available: ['ja'] },
      ],
    });
    // Pending providers and existing local results are not a settled no-match.
    expect(
      deriveSearchContentNoMatch({
        ...base,
        temporaryFilter: 'en',
        pending: true,
        scopes: [scope()],
      }),
    ).toBeUndefined();
    expect(
      deriveSearchContentNoMatch({
        ...base,
        temporaryFilter: 'en',
        resultCount: 1,
        scopes: [scope()],
      }),
    ).toBeUndefined();
    expect(
      deriveSearchContentNoMatch({ ...base, temporaryFilter: 'en', scopes: [] }),
    ).toBeUndefined();
  });
});
