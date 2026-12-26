import { describe, expect, it } from 'vitest';
import {
  resolveContentSelection,
  toChapterId,
  toChapterPageId,
  toExtensionInstallId,
  toProviderId,
} from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { backfillSingleLanguageChapters } from '../single-language-chapters.js';
import {
  getChapter,
  getChapterPageLocator,
  getChapterProviderMappingId,
  getChapterRows,
  listChapterHeadersForMapping,
  listChaptersForManga,
  listChapterWindow,
  replaceChapterPageLocators,
  updateChapterPageDimensions,
  upsertChapterMetadata,
  upsertChaptersBatch,
  upsertChapterWithPages,
} from './chapters.js';
import { upsertInstalledExtension } from './extensions.js';
import { createMangaIdentityWithInitialMapping } from './identities.js';
import { listChapterReadStatesForManga, upsertChapterReadState } from './read-state.js';

async function seed() {
  const { db, raw } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Page shape fixture',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'page-shape',
  });
  if (!created.ok) throw new Error(created.error.message);
  const { mangaId, mappingId } = created.value;
  const ids = [toChapterId('ch-1'), toChapterId('ch-2')];
  for (const [index, chapterId] of ids.entries()) {
    await upsertChapterWithPages(db, {
      chapterId,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-a',
      title: `Chapter ${index + 1}`,
      index: index + 1,
      pages: [0, 1].map((pageIndex) => ({
        id: toChapterPageId(`${chapterId}-${pageIndex}`),
        index: pageIndex,
        image: {
          url: `https://example.com/${chapterId}/${pageIndex}.png`,
          bytes: 1234,
          mimeType: 'image/png',
        },
      })),
    });
  }
  return { db, raw, ids };
}

describe('updateChapterPageDimensions', () => {
  it('Given decoded page sizes, When stored, Then only that chapter and page change, and only width and height', async () => {
    const { db, raw, ids } = await seed();
    const result = await updateChapterPageDimensions(db, ids[0]!, [
      { pageIndex: 1, width: 800, height: 6000 },
    ]);
    expect(result).toEqual({ ok: true, value: 1 });

    const chapter = await getChapter(db, ids[0]!);
    expect(chapter?.pages[1]?.image).toEqual({
      url: 'https://example.com/ch-1/1.png',
      width: 800,
      height: 6000,
      bytes: 1234,
      mimeType: 'image/png',
    });
    expect(chapter?.pages[0]?.image.width).toBeUndefined();
    const other = await getChapter(db, ids[1]!);
    expect(other?.pages.every((page) => page.image.width === undefined)).toBe(true);
    raw.close();
  });

  it('Given an index the chapter does not have, When stored, Then it is ignored and the rest still lands', async () => {
    const { db, raw, ids } = await seed();
    const result = await updateChapterPageDimensions(db, ids[0]!, [
      { pageIndex: 0, width: 800, height: 1200 },
      { pageIndex: 9, width: 800, height: 1200 },
    ]);
    expect(result).toEqual({ ok: true, value: 1 });
    raw.close();
  });

  it('Given sizes that already match, When stored again, Then no row changes', async () => {
    const { db, raw, ids } = await seed();
    const sizes = [{ pageIndex: 0, width: 800, height: 6000 }];
    expect(await updateChapterPageDimensions(db, ids[0]!, sizes)).toEqual({ ok: true, value: 1 });
    expect(await updateChapterPageDimensions(db, ids[0]!, sizes)).toEqual({ ok: true, value: 0 });
    raw.close();
  });

  it('Given a non-positive or fractional size, When stored, Then the whole call is refused', async () => {
    const { db, raw, ids } = await seed();
    for (const bad of [
      { pageIndex: 0, width: 0, height: 6000 },
      { pageIndex: 0, width: 800, height: -1 },
      { pageIndex: 0, width: 800.5, height: 6000 },
      { pageIndex: -1, width: 800, height: 6000 },
    ]) {
      // In process the repository returns an error; over the data host the
      // input schema rejects the call first. Either way nothing is written.
      const refused = await updateChapterPageDimensions(db, ids[0]!, [
        { pageIndex: 1, width: 800, height: 1200 },
        bad,
      ]).then(
        (result) => !result.ok,
        () => true,
      );
      expect(refused).toBe(true);
    }
    const chapter = await getChapter(db, ids[0]!);
    expect(chapter?.pages.every((page) => page.image.width === undefined)).toBe(true);
    raw.close();
  });
});

