import { toChapterId, toMangaId, type Chapter, type ChapterReadState } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { hasFinalChapter, minutesLeft, releasePace } from './title-facts.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const mangaId = toMangaId('manga-1');

function chapterOut(index: number, daysAgo: number | undefined, language = 'en'): Chapter {
  return {
    id: toChapterId(`${language}-${index}-${daysAgo}`),
    mangaId,
    title: `Chapter ${index}`,
    index,
    language,
    pages: [],
    ...(daysAgo === undefined
      ? {}
      : { publishedAt: new Date(NOW - daysAgo * 24 * 60 * 60 * 1000).toISOString() }),
  };
}

function finishedAt(minutes: number): ChapterReadState {
  return {
    chapterId: toChapterId(`c-${minutes}`),
    mangaId,
    progress: {
      readPercent: 100,
      lastPageIndex: 19,
      completed: true,
      updatedAt: new Date(NOW + minutes * 60 * 1000).toISOString(),
    },
  };
}

describe('releasePace', () => {
  it('reads a weekly title through one late week and a second language', () => {
    const weekly = [2, 9, 16, 30, 37].map((daysAgo, index) => chapterOut(50 - index, daysAgo));
    // The same chapters in Spanish a day later are not chapters of their own.
    const spanish = [1, 8, 15].map((daysAgo, index) => chapterOut(50 - index, daysAgo, 'es'));
    expect(releasePace([...spanish, ...weekly], NOW)).toBe(7);
  });

  it('says nothing without dates, with few of them, or when the source got every chapter at once', () => {
    expect(
      releasePace(
        [1, 2, 3, 4, 5].map((n) => chapterOut(n, undefined)),
        NOW,
      ),
    ).toBeUndefined();
    expect(releasePace([chapterOut(1, 9), chapterOut(2, 2)], NOW)).toBeUndefined();
    expect(
      releasePace(
        [1, 2, 3, 4, 5].map((n) => chapterOut(n, 3)),
        NOW,
      ),
    ).toBeUndefined();
  });

  it('says nothing once the next chapter is long overdue', () => {
    const stopped = [60, 67, 74, 81, 88].map((daysAgo, index) => chapterOut(50 - index, daysAgo));
    expect(releasePace(stopped, NOW)).toBeUndefined();
  });
});

describe('hasFinalChapter', () => {
  it('is true only when the source holds the last chapter', () => {
    const held = [chapterOut(87, 9), chapterOut(88, 2)];
    expect(hasFinalChapter('88', held)).toBe(true);
    expect(hasFinalChapter('90', held)).toBe(false);
    expect(hasFinalChapter(undefined, held)).toBe(false);
  });
});

describe('minutesLeft', () => {
  it('uses the time between chapters of one sitting, not the pauses or a bulk mark', () => {
    const sitting = [0, 6, 14, 20, 20.1, 20.2, 3000, 3008].map(finishedAt);
    expect(minutesLeft(10, sitting)).toBe(70);
  });

  it('says nothing for a reader with too little history, or with nothing left', () => {
    expect(minutesLeft(10, [0, 6].map(finishedAt))).toBeUndefined();
    expect(minutesLeft(0, [0, 6, 14, 20].map(finishedAt))).toBeUndefined();
    expect(minutesLeft(10, undefined)).toBeUndefined();
  });
});
