import { expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  clearAllCacheEntries,
  deleteCacheEntries,
  deleteCacheEntry,
  getCacheEntryById,
  getCacheEntryByKey,
  hasCacheBlobKey,
  listAllCacheEntries,
  listCacheBlobKeys,
  listCacheEntriesByKind,
  listCacheEntriesForManga,
  rewriteCacheBlobKeys,
  touchCacheEntry,
  upsertCacheEntry,
} from './cache.js';

it('lists only blob keys a row still references', async () => {
  const { db } = await createSqlJsHarness();
  await upsertCacheEntry(db, {
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'cover',
    blobKey: 'cover:prov-a:manga-1',
  });
  await upsertCacheEntry(db, {
    providerId: 'prov-a',
    mangaId: 'manga-2',
    cacheKind: 'cover',
  });

  expect(await listCacheBlobKeys(db)).toEqual(['cover:prov-a:manga-1']);
  expect(await hasCacheBlobKey(db, 'cover:prov-a:manga-1')).toBe(true);
  expect(await hasCacheBlobKey(db, 'cover:prov-a:manga-2')).toBe(false);
});

it('deletes across the SQL ceiling, counting duplicates and missing ids only once', async () => {
  const { db, raw } = await createSqlJsHarness();
  raw.run(`
    WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x < 32766)
    INSERT INTO cache_entries (id, provider_id, manga_id, cache_kind, blob_key, byte_size, last_access_at)
    SELECT 'c-'||x, 'fixture', 'manga', 'image', 'key-'||x, 1, 'now' FROM n;
    INSERT INTO cache_entries (id, provider_id, manga_id, cache_kind, blob_key, byte_size, last_access_at)
    VALUES ('keep', 'fixture', 'manga', 'image', 'keep', 1, 'now');
  `);
  const prepare = raw.prepare.bind(raw);
  raw.prepare = (sql, ...args) => {
    expect((sql.match(/\?/g) ?? []).length).toBeLessThanOrEqual(500);
    return prepare(sql, ...args);
  };
  const ids = Array.from({ length: 32767 }, (_, index) => `c-${32766 - index}`);
  expect(await deleteCacheEntries(db, [...ids, ids[0]!, 'missing'])).toBe(ids.length);
  expect(raw.exec('SELECT id FROM cache_entries')[0]?.values).toEqual([['keep']]);
  expect(await deleteCacheEntries(db, ids)).toBe(0);
  expect(await deleteCacheEntries(db, [])).toBe(0);
  raw.close();
}, 30_000);

it('looks entries up by key, newest first, with and without a chapter', async () => {
  const { db, raw } = await createSqlJsHarness();
  await upsertCacheEntry(db, {
    id: 'cover-old',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'cover',
    byteSize: 10,
  });
  await upsertCacheEntry(db, {
    id: 'page-1',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    chapterId: 'chapter-1',
    cacheKind: 'page',
    byteSize: 20,
  });
  await upsertCacheEntry(db, {
    id: 'page-2',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    chapterId: 'chapter-1',
    cacheKind: 'page',
    byteSize: 30,
    sourceUrl: 'https://example.com/p2.jpg',
    mimeType: 'image/jpeg',
    blobKey: 'blob-p2',
    metadata: { width: 800 },
  });
  await upsertCacheEntry(db, {
    id: 'other-manga',
    providerId: 'prov-a',
    mangaId: 'manga-2',
    chapterId: 'chapter-1',
    cacheKind: 'page',
  });
  // Deterministic access order regardless of the millisecond each upsert landed in.
  raw.run(
    `UPDATE cache_entries SET last_access_at = CASE id
       WHEN 'cover-old' THEN '2026-01-01T00:00:00.000Z'
       WHEN 'page-1' THEN '2026-01-02T00:00:00.000Z'
       WHEN 'page-2' THEN '2026-01-03T00:00:00.000Z'
       WHEN 'other-manga' THEN '2026-01-04T00:00:00.000Z'
     END`,
  );

  const newestPage = await getCacheEntryByKey(db, {
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'page',
  });
  expect(newestPage?.id).toBe('page-2');
  expect(newestPage).toMatchObject({
    chapterId: 'chapter-1',
    sourceUrl: 'https://example.com/p2.jpg',
    mimeType: 'image/jpeg',
    blobKey: 'blob-p2',
    byteSize: 30,
    metadata: { width: 800 },
  });

  const inChapter = await getCacheEntryByKey(db, {
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'page',
    chapterId: 'chapter-1',
  });
  expect(inChapter?.id).toBe('page-2');
  expect(
    await getCacheEntryByKey(db, {
      providerId: 'prov-a',
      mangaId: 'manga-1',
      cacheKind: 'page',
      chapterId: 'chapter-absent',
    }),
  ).toBeUndefined();
  expect(
    await getCacheEntryByKey(db, { providerId: 'prov-b', mangaId: 'manga-1', cacheKind: 'page' }),
  ).toBeUndefined();

  // Optional fields that were never set stay off the mapped record entirely.
  const cover = await getCacheEntryById(db, 'cover-old');
  expect(cover?.id).toBe('cover-old');
  expect(cover).not.toHaveProperty('chapterId');
  expect(cover).not.toHaveProperty('blobKey');
  expect(await getCacheEntryById(db, 'missing')).toBeUndefined();
});

