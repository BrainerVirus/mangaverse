import { describe, expect, it } from 'vitest';
import type { Database } from 'sql.js';
import { createSqlJsHarness } from './testing/sqljs-harness.js';
import { mergeUncommittedProgress } from './merge-uncommitted-progress.js';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:00:01.000Z';
const T2 = '2026-01-01T00:00:02.000Z';

function seedIdentity(raw: Database, mangaId: string): void {
  raw.run(
    `INSERT INTO manga_identities
       (id, canonical_title, status, content_rating, merged, default_provider_mapping_id, created_at, updated_at)
     VALUES (?, 'Title', 'ongoing', 'safe', 0, 'mapping-1', ?, ?)`,
    [mangaId, T0, T0],
  );
}

function seedLibrary(
  raw: Database,
  input: {
    readonly mangaId: string;
    readonly lastReadChapterId: string | null;
    readonly progressPercent: number | null;
    readonly updatedAt: string | null;
  },
): void {
  raw.run(
    `INSERT INTO library_entries
       (id, manga_id, favorite, status, unread_count, last_read_chapter_id, progress_percent, updated_at)
     VALUES (?, ?, 0, 'reading', 0, ?, ?, ?)`,
    [
      `entry-${input.mangaId}`,
      input.mangaId,
      input.lastReadChapterId,
      input.progressPercent,
      input.updatedAt,
    ],
  );
}

function seedChapterReadState(
  raw: Database,
  input: {
    readonly chapterId: string;
    readonly mangaId: string;
    readonly readPercent: number;
    readonly lastPageIndex: number;
    readonly completed?: boolean;
    readonly updatedAt: string | null;
  },
): void {
  raw.run(
    `INSERT INTO chapter_read_state
       (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, started_at, updated_at)
     VALUES (?, ?, 'mapping-1', ?, ?, ?, NULL, ?)`,
    [
      input.chapterId,
      input.mangaId,
      input.readPercent,
      input.lastPageIndex,
      input.completed === true ? 1 : 0,
      input.updatedAt,
    ],
  );
}

function valuesOf(raw: Database, sql: string): unknown[][] {
  return raw.exec(sql)[0]?.values ?? [];
}

