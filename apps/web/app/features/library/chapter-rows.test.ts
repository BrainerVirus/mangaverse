import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId, toProviderMappingId, type Chapter } from '@app/shared';
import { chapterRows, chapterTitleParts, firstChapterRow } from './chapter-rows.js';

const MANGA_ID = toMangaId('manga-1');

function release(id: string, index: number, extra: Partial<Chapter> = {}): Chapter {
  return {
    id: toChapterId(id),
    mangaId: MANGA_ID,
    providerMappingId: toProviderMappingId('map-1'),
    title: `Chapter ${index}`,
    index,
    pages: [],
    ...extra,
  };
}

const started = (id: string, completed: boolean) => ({
  chapterId: toChapterId(id),
  mangaId: MANGA_ID,
  progress: { readPercent: 10, lastPageIndex: 1, completed },
});

describe('chapterTitleParts', () => {
  it.each([
    ['Chapter 12', { number: '12' }],
    ['Ch. 10.5 - The Door', { number: '10.5', name: 'The Door' }],
    ['Vol. 2 Ch. 12: The Door', { number: '12', name: 'The Door' }],
    ['Capítulo 7: La puerta', { number: '7', name: 'La puerta' }],
    ['Chapter 5 - Chapter 5', { number: '5' }],
    ['Oneshot', { name: 'Oneshot' }],
    ['Chapter 1-2', { name: 'Chapter 1-2' }],
    ['Chapters of a life', { name: 'Chapters of a life' }],
  ])('reads %j', (title, parts) => {
    expect(chapterTitleParts(title)).toEqual(parts);
  });
});

describe('chapterRows', () => {
  it('merges the languages of a number and opens the first chosen one', () => {
    const chapters = [
      release('en-1', 1, { language: 'en', volume: '1' }),
      release('es-1', 1, { language: 'es' }),
    ];
    const [row, ...rest] = chapterRows(chapters, { languages: ['es', 'en'] });
    expect(rest).toEqual([]);
    expect(row?.chapter.id).toBe('es-1');
    expect(row?.languages).toEqual(['es', 'en']);
    expect(row?.others.map(({ id }) => id)).toEqual(['en-1']);
  });

  it('stays on the release the reader started, and is read once any release is', () => {
    const chapters = [
      release('en-1', 1, { language: 'en' }),
      release('es-1', 1, { language: 'es' }),
    ];
    const [row] = chapterRows(chapters, {
      languages: ['es', 'en'],
      readStates: [started('en-1', true)],
    });
    expect(row).toMatchObject({ chapter: { id: 'en-1' }, isRead: true });
    expect(chapterRows(chapters, { readStates: [started('en-1', false)] })[0]?.isRead).toBe(false);
  });

  it('keeps every release of one language in reach', () => {
    const [row] = chapterRows([
      release('a', 1, { language: 'en' }),
      release('b', 1, { language: 'en' }),
    ]);
    expect(row?.others.map(({ id }) => id)).toEqual(['b']);
  });

  it('never merges chapters that only share a place: no number, or numbers restarting per volume', () => {
    expect(chapterRows([release('one', 1), release('extra', 1, { title: 'Extra' })])).toHaveLength(
      2,
    );
    expect(
      chapterRows([
        release('v1', 1, { language: 'en', volume: '1' }),
        release('v2', 1, { language: 'en', volume: '2' }),
      ]),
    ).toHaveLength(2);
  });

  it('starts at the lowest number, whatever the order of the list', () => {
    expect(firstChapterRow(chapterRows([release('b', 2), release('a', 1)]))?.chapter.id).toBe('a');
    expect(firstChapterRow([])).toBeUndefined();
  });
});