it('lists entries for a manga newest-first and by kind oldest-first', async () => {
  const { db, raw } = await createSqlJsHarness();
  for (const [id, mangaId, kind, accessed] of [
    ['a', 'manga-1', 'page', '2026-01-01T00:00:00.000Z'],
    ['b', 'manga-1', 'cover', '2026-01-03T00:00:00.000Z'],
    ['c', 'manga-1', 'page', '2026-01-02T00:00:00.000Z'],
    ['d', 'manga-2', 'page', '2026-01-04T00:00:00.000Z'],
  ] as const) {
    await upsertCacheEntry(db, { id, providerId: 'prov-a', mangaId, cacheKind: kind });
    raw.run('UPDATE cache_entries SET last_access_at = ? WHERE id = ?', [accessed, id]);
  }

  expect(
    (await listCacheEntriesForManga(db, 'prov-a', 'manga-1')).map((entry) => entry.id),
  ).toEqual(['b', 'c', 'a']);
  expect((await listCacheEntriesByKind(db, 'page')).map((entry) => entry.id)).toEqual([
    'a',
    'c',
    'd',
  ]);
  expect((await listAllCacheEntries(db)).map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
});

it('touches, deletes single entries, and rewrites blob keys', async () => {
  const { db, raw } = await createSqlJsHarness();
  await upsertCacheEntry(db, {
    id: 'entry-1',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'cover',
    blobKey: 'old-key',
  });
  raw.run(
    "UPDATE cache_entries SET last_access_at = '2020-01-01T00:00:00.000Z' WHERE id = 'entry-1'",
  );

  await touchCacheEntry(db, 'entry-1');
  const touched = await getCacheEntryById(db, 'entry-1');
  expect(Date.parse(touched?.lastAccessAt ?? '')).toBeGreaterThan(
    Date.parse('2020-01-01T00:00:00.000Z'),
  );
  expect(touched?.blobKey).toBe('old-key');
  await touchCacheEntry(db, 'missing');
  expect(await getCacheEntryById(db, 'missing')).toBeUndefined();

  expect(await rewriteCacheBlobKeys(db, [])).toBe(0);
  expect(
    await rewriteCacheBlobKeys(db, [
      { id: 'entry-1', blobKey: 'new-key' },
      { id: 'missing', blobKey: 'unused-key' },
    ]),
  ).toBe(1);
  expect((await getCacheEntryById(db, 'entry-1'))?.blobKey).toBe('new-key');

  const deleted = await deleteCacheEntry(db, 'entry-1');
  expect(deleted?.id).toBe('entry-1');
  expect(deleted?.blobKey).toBe('new-key');
  expect(await getCacheEntryById(db, 'entry-1')).toBeUndefined();
  expect(await deleteCacheEntry(db, 'entry-1')).toBeUndefined();
});

it('clears every entry and reports how many went', async () => {
  const { db } = await createSqlJsHarness();
  expect(await clearAllCacheEntries(db)).toBe(0);

  await upsertCacheEntry(db, {
    id: 'entry-1',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'cover',
  });
  await upsertCacheEntry(db, {
    id: 'entry-2',
    providerId: 'prov-a',
    mangaId: 'manga-1',
    cacheKind: 'page',
  });
  expect(await clearAllCacheEntries(db)).toBe(2);
  expect(await listAllCacheEntries(db)).toEqual([]);
  expect(await clearAllCacheEntries(db)).toBe(0);
});
