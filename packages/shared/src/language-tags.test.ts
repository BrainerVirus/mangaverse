import { describe, expect, it } from 'vitest';

import {
  contentLanguageAllowed,
  contentLanguageMatches,
  isLanguageTag,
  languageRank,
  MAX_CONTENT_LANGUAGES,
  normalizeChapterLanguage,
  normalizeContentLanguages,
  normalizeLanguageTag,
  releaseLanguageOrder,
  resolveChapterLanguage,
  singleDeclaredLanguage,
  UNKNOWN_LANGUAGE_TAG,
} from './language-tags.js';

describe('normalizeLanguageTag', () => {
  it('Given common codes, When canonicalized, Then the canonical case and order is returned', () => {
    expect(normalizeLanguageTag('en')).toBe('en');
    expect(normalizeLanguageTag('EN')).toBe('en');
    expect(normalizeLanguageTag('pt-br')).toBe('pt-BR');
    expect(normalizeLanguageTag('zh-hans')).toBe('zh-Hans');
    expect(normalizeLanguageTag('zh-Hant')).toBe('zh-Hant');
    expect(normalizeLanguageTag('es-419')).toBe('es-419');
    expect(normalizeLanguageTag('sr-latn-rs')).toBe('sr-Latn-RS');
  });

  it('Given a provider alias, When canonicalized, Then the alias wins before parsing', () => {
    // `es-la` reads as Spanish (Laos); the source means Latin American Spanish.
    expect(normalizeLanguageTag('es-la', { 'es-la': 'es-419' })).toBe('es-419');
    expect(normalizeLanguageTag('ES-LA', { 'es-la': 'es-419' })).toBe('es-419');
  });

  it('Given unknown spellings, When canonicalized, Then they become the explicit sentinel', () => {
    expect(normalizeLanguageTag('unknown')).toBe(UNKNOWN_LANGUAGE_TAG);
    expect(normalizeLanguageTag('und')).toBe(UNKNOWN_LANGUAGE_TAG);
    expect(normalizeChapterLanguage(undefined)).toBe(UNKNOWN_LANGUAGE_TAG);
    expect(normalizeChapterLanguage('')).toBe(UNKNOWN_LANGUAGE_TAG);
  });

  it('Given malformed input, When canonicalized, Then nothing is guessed', () => {
    for (const bad of [
      '',
      '   ',
      'e',
      'en_US',
      'en--US',
      '<script>',
      'x'.repeat(40),
      'Spanish',
      'en-US-u-ca-gregory',
      'en-x-private',
      'en-Latn-US-US-US',
      7,
      null,
    ]) {
      expect(normalizeLanguageTag(bad)).toBeUndefined();
    }
  });

  it('Given a canonical tag, When checked, Then only its own spelling passes', () => {
    expect(isLanguageTag('pt-BR')).toBe(true);
    expect(isLanguageTag('und')).toBe(true);
    expect(isLanguageTag('pt-br')).toBe(false);
    expect(isLanguageTag('not a tag')).toBe(false);
  });
});

describe('normalizeContentLanguages', () => {
  it('Given a priority list, When normalized, Then order is kept and duplicates drop', () => {
    expect(normalizeContentLanguages(['pt-br', 'en', 'PT-BR', 'en', 'bad tag'])).toEqual([
      'pt-BR',
      'en',
    ]);
  });

  it('Given more entries than the bound, When normalized, Then only the first are kept', () => {
    const bases = [
      'en',
      'fr',
      'de',
      'it',
      'es',
      'pt',
      'ja',
      'ko',
      'zh',
      'ru',
      'ar',
      'nl',
      'pl',
      'tr',
      'sv',
      'da',
      'fi',
      'no',
      'cs',
      'el',
      'he',
      'hi',
      'th',
      'vi',
      'id',
      'ms',
      'uk',
      'ro',
      'hu',
      'bg',
      'sk',
      'hr',
      'sl',
      'et',
      'lv',
      'lt',
      'is',
      'ga',
      'mt',
      'cy',
    ];
    expect(bases).toHaveLength(MAX_CONTENT_LANGUAGES + 8);
    expect(normalizeContentLanguages(bases)).toHaveLength(MAX_CONTENT_LANGUAGES);
  });
});

