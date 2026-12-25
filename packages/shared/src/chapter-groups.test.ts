import { describe, expect, it } from 'vitest';

import {
  chapterGroupKey,
  groupChapterReleases,
  selectNextChapter,
  selectPreviousChapter,
  type ChapterGroupEntry,
} from './chapter-groups.js';

function entry(
  id: string,
  index: number,
  options: Partial<ChapterGroupEntry> = {},
): ChapterGroupEntry & { readonly id: string } {
  return { id, index, ...options };
}

describe('chapter release grouping', () => {
  it('keys by mapping, volume, display number and language, keeping und explicit', () => {
    expect(
      chapterGroupKey({ providerMappingId: 'm1', volume: '2', index: 7, language: 'es' }),
    ).toBe('m1\u00002\u00007\u0000es');
    expect(chapterGroupKey({ index: 7 })).toBe('\u0000\u00007\u0000und');
    expect(chapterGroupKey({ index: 7, language: 'und' })).toBe('\u0000\u00007\u0000und');
    expect(chapterGroupKey({ index: 7, language: 'EN' })).toBe(
      chapterGroupKey({ index: 7, language: 'en' }),
    );
  });

  it('groups alternate releases without discarding rows or changing first-seen order', () => {
    const rows = [
      entry('b', 7, { providerMappingId: 'm1', volume: '1', language: 'en' }),
      entry('a', 7, { providerMappingId: 'm1', volume: '1', language: 'en' }),
      entry('es', 7, { providerMappingId: 'm1', volume: '1', language: 'es' }),
      entry('v2', 7, { providerMappingId: 'm1', volume: '2', language: 'en' }),
      entry('next', 8, { providerMappingId: 'm1', volume: '1', language: 'en' }),
    ];
    const groups = groupChapterReleases(rows);
    expect(groups.map((group) => group.releases.map((release) => release.id))).toEqual([
      ['b', 'a'],
      ['es'],
      ['v2'],
      ['next'],
    ]);
    expect(groups.map((group) => group.language)).toEqual(['en', 'es', 'en', 'en']);
    expect(groups.flatMap((group) => group.releases).map((row) => row.id)).toHaveLength(
      rows.length,
    );
  });
});

describe('reader next and previous preference', () => {
  const current = entry('cur', 2, { providerMappingId: 'm1', language: 'es' });

  it('prefers a same-language next chapter even when a nearer translation exists', () => {
    const chapters = [
      current,
      entry('en-3', 3, { providerMappingId: 'm1', language: 'en' }),
      entry('es-4', 4, { providerMappingId: 'm1', language: 'es' }),
      entry('en-5', 5, { providerMappingId: 'm1', language: 'en' }),
    ];
    expect(selectNextChapter(current, chapters)?.id).toBe('es-4');
  });

  it('falls back to the next distinct eligible number when no same-language chapter follows', () => {
    const chapters = [
      current,
      entry('en-3', 3, { providerMappingId: 'm1', language: 'en' }),
      entry('es-same', 2, { providerMappingId: 'm1', language: 'es' }),
    ];
    expect(selectNextChapter(current, chapters)?.id).toBe('en-3');
    // The same-number alternate release is never "next".
    expect(
      selectNextChapter(current, [
        current,
        entry('es-same', 2, { providerMappingId: 'm1', language: 'es' }),
      ]),
    ).toBeUndefined();
  });

  it('applies the eligibility filter for language-limited reading', () => {
    const chapters = [
      current,
      entry('en-3', 3, { providerMappingId: 'm1', language: 'en' }),
      entry('es-4', 4, { providerMappingId: 'm1', language: 'es' }),
    ];
    expect(
      selectNextChapter(current, chapters, {
        isEligible: (candidate) => candidate.language === 'es',
      })?.id,
    ).toBe('es-4');
    expect(
      selectNextChapter(current, chapters, {
        isEligible: (candidate) => candidate.language === 'en',
      })?.id,
    ).toBe('en-3');
  });

  it('opens the preferred language when the current one has no neighbour, never over a nearer number', () => {
    const chapters = [
      current,
      entry('a-pt', 3, { providerMappingId: 'm1', language: 'pt-BR' }),
      entry('b-en', 3, { providerMappingId: 'm1', language: 'en-GB' }),
      entry('c-pt', 1, { providerMappingId: 'm1', language: 'pt-BR' }),
      entry('d-en', 0, { providerMappingId: 'm1', language: 'en' }),
    ];
    const options = { languageOrder: ['en'] };
    expect(selectNextChapter(current, chapters, options)?.id).toBe('b-en');
    expect(selectPreviousChapter(current, chapters, options)?.id).toBe('c-pt');
  });

  it('uses the same preference going backwards and prefers the same mapping', () => {
    const chapters = [
      entry('other-1', 1, { providerMappingId: 'm2', language: 'es' }),
      entry('same-1', 1, { providerMappingId: 'm1', language: 'es' }),
      current,
      entry('en-0', 0, { providerMappingId: 'm1', language: 'en' }),
    ];
    expect(selectPreviousChapter(current, chapters)?.id).toBe('same-1');
  });
});