describe('mergeUncommittedProgress', () => {
  it('merges only the winning local progress rows into the committed snapshot', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    for (const harness of [incoming, local]) {
      seedIdentity(harness.raw, 'manga-1');
    }
    // The committed snapshot: older progress, plus a category only it has.
    seedLibrary(incoming.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: 'ch-1',
      progressPercent: 10,
      updatedAt: T0,
    });
    seedChapterReadState(incoming.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 10,
      lastPageIndex: 1,
      updatedAt: T0,
    });
    incoming.raw.run("INSERT INTO categories (id, name) VALUES ('cat-incoming', 'Incoming only')");
    // The stale tab: newer progress, plus a category the merge must not carry over.
    seedLibrary(local.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: 'ch-1',
      progressPercent: 80,
      updatedAt: T1,
    });
    seedChapterReadState(local.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 80,
      lastPageIndex: 9,
      completed: true,
      updatedAt: T1,
    });
    local.raw.run("INSERT INTO categories (id, name) VALUES ('cat-local', 'Local only')");

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;

    const mergedDb = new local.sqlModule.Database(merged);
    expect(
      valuesOf(
        mergedDb,
        "SELECT read_percent, last_page_index, completed FROM chapter_read_state WHERE chapter_id = 'ch-1'",
      ),
    ).toEqual([[80, 9, 1]]);
    expect(
      valuesOf(
        mergedDb,
        "SELECT progress_percent, last_read_chapter_id, updated_at FROM library_entries WHERE manga_id = 'manga-1'",
      ),
    ).toEqual([[80, 'ch-1', T1]]);
    // Every other table stays exactly as the committed snapshot has it.
    expect(valuesOf(mergedDb, 'SELECT id FROM categories ORDER BY id')).toEqual([['cat-incoming']]);
    // The caller's local database was only read.
    expect(
      valuesOf(local.raw, "SELECT read_percent FROM chapter_read_state WHERE chapter_id = 'ch-1'"),
    ).toEqual([[80]]);
    mergedDb.close();
  });

  it('inserts a local chapter the snapshot has never seen', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    seedIdentity(incoming.raw, 'manga-1');
    seedIdentity(local.raw, 'manga-1');
    seedLibrary(incoming.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: null,
      progressPercent: null,
      updatedAt: T0,
    });
    seedChapterReadState(local.raw, {
      chapterId: 'ch-new',
      mangaId: 'manga-1',
      readPercent: 33,
      lastPageIndex: 3,
      updatedAt: T1,
    });

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;
    const mergedDb = new local.sqlModule.Database(merged);
    expect(
      valuesOf(mergedDb, 'SELECT read_percent, last_page_index FROM chapter_read_state'),
    ).toEqual([[33, 3]]);
    mergedDb.close();
  });

  it('returns null when every local row loses, so the caller reloads untouched', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    seedIdentity(incoming.raw, 'manga-1');
    seedIdentity(local.raw, 'manga-1');
    seedLibrary(incoming.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: 'ch-1',
      progressPercent: 90,
      updatedAt: T2,
    });
    seedChapterReadState(incoming.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 90,
      lastPageIndex: 9,
      updatedAt: T2,
    });
    seedLibrary(local.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: 'ch-1',
      progressPercent: 5,
      updatedAt: T0,
    });
    seedChapterReadState(local.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 5,
      lastPageIndex: 0,
      updatedAt: T0,
    });

    expect(mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule)).toBeNull();
  });

  it('breaks an equal-timestamp chapter tie by the furthest page', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    seedIdentity(incoming.raw, 'manga-1');
    seedIdentity(local.raw, 'manga-1');
    seedChapterReadState(incoming.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 50,
      lastPageIndex: 4,
      updatedAt: T0,
    });
    // Same millisecond, further page locally: local wins despite the lower percent.
    seedChapterReadState(local.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 40,
      lastPageIndex: 6,
      updatedAt: T0,
    });

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;
    const mergedDb = new local.sqlModule.Database(merged);
    expect(
      valuesOf(mergedDb, 'SELECT last_page_index, read_percent FROM chapter_read_state'),
    ).toEqual([[6, 40]]);
    mergedDb.close();
  });

  it('lets local progress win over a snapshot row with no timestamp, but not vice versa', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    seedIdentity(incoming.raw, 'manga-1');
    seedIdentity(local.raw, 'manga-1');
    seedChapterReadState(incoming.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 99,
      lastPageIndex: 9,
      updatedAt: null,
    });
    seedChapterReadState(local.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 1,
      lastPageIndex: 0,
      updatedAt: T0,
    });

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;
    const mergedDb = new local.sqlModule.Database(merged);
    expect(valuesOf(mergedDb, 'SELECT read_percent FROM chapter_read_state')).toEqual([[1]]);
    mergedDb.close();

    // Reverse: a local row with no timestamp never overwrites a stamped snapshot row.
    const incoming2 = await createSqlJsHarness();
    const local2 = await createSqlJsHarness();
    seedIdentity(incoming2.raw, 'manga-1');
    seedIdentity(local2.raw, 'manga-1');
    seedChapterReadState(incoming2.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 99,
      lastPageIndex: 9,
      updatedAt: T0,
    });
    seedChapterReadState(local2.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 1,
      lastPageIndex: 0,
      updatedAt: null,
    });
    expect(
      mergeUncommittedProgress(incoming2.raw.export(), local2.raw, local2.sqlModule),
    ).toBeNull();
  });

  it('lets local resume win over a library entry that has no resume metadata yet', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    seedIdentity(incoming.raw, 'manga-1');
    seedIdentity(local.raw, 'manga-1');
    // The snapshot entry was only added to the library (a far-future wall clock from
    // an unrelated mutation); it has no resume fields, so local progress still wins.
    seedLibrary(incoming.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: null,
      progressPercent: null,
      updatedAt: '2999-01-01T00:00:00.000Z',
    });
    seedLibrary(local.raw, {
      mangaId: 'manga-1',
      lastReadChapterId: 'ch-9',
      progressPercent: 12,
      updatedAt: T0,
    });

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;
    const mergedDb = new local.sqlModule.Database(merged);
    expect(
      valuesOf(mergedDb, 'SELECT progress_percent, last_read_chapter_id FROM library_entries'),
    ).toEqual([[12, 'ch-9']]);
    mergedDb.close();
  });

  it('handles ids containing quotes without breaking the lookups', async () => {
    const incoming = await createSqlJsHarness();
    const local = await createSqlJsHarness();
    const mangaId = "manga'o";
    const chapterId = "ch'1";
    seedIdentity(incoming.raw, mangaId);
    seedIdentity(local.raw, mangaId);
    seedLibrary(incoming.raw, {
      mangaId,
      lastReadChapterId: chapterId,
      progressPercent: 1,
      updatedAt: T0,
    });
    seedChapterReadState(incoming.raw, {
      chapterId,
      mangaId,
      readPercent: 1,
      lastPageIndex: 0,
      updatedAt: T0,
    });
    seedLibrary(local.raw, {
      mangaId,
      lastReadChapterId: chapterId,
      progressPercent: 77,
      updatedAt: T1,
    });
    seedChapterReadState(local.raw, {
      chapterId,
      mangaId,
      readPercent: 77,
      lastPageIndex: 7,
      updatedAt: T1,
    });

    const merged = mergeUncommittedProgress(incoming.raw.export(), local.raw, local.sqlModule);
    expect(merged).not.toBeNull();
    if (merged === null) return;
    const mergedDb = new local.sqlModule.Database(merged);
    expect(valuesOf(mergedDb, 'SELECT read_percent FROM chapter_read_state')).toEqual([[77]]);
    expect(valuesOf(mergedDb, 'SELECT progress_percent FROM library_entries')).toEqual([[77]]);
    mergedDb.close();
  });

  it('returns null for unreadable bytes and for a local database with no progress', async () => {
    const local = await createSqlJsHarness();
    seedIdentity(local.raw, 'manga-1');
    seedChapterReadState(local.raw, {
      chapterId: 'ch-1',
      mangaId: 'manga-1',
      readPercent: 10,
      lastPageIndex: 1,
      updatedAt: T1,
    });

    expect(
      mergeUncommittedProgress(new TextEncoder().encode('not sqlite'), local.raw, local.sqlModule),
    ).toBeNull();

    const empty = await createSqlJsHarness();
    expect(mergeUncommittedProgress(local.raw.export(), empty.raw, local.sqlModule)).toBeNull();
  });
});