describe('listChapterWindow', () => {
  it('Given the seeded chapters, When windowing, Then pages come back in index order', async () => {
    const { db, raw, ids } = await seed();
    const all = await listChapterWindow(db, {
      mangaId: (await getChapter(db, ids[0]!))!.mangaId,
      limit: 10,
    });
    expect(all.map((row) => row.id)).toEqual(ids);
    expect(all.map((row) => row.index)).toEqual([1, 2]);
    // No volume or publication date was stored, so neither is invented.
    expect(all[0]).not.toHaveProperty('volume');
    expect(all[0]).not.toHaveProperty('publishedAt');

    const firstOnly = await listChapterWindow(db, {
      mangaId: all[0]!.mangaId,
      limit: 1,
    });
    expect(firstOnly.map((row) => row.id)).toEqual([ids[0]]);

    const afterFirst = await listChapterWindow(db, {
      mangaId: all[0]!.mangaId,
      limit: 10,
      afterIndex: 1,
    });
    expect(afterFirst.map((row) => row.id)).toEqual([ids[1]]);

    const exactSecond = await listChapterWindow(db, {
      mangaId: all[0]!.mangaId,
      limit: 10,
      exactIndex: 2,
    });
    expect(exactSecond.map((row) => row.id)).toEqual([ids[1]]);

    // Both bounds together narrow to the intersection.
    const none = await listChapterWindow(db, {
      mangaId: all[0]!.mangaId,
      limit: 10,
      afterIndex: 2,
      exactIndex: 2,
    });
    expect(none).toEqual([]);
    raw.close();
  });

  it('refuses a window limit outside the bounded range', async () => {
    const { db, raw, ids } = await seed();
    const mangaId = (await getChapter(db, ids[0]!))!.mangaId;
    for (const limit of [0, -1, 1.5, 501]) {
      // In process this is the repository's RangeError; over the data host the input
      // schema refuses it first. Either way the window is refused.
      const error = await listChapterWindow(db, { mangaId, limit }).then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).not.toBeNull();
    }
    raw.close();
  });
});

