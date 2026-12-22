import { describe, expect, it } from 'vitest';

import {
  chapterLanguageAllowed,
  contentSelectionLanguages,
  contentSelectionNoMatchError,
  contentSelectionResolutionKey,
  contentSelectionsEqual,
  isContentSelectionNoMatch,
  legacyContentSelection,
  legacyLanguageProjection,
  onlyContentLanguages,
  parseContentSelection,
  parseProviderContentSelection,
  resolveContentSelection,
  resolveProviderCallSelection,
} from './content-selection.js';

describe('content selection', () => {
  it('parses only and all without inventing a tag for all', () => {
    expect(parseContentSelection({ kind: 'all' })).toEqual({ kind: 'all' });
    expect(parseContentSelection({ kind: 'only', tags: ['EN', 'ja', 'en'] })).toEqual({
      kind: 'only',
      tags: ['en', 'ja'],
    });
    expect(contentSelectionLanguages({ kind: 'all' })).toBeUndefined();
  });

  it('rejects malformed or empty selections instead of broadening them', () => {
    for (const value of [
      undefined,
      null,
      'all',
      [],
      { kind: 'only' },
      { kind: 'only', tags: [] },
      { kind: 'only', tags: ['english'] },
      { kind: 'inherit' },
    ]) {
      expect(parseContentSelection(value)).toBeUndefined();
    }
  });

  it('bounds and deduplicates an ordered list, keeping priority order', () => {
    const tags = Array.from({ length: 40 }, (_, index) => {
      const first = String.fromCharCode(0x61 + Math.floor(index / 26));
      const second = String.fromCharCode(0x61 + (index % 26));
      return `${first}${second}`;
    });
    const parsed = parseContentSelection({ kind: 'only', tags });
    expect(parsed?.kind).toBe('only');
    expect(parsed?.kind === 'only' ? parsed.tags.length : 0).toBeLessThanOrEqual(32);
    expect(onlyContentLanguages(['ja', 'en', 'ja'])).toEqual({ kind: 'only', tags: ['ja', 'en'] });
  });

  it('parses the provider override, where inherit is not a selection', () => {
    expect(parseProviderContentSelection({ kind: 'inherit' })).toEqual({ kind: 'inherit' });
    expect(parseProviderContentSelection({ kind: 'all' })).toEqual({ kind: 'all' });
    expect(parseProviderContentSelection({ kind: 'only', tags: ['fr'] })).toEqual({
      kind: 'only',
      tags: ['fr'],
    });
    expect(parseProviderContentSelection({ kind: 'only', tags: [] })).toBeUndefined();
  });

  it('reads a legacy preferredLanguages array as coverage-golden only selections', () => {
    expect(legacyContentSelection(['en'])).toEqual({ kind: 'only', tags: ['en'] });
    expect(legacyContentSelection(['EN', 'ja', 'en'])).toEqual({
      kind: 'only',
      tags: ['en', 'ja'],
    });
    expect(legacyContentSelection([])).toBeUndefined();
    expect(legacyContentSelection(['english'])).toBeUndefined();
    expect(legacyContentSelection('en')).toBeUndefined();
  });

  it('projects a legacy array only when the projection is lossless', () => {
    expect(legacyLanguageProjection({ kind: 'only', tags: ['en', 'pt-BR'] })).toEqual([
      'en',
      'pt-BR',
    ]);
    // "all" has no honest array form, and a tag outside the old pattern would be
    // rejected by an older client, so neither is projected.
    expect(legacyLanguageProjection({ kind: 'all' })).toBeUndefined();
    expect(legacyLanguageProjection({ kind: 'only', tags: ['en', 'es-419'] })).toBeUndefined();
  });

  it('compares selections structurally, order included', () => {
    expect(contentSelectionsEqual({ kind: 'all' }, { kind: 'all' })).toBe(true);
    expect(contentSelectionsEqual({ kind: 'inherit' }, { kind: 'all' })).toBe(false);
    expect(
      contentSelectionsEqual(
        { kind: 'only', tags: ['en', 'ja'] },
        { kind: 'only', tags: ['en', 'ja'] },
      ),
    ).toBe(true);
    expect(
      contentSelectionsEqual(
        { kind: 'only', tags: ['en', 'ja'] },
        { kind: 'only', tags: ['ja', 'en'] },
      ),
    ).toBe(false);
  });
});

