// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addLibraryEntry,
  createMangaIdentityWithInitialMapping,
  ensureReleaseBaseline,
  getLibraryEntryForManga,
  listChapterHeadersForMapping,
  upsertChapterWithPages,
  type AppDrizzleDb,
  createSqlJsHarness,
} from '@/data/testing';
import { toChapterId } from '@app/shared';
import { runLibraryUpdateQueue, type LibraryUpdateProvider } from './update-queue.js';

const mocks = vi.hoisted(() => ({
  recordReleaseEvents: vi.fn<(db: unknown, input: unknown) => Promise<unknown>>(),
  pruneReleaseEvents: vi.fn<(db: unknown, input: unknown) => Promise<unknown>>(),
}));

vi.mock('@/data/library-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    recordReleaseEvents: (db: unknown, input: unknown) => mocks.recordReleaseEvents(db, input),
    pruneReleaseEvents: (db: unknown, input: unknown) => mocks.pruneReleaseEvents(db, input),
  };
});

async function seedTitle(db: AppDrizzleDb) {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Resilient Series',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'prov-a',
    providerMangaId: 'resilient-remote',
  });
  if (!created.ok) throw new Error('identity setup failed');
  await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
  const entry = await getLibraryEntryForManga(db, created.value.mangaId);
  if (entry === undefined) throw new Error('entry setup failed');
  const saved = await upsertChapterWithPages(db, {
    chapterId: toChapterId('existing-1'),
    mangaId: created.value.mangaId,
    providerMappingId: created.value.mappingId,
    title: 'Chapter 1',
    index: 1,
    pages: [],
  });
  if (!saved.ok) throw new Error('chapter setup failed');
  // Later-check behaviour: the mapping already has its first-check baseline.
  const baseline = await ensureReleaseBaseline(db, {
    mangaId: created.value.mangaId,
    providerMappingId: created.value.mappingId,
    baselinedAt: '2026-12-15T09:00:00.000Z',
  });
  if (!baseline.ok) throw new Error('baseline setup failed');
  return { ...created.value, entryId: entry.id };
}

describe('runLibraryUpdateQueue release radar failure isolation', () => {
  beforeEach(() => {
    mocks.recordReleaseEvents.mockReset();
    mocks.pruneReleaseEvents.mockReset();
  });

  it('still reports a successful check when recording or pruning release events fails', async () => {
    const { db } = await createSqlJsHarness();
    const title = await seedTitle(db);
    mocks.recordReleaseEvents.mockRejectedValue(new Error('storage full'));
    mocks.pruneReleaseEvents.mockRejectedValue(new Error('storage full'));
    const provider: LibraryUpdateProvider = {
      listChapters: async () => [
        { id: 'remote-1', title: 'Chapter 1', index: 1 },
        { id: 'remote-2', title: 'Chapter 2', index: 2 },
      ],
    };

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: async () => ({ status: 'available', provider }),
      now: () => '2026-12-16T09:00:00.000Z',
    });

    expect(report.status).toBe('done');
    expect(report.items[0]).toMatchObject({
      entryId: title.entryId,
      status: 'done',
      newChapterCount: 1,
    });
    expect(mocks.recordReleaseEvents).toHaveBeenCalledWith(db, {
      mangaId: title.mangaId,
      chapterIds: [expect.any(String)],
      providerId: 'prov-a',
      detectedAt: '2026-12-16T09:00:00.000Z',
    });
    expect(mocks.pruneReleaseEvents).toHaveBeenCalledWith(db, {
      now: '2026-12-16T09:00:00.000Z',
    });
    // The check's own work still persisted: the new chapter is in the local table.
    const headers = await listChapterHeadersForMapping(db, title.mappingId);
    expect(headers.map((header) => header.index)).toEqual([1, 2]);
  });

  it('treats a refused recording result as non-fatal too', async () => {
    const { db } = await createSqlJsHarness();
    const title = await seedTitle(db);
    mocks.recordReleaseEvents.mockResolvedValue({
      ok: false,
      error: { code: 'db.release_events.invalid_instant', message: 'bad instant' },
    });
    mocks.pruneReleaseEvents.mockResolvedValue({ ok: true, value: { pruned: 0 } });
    const provider: LibraryUpdateProvider = {
      listChapters: async () => [
        { id: 'remote-1', title: 'Chapter 1', index: 1 },
        { id: 'remote-2', title: 'Chapter 2', index: 2 },
      ],
    };

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: async () => ({ status: 'available', provider }),
      now: () => '2026-12-16T09:00:00.000Z',
    });

    expect(report.status).toBe('done');
    expect(report.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
    expect(mocks.recordReleaseEvents).toHaveBeenCalledTimes(1);
    expect(report.items[0]?.entryId).toBe(title.entryId);
  });
});