describe('getChapterRows', () => {
  it('returns rows for the ids it knows and silently skips the rest', async () => {
    const { db, raw, ids } = await seed();
    const rows = await getChapterRows(db, [ids[1]!, toChapterId('missing'), ids[0]!]);
    expect(rows.map((row) => row.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(
      [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(rows.find((row) => row.id === ids[0])?.title).toBe('Chapter 1');
    expect(await getChapterRows(db, [])).toEqual([]);
    raw.close();
  });
});

describe('chapter release identity', () => {
  async function seedMapping() {
    const harness = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(harness.db, {
      canonicalTitle: 'Identity fixture',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-identity'),
      providerMangaId: 'identity-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    return { ...harness, ...created.value };
  }

  it('Given two translations at one number, When stored, Then both rows exist with their languages', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    const first = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-en',
      releaseId: 'rel-en',
      language: 'en',
      title: 'Seven',
      index: 7,
      pages: [],
    });
    const second = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-es',
      releaseId: 'rel-es',
      language: 'es-419',
      title: 'Siete',
      index: 7,
      pages: [],
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value).not.toBe(second.value);

    const rows = await listChapterWindow(db, { mangaId, limit: 10 });
    expect(new Set(rows.map((row) => row.releaseId))).toEqual(new Set(['rel-en', 'rel-es']));
    expect(new Set(rows.map((row) => row.language))).toEqual(new Set(['en', 'es-419']));
    raw.close();
  });

  it('Given a reordered and retitled release, When stored again, Then the local id and its progress survive', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    const first = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-1',
      releaseId: 'rel-stable',
      language: 'en',
      title: 'Original',
      index: 1,
      pages: [
        {
          id: toChapterPageId('page-1'),
          index: 0,
          image: { url: 'https://example.com/1.png' },
        },
      ],
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await upsertChapterReadState(db, {
      chapterId: first.value,
      mangaId,
      providerMappingId: mappingId,
      progress: { readPercent: 0.5, lastPageIndex: 0, completed: false },
    });

    const again = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-1b',
      releaseId: 'rel-stable',
      language: 'en',
      title: 'Renamed',
      index: 9,
      pages: [],
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value).toBe(first.value);

    const rows = await listChapterWindow(db, { mangaId, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.value, index: 9, title: 'Renamed' });
    const chapter = await getChapter(db, first.value);
    expect(chapter?.providerChapterId).toBe('raw-1b');
    expect(chapter?.releaseId).toBe('rel-stable');
    const states = await listChapterReadStatesForManga(db, mangaId);
    expect(states.find((state) => state.chapterId === first.value)?.progress.readPercent).toBe(0.5);
    raw.close();
  });

  it('Given an unresolved legacy row, When its release arrives, Then the row is adopted, not duplicated', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    const legacy = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      title: 'Legacy',
      index: 3,
    });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    const resolved = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-3',
      releaseId: 'rel-3',
      language: 'pt-br',
      title: 'Legacy renamed',
      index: 3,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.value).toEqual({ chapterId: legacy.value.chapterId, created: false });
    const rows = await listChapterWindow(db, { mangaId, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: legacy.value.chapterId,
      releaseId: 'rel-3',
      language: 'pt-BR',
    });
    raw.close();
  });

  it('Given a raw-id row without a release (v4 restore or pre-S8 write), When its release arrives, Then that row is adopted, even renumbered', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    // What a restored v4 backup or a pre-S8 binary after a rollback leaves behind.
    raw.run(
      `INSERT INTO chapters (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index)
       VALUES ('legacy-raw', ?, ?, 'prov-identity', 'raw-7', 'Old 7', 7)`,
      [mangaId, mappingId],
    );
    await upsertChapterReadState(db, {
      chapterId: toChapterId('legacy-raw'),
      mangaId,
      providerMappingId: mappingId,
      progress: { readPercent: 0.4, lastPageIndex: 2, completed: false },
    });

    const resolved = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-7',
      language: 'en',
      title: 'Chapter 7.5',
      index: 8,
    });
    expect(resolved.ok && resolved.value).toEqual({ chapterId: 'legacy-raw', created: false });
    const rows = await listChapterWindow(db, { mangaId, limit: 10 });
    expect(rows.map((row) => [row.id, row.releaseId, row.index, row.language])).toEqual([
      ['legacy-raw', 'raw-7', 8, 'en'],
    ]);
    const states = await listChapterReadStatesForManga(db, mangaId);
    expect(states.map((state) => state.chapterId)).toEqual(['legacy-raw']);
    raw.close();
  });

  it('Given two raw-id rows without a release for one id, When that release arrives, Then neither is guessed', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    raw.run(
      `INSERT INTO chapters (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index)
       VALUES ('dup-a', ?, ?, 'prov-identity', 'raw-9', 'A', 9),
              ('dup-b', ?, ?, 'prov-identity', 'raw-9', 'B', 10)`,
      [mangaId, mappingId, mangaId, mappingId],
    );
    const result = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-9',
      title: 'Nine',
      index: 11,
    });
    expect(result.ok && result.value.created).toBe(true);
    const ids = raw.exec('SELECT id FROM chapters WHERE release_id IS NULL ORDER BY id')[0]?.values;
    expect(ids).toEqual([['dup-a'], ['dup-b']]);
    raw.close();
  });

  it('Given several releases at one number, When an input has no release, Then it is refused instead of guessed', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    for (const releaseId of ['rel-a', 'rel-b']) {
      await upsertChapterMetadata(db, {
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: releaseId,
        releaseId,
        title: releaseId,
        index: 4,
      });
    }
    const refused = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      title: 'No identity',
      index: 4,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('db.chapters.ambiguous_index');
    raw.close();
  });

  it('Given a resolved row, When another release claims its local id, Then it is refused', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    const first = await upsertChapterMetadata(db, {
      chapterId: toChapterId('app-ch-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-a',
      releaseId: 'rel-a',
      title: 'A',
      index: 1,
    });
    expect(first.ok).toBe(true);
    const conflict = await upsertChapterMetadata(db, {
      chapterId: toChapterId('app-ch-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'raw-b',
      releaseId: 'rel-b',
      title: 'B',
      index: 2,
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) return;
    expect(conflict.error.code).toBe('db.chapters.release_conflict');
    raw.close();
  });

  it('Given equal numbers, When one-row windows walk the cursor, Then every release appears once', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    for (const [releaseId, language] of [
      ['rel-a', 'en'],
      ['rel-b', 'es'],
      ['rel-c', 'en'],
    ] as const) {
      await upsertChapterMetadata(db, {
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: releaseId,
        releaseId,
        language,
        title: releaseId,
        index: 5,
      });
    }
    await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'rel-d',
      releaseId: 'rel-d',
      language: 'es',
      title: 'rel-d',
      index: 6,
    });

    const seen: string[] = [];
    let afterIndex: number | undefined;
    let afterId = undefined as ReturnType<typeof toChapterId> | undefined;
    for (let step = 0; step < 10; step += 1) {
      const rows = await listChapterWindow(db, {
        mangaId,
        limit: 1,
        ...(afterIndex === undefined ? {} : { afterIndex }),
        ...(afterId === undefined ? {} : { afterId }),
      });
      const row = rows[0];
      if (row === undefined) break;
      seen.push(row.releaseId ?? row.id);
      afterIndex = row.index;
      afterId = row.id;
    }
    expect(new Set(seen)).toEqual(new Set(['rel-a', 'rel-b', 'rel-c', 'rel-d']));
    expect(new Set(seen).size).toBe(seen.length);

    const spanish = await listChapterWindow(db, { mangaId, limit: 10, languages: ['es'] });
    expect(new Set(spanish.map((row) => row.releaseId))).toEqual(new Set(['rel-b', 'rel-d']));
    expect(await listChapterWindow(db, { mangaId, limit: 10, languages: [] })).toEqual([]);

    await expect(
      listChapterWindow(db, { mangaId, limit: 1, afterId: toChapterId('rel-a') }),
    ).rejects.toThrow(/cursor id/);
    raw.close();
  });

  it('Given reorder, insert and delete between windows, When the tuple cursor continues, Then no held or deleted row is repeated', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    const seedRows = [
      ['ch-a', 1],
      ['ch-b', 1],
      ['ch-c', 1],
      ['ch-d', 2],
      ['ch-e', 3],
    ] as const;
    for (const [chapterId, index] of seedRows) {
      await upsertChapterMetadata(db, {
        chapterId: toChapterId(chapterId),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: chapterId,
        releaseId: chapterId,
        language: 'en',
        title: chapterId,
        index,
      });
    }
    const first = await listChapterWindow(db, { mangaId, limit: 2 });
    expect(first.map((row) => row.id)).toEqual([toChapterId('ch-a'), toChapterId('ch-b')]);
    const cursor = first[1]!;

    // Reorder one row before the cursor, insert a tie before the cursor and a
    // new row after it, and delete a row that was past the cursor.
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('ch-e'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'ch-e',
      releaseId: 'ch-e',
      language: 'en',
      title: 'ch-e',
      index: 0,
    });
    raw.run('DELETE FROM chapters WHERE id = ?', ['ch-c']);
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('ch-aa'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'ch-aa',
      releaseId: 'ch-aa',
      language: 'en',
      title: 'ch-aa',
      index: 1,
    });
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('ch-f'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-identity',
      providerChapterId: 'ch-f',
      releaseId: 'ch-f',
      language: 'en',
      title: 'ch-f',
      index: 2,
    });

    const rest = await listChapterWindow(db, {
      mangaId,
      limit: 10,
      afterIndex: cursor.index,
      afterId: cursor.id,
    });
    expect(rest.map((row) => row.id)).toEqual([toChapterId('ch-d'), toChapterId('ch-f')]);

    const fresh = await listChapterWindow(db, { mangaId, limit: 10 });
    expect(fresh.map((row) => row.id)).toEqual([
      toChapterId('ch-e'),
      toChapterId('ch-a'),
      toChapterId('ch-aa'),
      toChapterId('ch-b'),
      toChapterId('ch-d'),
      toChapterId('ch-f'),
    ]);
    expect(new Set(fresh.map((row) => row.id)).size).toBe(fresh.length);
    raw.close();
  });

  it('Given a language filter and ties, When one-row windows walk the tuple cursor, Then every selected release appears once', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    for (const [chapterId, index, language] of [
      ['ch-a', 5, 'es'],
      ['ch-b', 5, 'en'],
      ['ch-c', 5, 'en'],
      ['ch-d', 6, 'en'],
      ['ch-e', 6, 'es'],
    ] as const) {
      await upsertChapterMetadata(db, {
        chapterId: toChapterId(chapterId),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: chapterId,
        releaseId: chapterId,
        language,
        title: chapterId,
        index,
      });
    }
    const seen: string[] = [];
    let afterIndex: number | undefined;
    let afterId = undefined as ReturnType<typeof toChapterId> | undefined;
    for (let step = 0; step < 10; step += 1) {
      const rows = await listChapterWindow(db, {
        mangaId,
        limit: 1,
        languages: ['en'],
        ...(afterIndex === undefined ? {} : { afterIndex }),
        ...(afterId === undefined ? {} : { afterId }),
      });
      const row = rows[0];
      if (row === undefined) break;
      seen.push(row.id);
      afterIndex = row.index;
      afterId = row.id;
    }
    expect(seen).toEqual([toChapterId('ch-b'), toChapterId('ch-c'), toChapterId('ch-d')]);
    raw.close();
  });

  it('Given equal numbers, When the window filters a language, Then order stays deterministic', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    for (const releaseId of ['rel-b', 'rel-a', 'rel-c']) {
      await upsertChapterMetadata(db, {
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: releaseId,
        releaseId,
        language: 'en',
        title: releaseId,
        index: 2,
      });
    }
    const rows = await listChapterWindow(db, { mangaId, limit: 10, languages: ['en'] });
    expect(new Set(rows.map((row) => row.releaseId))).toEqual(new Set(['rel-a', 'rel-b', 'rel-c']));
    raw.close();
  });

  it('Given an effective selection, When windowing, Then a base tag covers its variants and und stays separate', async () => {
    const { db, raw, mangaId, mappingId } = await seedMapping();
    for (const [releaseId, language] of [
      ['rel-pt', 'pt'],
      ['rel-ptbr', 'pt-BR'],
      ['rel-ptpt', 'pt-PT'],
      ['rel-unknown', 'und'],
      ['rel-en', 'en'],
    ] as const) {
      await upsertChapterMetadata(db, {
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-identity',
        providerChapterId: releaseId,
        releaseId,
        language,
        title: releaseId,
        index: 1,
      });
    }

    const resolved = resolveContentSelection({
      app: { kind: 'only', tags: ['pt'] },
      declaredLanguages: ['pt', 'pt-BR', 'und'],
    });
    const window = await listChapterWindow(db, {
      mangaId,
      limit: 10,
      ...(resolved.languages === undefined ? {} : { languages: resolved.languages }),
    });
    expect(new Set(window.map((row) => row.releaseId))).toEqual(
      new Set(['rel-pt', 'rel-ptbr', 'rel-ptpt']),
    );

    // A specific tag is narrower than the source it came from.
    const specific = await listChapterWindow(db, { mangaId, limit: 10, languages: ['pt-BR'] });
    expect(specific.map((row) => row.releaseId)).toEqual(['rel-ptbr']);

    // Unknown is a real language, not a wildcard.
    const unknown = await listChapterWindow(db, { mangaId, limit: 10, languages: ['und'] });
    expect(unknown.map((row) => row.releaseId)).toEqual(['rel-unknown']);

    // "all" carries no filter at all, and a typed no-match returns nothing.
    const all = resolveContentSelection({ app: { kind: 'all' } });
    expect(all.languages).toBeUndefined();
    expect(await listChapterWindow(db, { mangaId, limit: 10 })).toHaveLength(5);
    const noMatch = resolveContentSelection({
      app: { kind: 'only', tags: ['ko'] },
      declaredLanguages: ['pt', 'en'],
    });
    expect(noMatch.noMatch).toBe(true);
    expect(
      await listChapterWindow(db, {
        mangaId,
        limit: 10,
        ...(noMatch.languages === undefined ? {} : { languages: noMatch.languages }),
      }),
    ).toEqual([]);
    raw.close();
  });
});