describe('content selection resolution', () => {
  it("Given a title's own languages, Then they beat the source and app choices but not a search filter", () => {
    const input = {
      app: { kind: 'only', tags: ['es'] },
      override: { kind: 'only', tags: ['fr'] },
      title: { kind: 'only', tags: ['en'] },
      declaredLanguages: ['en', 'es', 'fr', 'ja'],
    } as const;
    expect(resolveContentSelection(input)).toMatchObject({ source: 'title', languages: ['en'] });
    expect(resolveContentSelection({ ...input, title: { kind: 'all' } })).toMatchObject({
      source: 'title',
      languages: undefined,
    });
    expect(resolveContentSelection({ ...input, searchLanguage: 'ja' })).toMatchObject({
      source: 'search',
      languages: ['ja'],
    });
  });

  it('Given a source that declares more languages than a selection may hold, Then its last ones still resolve', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const many = Array.from(
      { length: 38 },
      (_, index) => `q${letters[index % 26]}${index < 26 ? '' : 'x'}`,
    );
    const resolved = resolveContentSelection({
      app: { kind: 'all' },
      title: { kind: 'only', tags: ['te'] },
      declaredLanguages: [...many, 'te'],
    });
    expect(resolved).toMatchObject({ languages: ['te'], noMatch: false });
    expect(resolved.available).toHaveLength(39);
  });

  it('Given a full selection, Then added variants never push out a chosen language or pass the filter limit', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const rest = Array.from(
      { length: 30 },
      (_, index) => `q${letters[index % 26]}${index < 26 ? '' : 'x'}`,
    );
    const tags = ['zh', ...rest];
    const { languages } = resolveContentSelection({
      app: { kind: 'only', tags },
      declaredLanguages: ['zh', 'zh-HK', 'zh-TW', ...rest],
    });
    expect(languages).toEqual(['zh', 'zh-HK', ...rest]);
  });

  const app = { kind: 'only', tags: ['en', 'ja'] } as const;

  it('uses the app choice when the provider inherits or has no override', () => {
    for (const override of [undefined, { kind: 'inherit' } as const]) {
      expect(
        resolveContentSelection({ app, override, declaredLanguages: ['en', 'ja', 'fr'] }),
      ).toEqual({
        selection: app,
        source: 'app',
        languages: ['en', 'ja'],
        noMatch: false,
        available: ['en', 'ja', 'fr'],
      });
    }
  });

  it('lets an explicit provider override win over the app choice', () => {
    expect(
      resolveContentSelection({
        app,
        override: { kind: 'only', tags: ['fr'] },
        declaredLanguages: ['en', 'fr'],
      }),
    ).toMatchObject({ source: 'provider', languages: ['fr'], noMatch: false });
    expect(
      resolveContentSelection({ app, override: { kind: 'all' }, declaredLanguages: ['en'] }),
    ).toMatchObject({ source: 'provider', selection: { kind: 'all' }, languages: undefined });
  });

  it('resolves all to no filter, including when the source declares nothing', () => {
    for (const declaredLanguages of [undefined, [], ['en']]) {
      expect(
        resolveContentSelection({
          app: { kind: 'all' },
          override: { kind: 'inherit' },
          declaredLanguages,
        }),
      ).toMatchObject({ languages: undefined, noMatch: false });
    }
  });

  it('intersects only with declared options and reports a typed no-match', () => {
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['en', 'ja', 'fr'] },
        declaredLanguages: ['en', 'fr'],
      }),
    ).toMatchObject({ languages: ['en', 'fr'], noMatch: false });

    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['ko'] },
        declaredLanguages: ['en', 'ja'],
      }),
    ).toMatchObject({ languages: [], noMatch: true, available: ['en', 'ja'] });
  });

  it('keeps an unknown declared set from narrowing the explicit choice', () => {
    expect(
      resolveContentSelection({ app: { kind: 'only', tags: ['ko'] }, declaredLanguages: [] }),
    ).toMatchObject({ languages: ['ko'], noMatch: false });
  });

  it('Given base and regional choices, When resolving, Then declared variants follow each base once', () => {
    const app = { kind: 'only', tags: ['es', 'pt-BR', 'es-419', 'zh'] } as const;
    const resolved = resolveProviderCallSelection({
      app,
      declaredLanguages: ['es-419', 'es', 'pt', 'pt-BR', 'zh', 'zh-HK', 'zh-TW'],
    });
    expect(resolved.contentSelection).toEqual({
      kind: 'only',
      tags: ['es', 'es-419', 'pt-BR', 'zh', 'zh-HK', 'zh-TW'],
    });
    expect(resolved.resolution.selection).toEqual(app);
  });

  it('matches a base tag to its variants in both directions', () => {
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['pt'] },
        declaredLanguages: ['pt-BR'],
      }).languages,
    ).toEqual(['pt']);
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['pt-BR'] },
        declaredLanguages: ['pt'],
      }).languages,
    ).toEqual(['pt-BR']);
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['pt-BR'] },
        declaredLanguages: ['pt-PT'],
      }).noMatch,
    ).toBe(true);
  });

  it('requires a matching script declaration for a script-specific choice', () => {
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['zh-Hans'] },
        declaredLanguages: ['zh', 'zh-HK', 'zh-TW'],
      }),
    ).toMatchObject({
      noMatch: true,
      languages: [],
      available: ['zh', 'zh-HK', 'zh-TW'],
    });
  });

  it('lets a temporary search filter win for that query only, without changing saved precedence', () => {
    const base = {
      app: { kind: 'only', tags: ['en'] } as const,
      override: { kind: 'only', tags: ['fr'] } as const,
      declaredLanguages: ['en', 'fr', 'ja'],
    };
    expect(resolveContentSelection({ ...base, searchLanguage: 'ja' })).toMatchObject({
      source: 'search',
      selection: { kind: 'only', tags: ['ja'] },
      languages: ['ja'],
      noMatch: false,
    });
    // Without the temporary filter the provider override still wins.
    expect(resolveContentSelection(base)).toMatchObject({
      source: 'provider',
      selection: { kind: 'only', tags: ['fr'] },
    });
    expect(resolveContentSelection({ ...base, searchLanguage: 'ko' })).toMatchObject({
      source: 'search',
      languages: [],
      noMatch: true,
      available: ['en', 'fr', 'ja'],
    });
  });

  it('keys query scopes by source and effective canonical tags', () => {
    expect(contentSelectionResolutionKey(undefined)).toBe('unresolved');
    expect(
      contentSelectionResolutionKey(
        resolveContentSelection({ app: { kind: 'all' }, declaredLanguages: ['en'] }),
      ),
    ).toBe('app:all');
    expect(
      contentSelectionResolutionKey(
        resolveContentSelection({
          app: { kind: 'only', tags: ['ja', 'fr', 'en'] },
          declaredLanguages: ['en', 'ja'],
        }),
      ),
    ).toBe('app:only:ja,en');
    expect(
      contentSelectionResolutionKey(
        resolveContentSelection({ app: { kind: 'only', tags: ['ko'] }, declaredLanguages: ['en'] }),
      ),
    ).toBe('app:nomatch:ko');
    expect(
      contentSelectionResolutionKey(
        resolveContentSelection({ app: { kind: 'all' }, searchLanguage: 'ja' }),
      ),
    ).toBe('search:only:ja');
  });

  it('never treats und as English or as all', () => {
    expect(
      resolveContentSelection({
        app: { kind: 'only', tags: ['en'] },
        declaredLanguages: ['und'],
      }).noMatch,
    ).toBe(true);
    expect(chapterLanguageAllowed(['und'], 'und')).toBe(true);
    expect(chapterLanguageAllowed(['en'], 'und')).toBe(false);
  });
});

