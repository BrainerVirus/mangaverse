// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getReaderSettings, getTitleReaderSettingsLayers } from '@/data/settings-repository';
import { createSqlJsHarness } from '@/data/testing';
import { writeReaderSettings } from './change-reader-settings.js';

describe('Reader settings in the browser DB', () => {
  it('Given two titles and a global default, an edit and reset affect only the requested title', async () => {
    const { db } = await createSqlJsHarness();
    await writeReaderSettings(db, { scope: 'global', patch: { verticalGapPx: 12 } });
    await writeReaderSettings(db, {
      scope: 'title',
      mangaId: 'manga-1',
      patch: { readingMode: 'rtl', spreadOffset: 1 },
    });
    await writeReaderSettings(db, {
      scope: 'title',
      mangaId: 'manga-2',
      patch: { fitMode: 'width' },
    });
    await writeReaderSettings(db, {
      scope: 'title',
      mangaId: 'manga-1',
      patch: { readingMode: 'ltr' },
    });
    expect((await getTitleReaderSettingsLayers(db, 'manga-1')).overrides).toEqual({
      readingMode: 'ltr',
      spreadOffset: 1,
    });

    await writeReaderSettings(db, { scope: 'title', mangaId: 'manga-1', patch: null });
    expect((await getTitleReaderSettingsLayers(db, 'manga-1')).overrides).toEqual({});
    expect((await getTitleReaderSettingsLayers(db, 'manga-2')).overrides).toEqual({
      fitMode: 'width',
    });
    expect((await getReaderSettings(db)).verticalGapPx).toBe(12);
  });

  it('Given an out-of-range setting or a title-only key in a global patch, the whole write fails', async () => {
    const { db } = await createSqlJsHarness();
    const before = await getReaderSettings(db);
    await expect(
      writeReaderSettings(db, { scope: 'global', patch: { verticalGapPx: 18, preloadAhead: 20 } }),
    ).rejects.toThrow('preloadAhead must be between 0 and 10.');
    await expect(
      writeReaderSettings(db, { scope: 'global', patch: { spreadOffset: 1 } }),
    ).rejects.toThrow('Spread offset is a title setting.');
    expect(await getReaderSettings(db)).toEqual(before);
  });
});