describe('chapter metadata and optional fields', () => {
  it('refuses metadata for a missing mapping and accepts empty dimension updates', async () => {
    const { db, raw } = await createSqlJsHarness();
    expect(
      await upsertChapterMetadata(db, {
        mangaId: 'missing-manga' as never,
        providerMappingId: 'missing-mapping' as never,
        title: 'Orphan',
        index: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.chapters.mapping_missing' } });
    expect(await updateChapterPageDimensions(db, toChapterId('missing'), [])).toEqual({
      ok: true,
      value: 0,
    });
    expect(await getChapter(db, toChapterId('missing'))).toBeUndefined();
    expect(await getChapterProviderMappingId(db, toChapterId('missing'))).toBeUndefined();
    raw.close();
  });

  it('lists headers with optional release and publication fields present and absent', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Header fixture',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-h',
      providerMangaId: 'header-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('h-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-h',
      title: 'Dated',
      index: 1,
      releaseId: 'rel-1',
      publishedAt: '2026-01-01T00:00:00.000Z',
    });
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('h-2'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-h',
      title: 'Bare',
      index: 2,
    });

    const headers = await listChapterHeadersForMapping(db, mappingId);
    expect(headers).toHaveLength(2);
    expect(headers.find((header) => header.id === 'h-1')).toMatchObject({
      releaseId: 'rel-1',
      publishedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(headers.find((header) => header.id === 'h-2')?.releaseId).toBeUndefined();
    expect(headers.find((header) => header.id === 'h-2')?.publishedAt).toBeUndefined();
    expect(await getChapterProviderMappingId(db, toChapterId('h-1'))).toBe(mappingId);
    raw.close();
  });

  it('projects populated and absent page metadata fields', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Page metadata',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-p',
      providerMangaId: 'page-meta',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('p-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-p',
      title: 'Chapter',
      index: 1,
      volume: '2',
      publishedAt: '2026-02-01T00:00:00.000Z',
    });
    raw.run(
      `INSERT INTO chapter_pages
        (id, chapter_id, page_index, image_url, width, height, bytes, mime_type, load_failed, retry_count, last_error_code)
       VALUES
        ('full-page', 'p-1', 0, 'https://img/full', 800, 1200, 999, 'image/webp', 1, 2, 'E_TIMEOUT'),
        ('bare-page', 'p-1', 1, 'https://img/bare', NULL, NULL, NULL, '', 0, 0, NULL)`,
    );
    const chapter = await getChapter(db, toChapterId('p-1'));
    expect(chapter).toMatchObject({
      volume: '2',
      publishedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(chapter?.pages[0]).toMatchObject({
      image: {
        width: 800,
        height: 1200,
        bytes: 999,
        mimeType: 'image/webp',
      },
      loadFailed: true,
      retryCount: 2,
      lastErrorCode: 'E_TIMEOUT',
    });
    expect(chapter?.pages[1]).toMatchObject({ image: { url: 'https://img/bare' } });
    expect(chapter?.pages[1]?.image.bytes).toBeUndefined();
    expect(chapter?.pages[1]?.image.mimeType).toBeUndefined();
    expect(chapter?.pages[1]?.lastErrorCode).toBeUndefined();

    // A chapter row with NULL timestamps and volume/publishedAt set.
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('p-null-dates'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-p',
      title: 'Null dates',
      index: 2,
    });
    raw.run(
      "UPDATE chapters SET created_at = NULL, updated_at = NULL, volume = '3', published_at = '2026-03-01T00:00:00.000Z' WHERE id = 'p-null-dates'",
    );
    const bare = await getChapter(db, toChapterId('p-null-dates'));
    expect(bare?.createdAt).toBeUndefined();
    expect(bare?.updatedAt).toBeUndefined();
    expect(bare?.volume).toBe('3');
    expect(bare?.publishedAt).toBe('2026-03-01T00:00:00.000Z');
    raw.close();
  });

  it('returns optional volume/publishedAt in windows and filters by mapping and multiple languages', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Window fields',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-w',
      providerMangaId: 'window-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;
    const mapped = await upsertChapterMetadata(db, {
      chapterId: toChapterId('w-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-w',
      providerChapterId: 'raw-w1',
      releaseId: 'rel-w1',
      language: 'ja',
      title: 'Japanese',
      index: 1,
      volume: '1',
      publishedAt: '2026-04-01T00:00:00.000Z',
    });
    expect(mapped.ok).toBe(true);
    await upsertChapterMetadata(db, {
      chapterId: toChapterId('w-2'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-w',
      providerChapterId: 'raw-w2',
      releaseId: 'rel-w2',
      language: 'en',
      title: 'English',
      index: 2,
    });

    const rows = await listChapterWindow(db, { mangaId, limit: 10, providerMappingId: mappingId });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'w-1',
      volume: '1',
      publishedAt: '2026-04-01T00:00:00.000Z',
    });
    expect(rows[1]?.volume).toBeUndefined();
    expect(rows[1]?.publishedAt).toBeUndefined();

    const filtered = await listChapterWindow(db, {
      mangaId,
      limit: 10,
      languages: ['ja', 'en'],
      providerMappingId: mappingId,
    });
    expect(filtered.map((row) => row.id)).toEqual([toChapterId('w-1'), toChapterId('w-2')]);
    expect(
      await listChapterWindow(db, {
        mangaId,
        limit: 10,
        providerMappingId: 'other-mapping' as never,
      }),
    ).toEqual([]);
    raw.close();
  });
});