describe('provider call selection', () => {
  it('narrows the effective selection to declared languages while keeping the resolution', () => {
    const call = resolveProviderCallSelection({
      app: { kind: 'only', tags: ['ja', 'fr', 'en'] },
      override: { kind: 'inherit' },
      declaredLanguages: ['en', 'ja'],
    });
    expect(call.contentSelection).toEqual({ kind: 'only', tags: ['ja', 'en'] });
    expect(call.resolution).toMatchObject({
      source: 'app',
      selection: { kind: 'only', tags: ['ja', 'fr', 'en'] },
      languages: ['ja', 'en'],
      noMatch: false,
      available: ['en', 'ja'],
    });
  });

  it('lets an explicit provider override choose all or its own list over the app choice', () => {
    const app = { kind: 'only', tags: ['en'] } as const;
    const all = resolveProviderCallSelection({
      app,
      override: { kind: 'all' },
      declaredLanguages: ['en', 'ja'],
    });
    expect(all.contentSelection).toEqual({ kind: 'all' });
    expect(all.resolution).toMatchObject({ source: 'provider', languages: undefined });

    const providerList = resolveProviderCallSelection({
      app,
      override: { kind: 'only', tags: ['ja'] },
      declaredLanguages: ['en', 'ja'],
    });
    expect(providerList.contentSelection).toEqual({ kind: 'only', tags: ['ja'] });
    expect(providerList.resolution.source).toBe('provider');
  });

  it('keeps the original choice on no-match and carries the typed refusal', () => {
    const call = resolveProviderCallSelection({
      app: { kind: 'all' },
      override: { kind: 'only', tags: ['ko'] },
      declaredLanguages: ['en', 'ja'],
    });
    expect(call.contentSelection).toEqual({ kind: 'only', tags: ['ko'] });
    expect(call.resolution).toMatchObject({
      source: 'provider',
      languages: [],
      noMatch: true,
      available: ['en', 'ja'],
    });
    const error = contentSelectionNoMatchError({
      providerId: 'prov',
      available: call.resolution.available,
    });
    expect(isContentSelectionNoMatch(error)).toBe(true);
    expect(error).toMatchObject({
      code: 'provider.content.no_match',
      retryable: false,
      details: { available: 'en,ja' },
    });
    expect(isContentSelectionNoMatch(new Error('other'))).toBe(false);
  });

  it('treats an empty declared list as unknown and keeps the explicit choice', () => {
    const call = resolveProviderCallSelection({
      app: { kind: 'only', tags: ['ko'] },
      declaredLanguages: [],
    });
    expect(call.contentSelection).toEqual({ kind: 'only', tags: ['ko'] });
    expect(call.resolution).toMatchObject({ languages: ['ko'], noMatch: false, available: [] });
  });
});

describe('chapter language matching', () => {
  it('mirrors the filter rule used by the chapter window', () => {
    expect(chapterLanguageAllowed(undefined, 'ja')).toBe(true);
    expect(chapterLanguageAllowed([], 'ja')).toBe(false);
    expect(chapterLanguageAllowed(['pt'], 'pt-BR')).toBe(true);
    expect(chapterLanguageAllowed(['pt-BR'], 'pt')).toBe(false);
    expect(chapterLanguageAllowed(['en'], 'ja')).toBe(false);
  });
});