describe('content language matching', () => {
  it('Given a base-language filter, When matching variants, Then regional and script tags match', () => {
    expect(contentLanguageMatches('pt', 'pt-BR')).toBe(true);
    expect(contentLanguageMatches('zh', 'zh-Hant')).toBe(true);
    expect(contentLanguageMatches('pt-BR', 'pt-PT')).toBe(false);
    expect(contentLanguageMatches('zh-Hans', 'zh-Hant')).toBe(false);
  });

  it('Given the unknown sentinel, When matching anything else, Then it never matches', () => {
    expect(contentLanguageMatches('en', UNKNOWN_LANGUAGE_TAG)).toBe(false);
    expect(contentLanguageMatches(UNKNOWN_LANGUAGE_TAG, 'en')).toBe(false);
    expect(contentLanguageMatches(UNKNOWN_LANGUAGE_TAG, UNKNOWN_LANGUAGE_TAG)).toBe(true);
  });

  it('Given a filter list, When checking a candidate, Then any allowed tag passes', () => {
    expect(contentLanguageAllowed(['fr', 'pt'], 'pt-BR')).toBe(true);
    expect(contentLanguageAllowed(['fr', 'pt'], 'en')).toBe(false);
  });
});

describe('releaseLanguageOrder', () => {
  it('Given every language showing, Then the app language leads, English follows', () => {
    expect(releaseLanguageOrder(undefined, 'en')).toEqual(['en']);
    expect(releaseLanguageOrder(undefined, 'pt-BR')).toEqual(['pt-BR', 'pt', 'en']);
  });

  it('Given chosen languages, Then their own order stands', () => {
    expect(releaseLanguageOrder(['ja', 'es'], 'en')).toEqual(['ja', 'es']);
  });

  it('ranks the exact tag, then its base, and unlisted languages last', () => {
    const order = releaseLanguageOrder(undefined, 'pt-BR');
    const ranked = ['fr', 'en-GB', 'und', 'pt-PT', 'pt-BR'].map((tag) => languageRank(tag, order));
    expect(ranked).toEqual([3, 2, 3, 1, 0]);
  });
});

describe('singleDeclaredLanguage', () => {
  it('returns the canonical tag only when exactly one non-unknown language is declared', () => {
    expect(singleDeclaredLanguage(['en'])).toBe('en');
    expect(singleDeclaredLanguage(['es'])).toBe('es');
    expect(singleDeclaredLanguage(['EN', 'en'])).toBe('en');
    expect(singleDeclaredLanguage(['pt-br'])).toBe('pt-BR');
    expect(singleDeclaredLanguage(['en', 'es'])).toBeUndefined();
    expect(singleDeclaredLanguage(['en', 'und'])).toBeUndefined();
    expect(singleDeclaredLanguage(['und'])).toBeUndefined();
    expect(singleDeclaredLanguage([])).toBeUndefined();
    expect(singleDeclaredLanguage(undefined)).toBeUndefined();
    expect(singleDeclaredLanguage(['not a tag'])).toBeUndefined();
  });
});

describe('resolveChapterLanguage', () => {
  it('inherits the single declared language when chapter language is missing or unknown', () => {
    expect(resolveChapterLanguage(undefined, { declaredLanguages: ['en'] })).toBe('en');
    expect(resolveChapterLanguage('', { declaredLanguages: ['es'] })).toBe('es');
    expect(resolveChapterLanguage('und', { declaredLanguages: ['en'] })).toBe('en');
    expect(resolveChapterLanguage('unknown', { declaredLanguages: ['pt-br'] })).toBe('pt-BR');
  });

  it('preserves an explicit canonical chapter language over the single-language fallback', () => {
    expect(resolveChapterLanguage('es', { declaredLanguages: ['en'] })).toBe('es');
    expect(
      resolveChapterLanguage('es-la', {
        aliases: { 'es-la': 'es-419' },
        declaredLanguages: ['en'],
      }),
    ).toBe('es-419');
  });

  it('keeps unknown for multi-language or undeclared sources', () => {
    expect(resolveChapterLanguage(undefined, { declaredLanguages: ['en', 'es'] })).toBe('und');
    expect(resolveChapterLanguage('und', { declaredLanguages: ['en', 'es'] })).toBe('und');
    expect(resolveChapterLanguage(undefined, { declaredLanguages: ['und'] })).toBe('und');
    expect(resolveChapterLanguage(undefined, { declaredLanguages: [] })).toBe('und');
    expect(resolveChapterLanguage(undefined)).toBe('und');
  });
});