describe('chapter page locator persistence', () => {
  it('persists typed expiry, reads it back and replaces locators by stable page identity', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Locator fixture',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-l',
      providerMangaId: 'locator-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;
    const chapterId = toChapterId('ch-locator');
    const expired = '2026-12-15T12:00:00.000Z';
    const fresh = '2026-12-15T12:10:00.000Z';
    const upserted = await upsertChapterWithPages(db, {
      chapterId,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-l',
      providerChapterId: 'release-1',
      releaseId: 'release-1',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: toChapterPageId('locator-1-0'),
          index: 0,
          image: {
            url: 'https://old.example/0.jpg',
            referer: 'https://old.example/',
            locatorExpiresAt: expired,
            width: 800,
            height: 1200,
          },
        },
        {
          id: toChapterPageId('locator-1-1'),
          index: 1,
          image: { url: 'https://old.example/1.jpg', locatorExpiresAt: expired },
        },
      ],
    });
    expect(upserted.ok).toBe(true);
    expect(await getChapterPageLocator(db, chapterId, 0)).toEqual({
      pageId: toChapterPageId('locator-1-0'),
      pageIndex: 0,
      url: 'https://old.example/0.jpg',
      referer: 'https://old.example/',
      locatorExpiresAt: expired,
    });

    const replaced = await replaceChapterPageLocators(db, chapterId, [
      {
        pageIndex: 0,
        pageId: toChapterPageId('locator-1-0'),
        url: 'https://new.example/0.jpg',
        referer: 'https://new.example/',
        locatorExpiresAt: fresh,
      },
      {
        pageIndex: 1,
        pageId: toChapterPageId('locator-1-1'),
        url: 'https://new.example/1.jpg',
      },
    ]);
    expect(replaced).toEqual({ ok: true, value: 2 });

    const chapter = await getChapter(db, chapterId);
    expect(chapter?.pages.map((page) => page.id)).toEqual([
      toChapterPageId('locator-1-0'),
      toChapterPageId('locator-1-1'),
    ]);
    expect(chapter?.pages[0]?.image).toEqual({
      url: 'https://new.example/0.jpg',
      referer: 'https://new.example/',
      locatorExpiresAt: fresh,
      width: 800,
      height: 1200,
    });
    expect(chapter?.pages[1]?.image).toEqual({ url: 'https://new.example/1.jpg' });
    const rows = raw.exec("SELECT COUNT(*) FROM chapter_pages WHERE chapter_id = 'ch-locator'");
    expect(rows[0]?.values[0]?.[0]).toBe(2);

    // A refreshed list without page 1 removes its orphan locator row.
    const trimmed = await replaceChapterPageLocators(db, chapterId, [
      { pageIndex: 0, pageId: toChapterPageId('locator-1-0'), url: 'https://newer.example/0.jpg' },
    ]);
    expect(trimmed).toEqual({ ok: true, value: 1 });
    expect((await getChapter(db, chapterId))?.pages).toHaveLength(1);
    expect(await getChapterPageLocator(db, chapterId, 1)).toBeUndefined();

    const duplicate = await replaceChapterPageLocators(db, chapterId, [
      { pageIndex: 0, pageId: toChapterPageId('a'), url: 'https://x.example/a.jpg' },
      { pageIndex: 0, pageId: toChapterPageId('b'), url: 'https://x.example/b.jpg' },
    ]);
    expect(duplicate.ok).toBe(false);
    const badExpiry = await replaceChapterPageLocators(db, chapterId, [
      {
        pageIndex: 0,
        pageId: toChapterPageId('a'),
        url: 'https://x.example/a.jpg',
        locatorExpiresAt: 'not-a-date',
      },
    ]);
    expect(badExpiry.ok).toBe(false);
    const missingChapter = await replaceChapterPageLocators(db, toChapterId('missing'), []);
    expect(missingChapter.ok).toBe(false);
    raw.close();
  });
});

