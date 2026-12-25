import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId, toProviderMappingId, type Chapter } from '@app/shared';
import {
  chapterRowCounter,
  chapterRows,
  firstChapterRow,
  summarizeOfflineRows,
} from './chapter-rows.js';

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

const download = (id: string, status: 'complete' | 'partial' | 'failed' | 'downloading') => ({
  chapterId: toChapterId(id),
  status,
  pageCount: 4,
  completedPages: 2,
  failedPages: 0,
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

  it('stays read when the languages shown no longer include the one it was read in', () => {
    const english = release('en-1', 1, { language: 'en' });
    const spanish = release('es-1', 1, { language: 'es' });
    const [row] = chapterRows([spanish], {
      savedChapters: [english, spanish],
      languages: ['es'],
      readStates: [started('en-1', true)],
    });
    expect(row).toMatchObject({ chapter: { id: 'es-1' }, isRead: true });
  });

  it.each([
    ['another language', { language: 'en' }],
    ['another release of the same language', { language: 'es' }],
  ])(
    'opens a release saved in %s rather than an unsaved one, never over a started one',
    (_, saved) => {
      const chapters = [release('a', 1, { language: 'es' }), release('b', 1, saved)];
      const input = { languages: ['es', 'en'], downloads: [download('b', 'complete')] };
      const [row] = chapterRows(chapters, input);
      expect(row?.chapter.id).toBe('b');
      const [begun] = chapterRows(chapters, { ...input, readStates: [started('a', false)] });
      expect(begun?.chapter.id).toBe('a');
      // Its saved copy still shows.
      expect(begun?.downloads.map(({ chapterId }) => chapterId)).toEqual(['b']);
      expect(begun?.key).toBe(row?.key);
    },
  );

  it('shows the download that says most: saved, then running, then stopped', () => {
    const chapters = ['a', 'b', 'c'].map((id) => release(id, 1, { language: 'en' }));
    const downloads = [
      download('a', 'failed'),
      download('b', 'downloading'),
      download('c', 'partial'),
    ];
    expect(chapterRows(chapters, { downloads })[0]?.downloads.map((entry) => entry.status)).toEqual(
      ['partial', 'downloading', 'failed'],
    );
  });

  it('counts offline and languages in rows, as the list does', () => {
    const chapters = [
      release('en-1', 1, { language: 'en', volume: '1' }),
      release('es-1', 1, { language: 'es' }),
      release('es-1b', 1, { language: 'es' }),
      release('es-2', 2, { language: 'es' }),
    ];
    const downloads = [
      download('en-1', 'complete'),
      download('es-1', 'complete'),
      download('es-2', 'failed'),
    ];
    expect(summarizeOfflineRows(chapterRows(chapters, { downloads }))).toEqual({
      state: 'partial',
      offlineChapters: 1,
      totalChapters: 2,
      failedChapters: 1,
    });
    const count = chapterRowCounter(chapters);
    expect([count(), count(['en']), count(['es'])]).toEqual([2, 1, 2]);
  });

  it('reaches the same place in another language when titles name no number', () => {
    const rows = chapterRows([
      release('en', 1, { title: 'The Door', language: 'en' }),
      release('es', 1, { title: 'La puerta', language: 'es' }),
    ]);
    expect(rows.map((row) => row.others.map(({ id }) => id))).toEqual([['es'], ['en']]);
  });

  it('keeps every release of one language in reach', () => {
    const [row] = chapterRows([
      release('a', 1, { language: 'en' }),
      release('b', 1, { language: 'en' }),
      release('c', 1, { language: 'fr' }),
      release('d', 1, { language: 'fr' }),
    ]);
    expect(row?.others.map(({ id }) => id)).toEqual(['c', 'd', 'b']);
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

  it('starts in the preferred language when untitled numbers keep translations on their own rows', () => {
    const languages = ['en'];
    const rows = chapterRows(
      [
        release('a', 1, { title: 'A porta', language: 'pt-BR' }),
        release('b', 1, { title: 'The Door', language: 'en' }),
        release('c', 2, { title: 'The Key', language: 'en' }),
      ],
      { languages },
    );
    expect(firstChapterRow(rows, languages)?.chapter.id).toBe('b');
  });
});
