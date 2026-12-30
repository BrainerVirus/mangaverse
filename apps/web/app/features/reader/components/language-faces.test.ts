import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId, type Chapter, type ContentSelection } from '@app/shared';
import { chaptersOfLanguage, closestChapter, readerLanguageFaces } from './language-faces.js';

const chapter = (language: string, index: number): Chapter => ({
  id: toChapterId(`${language}-${index}`),
  mangaId: toMangaId('manga-faces'),
  title: `${language} ${index}`,
  index,
  language,
  pages: [],
});

const only = (...tags: string[]): ContentSelection => ({ kind: 'only', tags });
const all: ContentSelection = { kind: 'all' };

function faces(input: Partial<Parameters<typeof readerLanguageFaces>[0]>) {
  return readerLanguageFaces({
    saved: [chapter('es', 1), chapter('en', 1), chapter('fr', 1)],
    offered: [],
    settings: only('es', 'en'),
    title: undefined,
    open: 'es',
    appLocale: 'en',
    ...input,
  });
}

describe('readerLanguageFaces', () => {
  it('lists the settings languages the title has, in the settings order', () => {
    expect(faces({})).toEqual(['es', 'en']);
    expect(faces({ settings: only('en', 'es') })).toEqual(['en', 'es']);
    expect(faces({ settings: only('es', 'de') })).toEqual(['es']);
  });

  it('keeps the same order whichever chapter is open', () => {
    expect(faces({ open: 'en' })).toEqual(faces({ open: 'es' }));
  });

  it('adds a settings language the source offers but none is saved of', () => {
    const saved = [chapter('es', 1)];
    expect(faces({ saved })).toEqual(['es']);
    expect(faces({ saved, offered: ['en', 'ja'] })).toEqual(['es', 'en']);
  });

  it('counts a variant under its base language', () => {
    expect(faces({ saved: [chapter('es-419', 1), chapter('en', 1)], open: 'es-419' })).toEqual([
      'es-419',
      'en',
    ]);
  });

  it('always has the open chapter language and the title choice, after the settings ones', () => {
    expect(faces({ open: 'fr' })).toEqual(['es', 'en', 'fr']);
    expect(faces({ settings: only('es'), title: only('fr') })).toEqual(['es', 'fr']);
    expect(faces({ saved: [chapter('es', 1)], offered: ['ja'], title: only('ja') })).toEqual([
      'es',
      'ja',
    ]);
  });

  it('leaves out a title language the title does not have at this source', () => {
    expect(faces({ title: only('de') })).toEqual(['es', 'en']);
  });

  it('has every saved language, and no merely offered one, when all are chosen', () => {
    expect(faces({ settings: all, offered: ['ja'] })).toEqual(['en', 'es', 'fr']);
    expect(faces({ settings: all, appLocale: 'fr' })).toEqual(['fr', 'en', 'es']);
    expect(faces({ settings: only('es'), title: all, offered: ['ja'] })).toEqual([
      'es',
      'en',
      'fr',
    ]);
  });
});

describe('opening a language at the chapter being read', () => {
  const list = chaptersOfLanguage(
    [chapter('en', 14), chapter('en', 11), chapter('es', 12), chapter('en', 13)],
    'en',
  );

  it('keeps only that language, in reading order', () => {
    expect(list.map((item) => item.index)).toEqual([11, 13, 14]);
  });

  it('takes the same number, else the closest, the earlier of two as close', () => {
    expect(closestChapter(list, 13)?.index).toBe(13);
    expect(closestChapter(list, 12)?.index).toBe(11);
    expect(closestChapter(list, 99)?.index).toBe(14);
    expect(closestChapter([], 3)).toBeUndefined();
  });
});