describe('upsertChaptersBatch', () => {
  it('persists a batch of chapters in one SQLite transaction and skips chapter_pages deletes when pages are empty', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Batch fixture',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-batch'),
      providerMangaId: 'batch-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    // Seed chapter 1 with an existing hydrated page so we can verify hydration preserves it.
    const existingChapterId = toChapterId('ch-batch-1');
    const seeded = await upsertChapterWithPages(db, {
      chapterId: existingChapterId,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-batch',
      providerChapterId: 'rel-1',
      releaseId: 'rel-1',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: toChapterPageId('ch-batch-1-p0'),
          index: 0,
          image: { url: 'https://cdn.example/1-0.jpg' },
        },
      ],
    });
    expect(seeded.ok).toBe(true);

    const statements: string[] = [];
    const canSpyRaw = typeof raw.prepare === 'function' && typeof raw.run === 'function';
    if (canSpyRaw) {
      const runOrig = raw.run.bind(raw);
      const prepareOrig = raw.prepare.bind(raw);
      raw.run = ((sql: string, params?: unknown) => {
        statements.push(sql);
        return runOrig(sql, params as never);
      }) as typeof raw.run;
      raw.prepare = ((sql: string) => {
        statements.push(sql);
        return prepareOrig(sql);
      }) as typeof raw.prepare;
    }

    const batch = Array.from({ length: 25 }, (_, i) => ({
      chapterId: toChapterId(`ch-batch-${i + 1}`),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-batch',
      providerChapterId: `rel-${i + 1}`,
      releaseId: `rel-${i + 1}`,
      title: `Chapter ${i + 1} Refreshed`,
      index: i + 1,
      pages: [],
    }));
    const written = await upsertChaptersBatch(db, batch);
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(written.value).toHaveLength(25);

    const begins = statements.filter((sql) => /^\s*begin\b/i.test(sql));
    const pageDeletes = statements.filter((sql) => /delete\s+from\s+"?chapter_pages"?/i.test(sql));
    expect(canSpyRaw ? begins : [null]).toHaveLength(1);
    expect(canSpyRaw ? pageDeletes : []).toHaveLength(0);

    // Chapter 1 kept its hydrated page while updating its title.
    const chapter1 = await getChapter(db, existingChapterId);
    expect(chapter1?.title).toBe('Chapter 1 Refreshed');
    expect(chapter1?.pages).toHaveLength(1);
    expect(chapter1?.pages[0]?.image.url).toBe('https://cdn.example/1-0.jpg');
    expect(await listChapterWindow(db, { mangaId, limit: 50 })).toHaveLength(25);
    raw.close();
  });

  it('replaces chapter pages when non-empty pages are included and rolls back atomically on error', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Batch rollback fixture',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-batch'),
      providerMangaId: 'batch-2',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    const withPages = await upsertChaptersBatch(db, [
      {
        chapterId: toChapterId('ch-pages-1'),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-batch',
        providerChapterId: 'rel-p1',
        releaseId: 'rel-p1',
        title: 'Chapter 1',
        index: 1,
        pages: [
          {
            id: toChapterPageId('p-0'),
            index: 0,
            image: { url: 'https://cdn.example/p0.jpg' },
          },
        ],
      },
    ]);
    expect(withPages.ok).toBe(true);
    expect((await getChapter(db, toChapterId('ch-pages-1')))?.pages).toHaveLength(1);

    // Second item targets a non-existent mapping: entire batch must roll back.
    const failed = await upsertChaptersBatch(db, [
      {
        chapterId: toChapterId('ch-should-rollback'),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-batch',
        providerChapterId: 'rel-rb',
        releaseId: 'rel-rb',
        title: 'Should Roll Back',
        index: 2,
      },
      {
        chapterId: toChapterId('ch-bad-mapping'),
        mangaId,
        providerMappingId: 'missing-mapping' as typeof mappingId,
        providerId: 'prov-batch',
        title: 'Bad Mapping',
        index: 3,
      },
    ]);
    expect(failed.ok).toBe(false);
    expect(failed.ok ? undefined : failed.error.code).toBe('db.chapters.mapping_missing');
    expect(await getChapter(db, toChapterId('ch-should-rollback'))).toBeUndefined();
    raw.close();
  });
});

describe('single-language provider fallback and healing (#912)', () => {
  async function installProvider(
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    id: string,
    languages: readonly string[],
  ) {
    const installed = await upsertInstalledExtension(db, {
      id: toExtensionInstallId(id),
      manifest: {
        id: toProviderId(id),
        name: id,
        version: '1.0.0',
        source: { url: `https://${id}.example.com` },
        compatibility: { platforms: ['desktop', 'web'] },
        network: { domains: [`${id}.example.com`] },
        capabilities: { 'metadata.chapters': true },
        permissions: ['network.http'],
        languages: [...languages],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
        checksum: 'a'.repeat(64),
      },
      sourceUrl: `https://${id}.example.com`,
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: '2026-12-26T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    expect(installed.ok).toBe(true);
  }

  it('reads and filters already-cached und chapters under the single declared language and heals on refresh/backfill', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Asura Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('asurascans'),
      providerMangaId: 'solo-asura',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    const seeded = await upsertChaptersBatch(db, [
      {
        chapterId: toChapterId('asura-1'),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'asurascans',
        providerChapterId: '1',
        releaseId: 'rel-1',
        language: 'und',
        title: 'Chapter 1',
        index: 1,
      },
      {
        chapterId: toChapterId('asura-2'),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'asurascans',
        providerChapterId: '2',
        releaseId: 'rel-2',
        language: 'und',
        title: 'Chapter 2',
        index: 2,
      },
    ]);
    expect(seeded.ok).toBe(true);
    expect(raw.exec("SELECT language FROM chapters WHERE id = 'asura-1'")[0]?.values).toEqual([
      ['und'],
    ]);

    await installProvider(db, 'asurascans', ['en']);

    const englishWindow = await listChapterWindow(db, {
      mangaId,
      limit: 10,
      languages: ['en'],
    });
    expect(englishWindow.map((row) => [row.id, row.language])).toEqual([
      ['asura-1', 'en'],
      ['asura-2', 'en'],
    ]);
    expect(await listChapterWindow(db, { mangaId, limit: 10, languages: ['es'] })).toEqual([]);
    expect(await listChapterWindow(db, { mangaId, limit: 10, languages: ['und'] })).toEqual([]);
    expect((await getChapter(db, toChapterId('asura-1')))?.language).toBe('en');
    expect((await listChaptersForManga(db, mangaId)).map((ch) => ch.language)).toEqual([
      'en',
      'en',
    ]);
    expect((await listChapterHeadersForMapping(db, mappingId)).map((h) => h.language)).toEqual([
      'en',
      'en',
    ]);
    expect((await getChapterRows(db, [toChapterId('asura-1')])).map((row) => row.language)).toEqual(
      ['en'],
    );

    const refreshed = await upsertChapterMetadata(db, {
      chapterId: toChapterId('asura-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'asurascans',
      providerChapterId: '1',
      releaseId: 'rel-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(refreshed.ok).toBe(true);
    expect(raw.exec("SELECT language FROM chapters WHERE id = 'asura-1'")[0]?.values).toEqual([
      ['en'],
    ]);
    expect(raw.exec("SELECT language FROM chapters WHERE id = 'asura-2'")[0]?.values).toEqual([
      ['und'],
    ]);
    expect(backfillSingleLanguageChapters(db)).toBe(1);
    expect(raw.exec("SELECT language FROM chapters WHERE id = 'asura-2'")[0]?.values).toEqual([
      ['en'],
    ]);
    expect(backfillSingleLanguageChapters(db)).toBe(0);
    raw.close();
  });

  it('keeps und chapters unknown for multi-language providers on read, upsert and backfill', async () => {
    const { db, raw } = await createSqlJsHarness();
    await installProvider(db, 'mangadex', ['en', 'es']);
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Multi-lang Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('mangadex'),
      providerMangaId: 'md-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    const inserted = await upsertChapterMetadata(db, {
      chapterId: toChapterId('md-und-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'mangadex',
      providerChapterId: '1',
      releaseId: 'md-rel-1',
      title: 'Mystery Chapter',
      index: 1,
    });
    expect(inserted.ok).toBe(true);
    expect((await getChapter(db, toChapterId('md-und-1')))?.language).toBe('und');
    expect(await listChapterWindow(db, { mangaId, limit: 10, languages: ['en'] })).toEqual([]);
    expect(
      (await listChapterWindow(db, { mangaId, limit: 10, languages: ['und'] })).map((r) => [
        r.id,
        r.language,
      ]),
    ).toEqual([['md-und-1', 'und']]);
    expect(backfillSingleLanguageChapters(db)).toBe(0);
    expect(raw.exec("SELECT language FROM chapters WHERE id = 'md-und-1'")[0]?.values).toEqual([
      ['und'],
    ]);
    raw.close();
  });
});
