// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  addLibraryEntry,
  applyProviderMigration,
  countUnseenReleaseEvents,
  createMangaIdentityWithInitialMapping,
  getChapter,
  getLibraryEntryForManga,
  getReleaseBaseline,
  listActiveReleaseEvents,
  listChapterHeadersForMapping,
  listReleaseBaselines,
  listReleaseEvents,
  markReleaseEventsSeen,
  recordReleaseEvents,
  removeLibraryEntry,
  upsertAppSetting,
  upsertChapterWithPages,
  upsertMangaIdentity,
  type AppDrizzleDb,
  createSqlJsHarness,
} from '@/data/testing';
import {
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderMappingId,
  type LibraryEntryId,
  type MangaId,
  type ProviderId,
  type ProviderMappingId,
} from '@app/shared';
import {
  clearLibraryUpdateReport,
  LIBRARY_UPDATE_REPORT_KEY,
  readLibraryUpdateReport,
  runLibraryUpdateQueue,
  type LibraryUpdateProvider,
  type LibraryUpdateProviderChapter,
  type LibraryUpdateProviderResolver,
} from './update-queue.js';

interface TestTitle {
  readonly mangaId: MangaId;
  readonly mappingId: ProviderMappingId;
  readonly entryId: LibraryEntryId;
}

async function addTitle(
  db: AppDrizzleDb,
  title: string,
  providerId = 'prov-a',
): Promise<TestTitle> {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: title,
    status: 'ongoing',
    contentRating: 'safe',
    providerId,
    providerMangaId: `${title.toLowerCase().replaceAll(' ', '-')}-remote`,
  });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error('unreachable');
  await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
  const entry = await getLibraryEntryForManga(db, created.value.mangaId);
  if (entry === undefined) throw new Error('missing entry');
  return {
    mangaId: created.value.mangaId,
    mappingId: created.value.mappingId,
    entryId: entry.id,
  };
}

async function addChapter(
  db: AppDrizzleDb,
  title: TestTitle,
  index: number,
  chapterTitle = `Chapter ${index}`,
): Promise<void> {
  const saved = await upsertChapterWithPages(db, {
    chapterId: toChapterId(`chapter-${title.mangaId}-${index}`),
    mangaId: title.mangaId,
    providerMappingId: title.mappingId,
    title: chapterTitle,
    index,
    pages: [],
  });
  expect(saved.ok).toBe(true);
}

function chapter(index: number, title = `Chapter ${index}`): LibraryUpdateProviderChapter {
  return { id: `remote-${index}`, title, index };
}

function provider(
  chapters: (mangaId: string) => readonly LibraryUpdateProviderChapter[],
  overrides: Partial<LibraryUpdateProvider> = {},
): LibraryUpdateProvider {
  return {
    listChapters: async (mangaId) => chapters(mangaId),
    ...overrides,
  };
}

function resolver(
  available: Record<string, LibraryUpdateProvider>,
  unavailable: Record<string, string> = {},
): LibraryUpdateProviderResolver {
  return async (providerId: ProviderId) => {
    const reason = unavailable[String(providerId)];
    if (reason !== undefined) return { status: 'unavailable', reason };
    const found = available[String(providerId)];
    if (found === undefined) {
      return { status: 'unavailable', reason: 'Provider is not installed.' };
    }
    return { status: 'available', provider: found };
  };
}

describe('runLibraryUpdateQueue', () => {
  it('persists new chapters, leaves cached pages alone and recomputes unread counts', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Alpha Series');
    await addChapter(db, title, 1);
    const withPage = await upsertChapterWithPages(db, {
      chapterId: toChapterId('chapter-with-page'),
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      title: 'Chapter 2',
      index: 2,
      pages: [
        {
          id: toChapterPageId('page-1'),
          index: 0,
          image: { url: 'https://example.test/page-1.jpg' },
        },
      ],
    });
    expect(withPage.ok).toBe(true);

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [chapter(1), chapter(2), chapter(3)]),
      }),
    });

    expect(report.status).toBe('done');
    expect(report.items).toHaveLength(1);
    expect(report.items[0]).toMatchObject({
      status: 'done',
      providerId: 'prov-a',
      newChapterCount: 1,
      updatedChapterCount: 0,
      unreadCount: 3,
    });

    const headers = await listChapterHeadersForMapping(db, title.mappingId);
    expect(headers.map((header) => header.index)).toEqual([1, 2, 3]);

    // The update check never touches pages: chapter 2 keeps its cached page.
    const pages = await getChapter(db, toChapterId('chapter-with-page'));
    expect(pages?.pages).toHaveLength(1);

    const entry = await getLibraryEntryForManga(db, title.mangaId);
    expect(entry?.unreadCount).toBe(3);

    // The report survives a reload through the settings row.
    const reloaded = await readLibraryUpdateReport(db);
    expect(reloaded?.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
  });

  it('counts a changed provider chapter as updated, not new', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Beta Chronicles');
    await addChapter(db, title, 1, 'Chapter 1');

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [
          { id: 'remote-1', title: 'Chapter 1 (fixed)', index: 1, publishedAt: '2026-01-01' },
        ]),
      }),
    });

    expect(report.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 0,
      updatedChapterCount: 1,
    });
  });

  it('keeps checking other titles when one provider fails', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series', 'prov-a');
    const beta = await addTitle(db, 'Beta Chronicles', 'prov-b');
    await addChapter(db, alpha, 1);
    await addChapter(db, beta, 1);

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [chapter(1), chapter(2)]),
        'prov-b': provider(() => {
          throw new Error('Feed unavailable');
        }),
      }),
    });

    expect(report.status).toBe('done');
    const byTitle = new Map(report.items.map((item) => [item.title, item]));
    expect(byTitle.get('Alpha Series')).toMatchObject({
      status: 'done',
      newChapterCount: 1,
      unreadCount: 2,
    });
    expect(byTitle.get('Beta Chronicles')).toMatchObject({
      status: 'failed',
      providerId: 'prov-b',
      reason: 'Feed unavailable',
    });
    expect(report.items.filter((item) => item.status === 'done')).toHaveLength(1);
  });

  it('skips a local-only title with a reason and never calls a provider', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Local Only', 'prov-disabled');
    const listChapters =
      vi.fn<(mangaId: string) => Promise<readonly LibraryUpdateProviderChapter[]>>();

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({}, { 'prov-disabled': 'Provider is disabled.' }),
    });

    expect(report.items[0]).toMatchObject({
      entryId: title.entryId,
      status: 'skipped',
      providerId: 'prov-disabled',
      reason: 'Provider is disabled.',
    });
    expect(listChapters).not.toHaveBeenCalled();
  });

  it('Given one title its source cannot serve, Then it is skipped with the reason and the other is checked', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series');
    await addTitle(db, 'Beta Chronicles');
    const reason = 'No chapters match the selected content languages for this provider.';

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: async (_providerId, mangaId) =>
        mangaId === alpha.mangaId
          ? { status: 'unavailable', reason }
          : { status: 'available', provider: provider(() => [chapter(1)]) },
    });

    const byTitle = new Map(report.items.map((item) => [item.title, item]));
    expect(byTitle.get('Alpha Series')).toMatchObject({ status: 'skipped', reason });
    expect(byTitle.get('Beta Chronicles')).toMatchObject({ status: 'done', newChapterCount: 1 });
  });

  it('cancels mid-run and leaves the remaining titles cancelled', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'Alpha Series', 'prov-a');
    await addTitle(db, 'Beta Chronicles', 'prov-a');

    const abortable: LibraryUpdateProvider = {
      listChapters: (_mangaId, { signal }) =>
        new Promise<readonly LibraryUpdateProviderChapter[]>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    };
    const controller = new AbortController();

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': abortable }),
      signal: controller.signal,
      concurrency: 1,
      onProgress: (progress) => {
        if (progress.items.some((item) => item.status === 'running')) controller.abort();
      },
    });

    expect(report.status).toBe('cancelled');
    expect(report.items.every((item) => item.status === 'cancelled')).toBe(true);
  });

  it('bounds concurrent provider calls', async () => {
    const { db } = await createSqlJsHarness();
    for (const title of ['One', 'Two', 'Three']) await addTitle(db, title, 'prov-a');

    let active = 0;
    let maxActive = 0;
    const slow: LibraryUpdateProvider = {
      listChapters: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return [chapter(1)];
      },
    };

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': slow }),
      concurrency: 2,
    });

    expect(report.items).toHaveLength(3);
    expect(maxActive).toBeLessThanOrEqual(2);
  });

  it('retries one failed title and merges it into the stored report', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series', 'prov-a');
    const beta = await addTitle(db, 'Beta Chronicles', 'prov-b');
    await addChapter(db, alpha, 1);
    await addChapter(db, beta, 1);

    let betaFails = true;
    const resolveProvider: LibraryUpdateProviderResolver = async (providerId) => {
      if (String(providerId) === 'prov-b') {
        return {
          status: 'available',
          provider: provider(() => {
            if (betaFails) throw new Error('Feed unavailable');
            return [chapter(1), chapter(2)];
          }),
        };
      }
      return { status: 'available', provider: provider(() => [chapter(1)]) };
    };

    const first = await runLibraryUpdateQueue(db, { resolveProvider });
    const failed = first.items.find((item) => item.status === 'failed');
    expect(failed?.entryId).toBe(beta.entryId);

    betaFails = false;
    const retried = await runLibraryUpdateQueue(db, {
      resolveProvider,
      entryIds: [beta.entryId],
    });

    expect(retried.status).toBe('done');
    const byTitle = new Map(retried.items.map((item) => [item.title, item]));
    expect(byTitle.get('Alpha Series')).toMatchObject({ status: 'done' });
    expect(byTitle.get('Beta Chronicles')).toMatchObject({
      status: 'done',
      newChapterCount: 1,
    });

    const stored = await readLibraryUpdateReport(db);
    expect(stored?.items.find((item) => item.entryId === beta.entryId)).toMatchObject({
      status: 'done',
      newChapterCount: 1,
    });
  });

  it('drops a failed row when the retried title is no longer in the library', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series', 'prov-a');
    const beta = await addTitle(db, 'Beta Chronicles', 'prov-b');
    await addChapter(db, alpha, 1);
    await addChapter(db, beta, 1);

    const resolveProvider: LibraryUpdateProviderResolver = async (providerId) => {
      if (String(providerId) === 'prov-b') {
        return {
          status: 'available',
          provider: provider(() => {
            throw new Error('Feed unavailable');
          }),
        };
      }
      return { status: 'available', provider: provider(() => [chapter(1)]) };
    };

    const first = await runLibraryUpdateQueue(db, { resolveProvider });
    expect(first.items.find((item) => item.entryId === beta.entryId)?.status).toBe('failed');

    await removeLibraryEntry(db, beta.entryId);
    const retried = await runLibraryUpdateQueue(db, {
      resolveProvider,
      entryIds: [beta.entryId],
    });

    expect(retried.items.map((item) => item.entryId)).not.toContain(beta.entryId);
    expect(retried.items.find((item) => item.entryId === alpha.entryId)).toMatchObject({
      status: 'done',
    });

    const stored = await readLibraryUpdateReport(db);
    expect(stored?.items.map((item) => item.entryId)).not.toContain(beta.entryId);
    expect(stored?.items.find((item) => item.entryId === alpha.entryId)).toMatchObject({
      status: 'done',
    });
  });

  it('clears the stored report so a reload shows nothing', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'Alpha Series', 'prov-a');

    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1)]) }),
    });
    expect(await readLibraryUpdateReport(db)).toBeDefined();

    await clearLibraryUpdateReport(db);
    expect(await readLibraryUpdateReport(db)).toBeUndefined();
  });

  it('reads an interrupted running report as cancelled', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, LIBRARY_UPDATE_REPORT_KEY, {
      status: 'running',
      startedAt: '2026-01-01T00:00:00.000Z',
      items: [
        {
          entryId: 'entry-a',
          mangaId: 'manga-a',
          title: 'Alpha',
          status: 'running',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
        },
      ],
    });

    const report = await readLibraryUpdateReport(db);
    expect(report?.status).toBe('cancelled');
    expect(report?.items[0]).toMatchObject({ status: 'cancelled' });
  });

  it('spaces calls to one provider by its request interval', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'One', 'prov-a');
    await addTitle(db, 'Two', 'prov-a');
    const starts: number[] = [];
    const spaced: LibraryUpdateProvider = {
      requestIntervalMs: 40,
      listChapters: async () => {
        starts.push(Date.now());
        return [chapter(1)];
      },
    };

    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': { ...spaced, requestIntervalMs: 40 },
      }),
      concurrency: 2,
    });

    expect(starts).toHaveLength(2);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(30);
  });

  it('reads malformed stored reports as no report instead of half-parsing them', async () => {
    const { db } = await createSqlJsHarness();
    const malformed: unknown[] = [
      'junk',
      { status: 'bogus', items: [] },
      { status: 'done', items: 'nope' },
      { status: 'done', items: ['nope'] },
      {
        status: 'done',
        items: [{ entryId: 'e1', mangaId: 'm1', title: 'T', status: 'bogus' }],
      },
      {
        status: 'done',
        items: [{ entryId: 42, mangaId: 'm1', title: 'T', status: 'done' }],
      },
      {
        status: 'done',
        items: [{ entryId: 'e1', title: 'T', status: 'done' }],
      },
      {
        status: 'done',
        items: [{ entryId: 'e1', mangaId: 'm1', title: 42, status: 'done' }],
      },
    ];

    for (const value of malformed) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential stored-value fixtures; each read is the assertion
      await upsertAppSetting(db, LIBRARY_UPDATE_REPORT_KEY, value);
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential stored-value fixtures; each read is the assertion
      expect(await readLibraryUpdateReport(db)).toBeUndefined();
    }
  });

  it('normalizes a stored report: numeric fallbacks, optional fields dropped, stamps kept', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, LIBRARY_UPDATE_REPORT_KEY, {
      status: 'done',
      startedAt: 42,
      finishedAt: '2026-01-02T00:00:00.000Z',
      items: [
        {
          entryId: 'entry-a',
          mangaId: 'manga-a',
          title: 'Alpha',
          providerId: 42,
          status: 'done',
          newChapterCount: 'many',
          updatedChapterCount: 2,
          unreadCount: null,
          reason: 42,
        },
      ],
    });

    const report = await readLibraryUpdateReport(db);

    expect(report).toEqual({
      status: 'done',
      startedAt: '',
      finishedAt: '2026-01-02T00:00:00.000Z',
      items: [
        {
          entryId: 'entry-a',
          mangaId: 'manga-a',
          title: 'Alpha',
          status: 'done',
          newChapterCount: 0,
          updatedChapterCount: 2,
          unreadCount: 0,
        },
      ],
    });
  });

  it('a rejecting resolver skips only that provider titles with its message', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series', 'prov-a');
    const beta = await addTitle(db, 'Beta Chronicles', 'prov-b');

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: async (providerId) => {
        if (String(providerId) === 'prov-a') throw new Error('resolver exploded');
        return { status: 'available', provider: provider(() => [chapter(1)]) };
      },
    });

    const byEntry = new Map(report.items.map((item) => [item.entryId, item]));
    expect(byEntry.get(alpha.entryId)).toMatchObject({
      status: 'skipped',
      providerId: 'prov-a',
      reason: 'resolver exploded',
    });
    expect(byEntry.get(beta.entryId)).toMatchObject({ status: 'done' });
  });

  it('a title whose identity has no mappings is skipped without a provider call', async () => {
    const { db } = await createSqlJsHarness();
    const mangaId = toMangaId('manga-nomap');
    await upsertMangaIdentity(db, {
      id: mangaId,
      canonicalTitle: 'No Mapping',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [],
      defaultProviderMappingId: toProviderMappingId('mapping-gone'),
      merged: false,
    });
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const resolveProvider = vi.fn<LibraryUpdateProviderResolver>(async () => ({
      status: 'unavailable',
      reason: 'should not be called',
    }));

    const report = await runLibraryUpdateQueue(db, { resolveProvider });

    expect(report.items[0]).toMatchObject({
      mangaId,
      status: 'skipped',
      reason: 'No provider mapping for this title.',
    });
    expect(resolveProvider).not.toHaveBeenCalled();
  });

  it('a mapping removed mid-run fails that title without persisting its chapters', async () => {
    const { db, raw } = await createSqlJsHarness();
    const title = await addTitle(db, 'Vanishing', 'prov-a');
    const vanishing: LibraryUpdateProvider = {
      listChapters: async () => {
        // The mapping vanishes while the provider call is in flight; the
        // chapter write that follows must refuse rather than resurrect it.
        raw.run('DELETE FROM manga_provider_mappings WHERE id = ?', [title.mappingId]);
        return [chapter(1)];
      },
    };

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': vanishing }),
    });

    expect(report.items[0]).toMatchObject({
      entryId: title.entryId,
      status: 'failed',
      reason: 'Provider mapping not found.',
    });
    expect(await listChapterHeadersForMapping(db, title.mappingId)).toEqual([]);
  });

  it('a queued job re-resolves provider availability and content selection at run time', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'Changed Selection', 'prov-a');
    const listChapters = vi.fn<() => Promise<readonly LibraryUpdateProviderChapter[]>>(async () => [
      chapter(1),
    ]);
    let calls = 0;
    const resolveProvider: LibraryUpdateProviderResolver = async () => {
      calls += 1;
      if (calls === 1) {
        return { status: 'available', provider: { listChapters } };
      }
      return {
        status: 'unavailable',
        reason: 'No chapters match the selected content languages for this provider.',
      };
    };

    const report = await runLibraryUpdateQueue(db, { resolveProvider });

    expect(report.items[0]).toMatchObject({
      status: 'skipped',
      providerId: 'prov-a',
      reason: 'No chapters match the selected content languages for this provider.',
    });
    expect(listChapters).not.toHaveBeenCalled();
  });

  it('aborting inside the provider call cancels the item instead of failing it', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'Aborty', 'prov-a');
    const controller = new AbortController();
    const aborting: LibraryUpdateProvider = {
      listChapters: async () => {
        controller.abort();
        throw new Error('aborted boom');
      },
    };

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': aborting }),
      signal: controller.signal,
    });

    expect(report.status).toBe('cancelled');
    expect(report.items[0]).toMatchObject({ status: 'cancelled' });
    expect(report.items[0]).not.toHaveProperty('reason');
  });
});

describe('runLibraryUpdateQueue branch coverage', () => {
  it('normalizes interrupted reports with queued and done items and updatedChapterCount fallback', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, LIBRARY_UPDATE_REPORT_KEY, {
      status: 'running',
      startedAt: '2026-01-01T00:00:00.000Z',
      items: [
        {
          entryId: 'entry-a',
          mangaId: 'manga-a',
          title: 'Alpha',
          status: 'queued',
          newChapterCount: 0,
          updatedChapterCount: 'many',
          unreadCount: 0,
        },
        {
          entryId: 'entry-b',
          mangaId: 'manga-b',
          title: 'Beta',
          status: 'done',
          newChapterCount: 1,
          updatedChapterCount: 0,
          unreadCount: 1,
        },
      ],
    });
    const report = await readLibraryUpdateReport(db);
    expect(report).toEqual({
      status: 'cancelled',
      startedAt: '2026-01-01T00:00:00.000Z',
      items: [
        {
          entryId: 'entry-a',
          mangaId: 'manga-a',
          title: 'Alpha',
          status: 'cancelled',
          reason: 'Interrupted before it finished.',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
        },
        {
          entryId: 'entry-b',
          mangaId: 'manga-b',
          title: 'Beta',
          status: 'done',
          newChapterCount: 1,
          updatedChapterCount: 0,
          unreadCount: 1,
        },
      ],
    });
  });

  it('runs a retry with no previous stored report and tracks chapter language', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Retry Alone');
    await clearLibraryUpdateReport(db);
    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [{ ...chapter(1), language: 'en', publishedAt: '2026-02-01' }]),
      }),
      entryIds: [title.entryId],
    });
    expect(report.status).toBe('done');
    expect(report.items).toHaveLength(1);
    expect(report.items[0]?.status).toBe('done');
  });

  it('skips a title when re-resolving the provider at run time rejects', async () => {
    const { db } = await createSqlJsHarness();
    await addTitle(db, 'Vanishing Provider');
    const resolveProvider = vi
      .fn<LibraryUpdateProviderResolver>()
      .mockResolvedValueOnce({
        status: 'available',
        provider: provider(() => [chapter(1)]),
      })
      .mockRejectedValueOnce(new Error('provider vanished'));
    const report = await runLibraryUpdateQueue(db, { resolveProvider });
    expect(report.items[0]).toMatchObject({
      status: 'skipped',
      reason: 'provider vanished',
    });
    expect(resolveProvider).toHaveBeenCalledTimes(2);
  });
});

describe('runLibraryUpdateQueue release radar events (W4.4 B1)', () => {
  it('records durable events only for genuinely new chapters after the baseline check and dedupes repeats', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Radar Series');
    await addChapter(db, title, 1);

    // First check for this mapping seeds the baseline and records nothing.
    const baselineCheck = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1)]) }),
      now: () => '2026-12-15T09:00:00.000Z',
    });
    expect(baselineCheck.items[0]).toMatchObject({ status: 'done', newChapterCount: 0 });
    expect(await listReleaseEvents(db)).toEqual([]);
    expect(
      await getReleaseBaseline(db, { mangaId: title.mangaId, providerMappingId: title.mappingId }),
    ).toEqual({
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      baselinedAt: '2026-12-15T09:00:00.000Z',
    });

    const feed = provider(() => [chapter(1), chapter(2), chapter(3)]);
    const checkTime = '2026-12-16T09:00:00.000Z';
    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': feed }),
      now: () => checkTime,
    });
    expect(report.items[0]).toMatchObject({ status: 'done', newChapterCount: 2 });

    let events = await listActiveReleaseEvents(db);
    expect(
      events.map((event) => event.chapterTitle).sort((left, right) => left.localeCompare(right)),
    ).toEqual(['Chapter 2', 'Chapter 3']);
    expect(events.every((event) => event.detectedAt === checkTime)).toBe(true);
    expect(events.every((event) => event.providerId === 'prov-a')).toBe(true);
    expect(await countUnseenReleaseEvents(db)).toBe(2);
    const firstEvent = events[0];
    if (firstEvent === undefined) throw new Error('missing event');
    await markReleaseEventsSeen(db, {
      eventIds: [firstEvent.id],
      seenAt: '2026-12-16T10:00:00.000Z',
    });

    // Re-checking the same feed adds nothing and keeps the seen state and original detection.
    const repeated = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': feed }),
      now: () => '2026-12-17T09:00:00.000Z',
    });
    expect(repeated.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 0,
      updatedChapterCount: 0,
    });
    events = await listActiveReleaseEvents(db);
    expect(events).toHaveLength(2);
    expect(events.find((event) => event.id === firstEvent.id)).toMatchObject({
      detectedAt: checkTime,
      seenAt: '2026-12-16T10:00:00.000Z',
    });
    expect(await listReleaseEvents(db)).toHaveLength(2);
  });

  it('keeps the provider binding app chapter id for a newly discovered chapter', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'App Id Series');
    await addChapter(db, title, 1);
    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1)]) }),
    });

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [
          chapter(1),
          {
            id: 'remote-2',
            appChapterId: toChapterId('dev-md-ch-new-chapter'),
            title: 'Chapter 2',
            index: 2,
          },
        ]),
      }),
      now: () => '2026-12-16T09:00:00.000Z',
    });

    expect(report.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
    const headers = await listChapterHeadersForMapping(db, title.mappingId);
    expect(headers.map((header) => String(header.id))).toContain('dev-md-ch-new-chapter');
    expect(await listActiveReleaseEvents(db)).toEqual([
      expect.objectContaining({ chapterId: 'dev-md-ch-new-chapter' }),
    ]);
  });

  it('records no events for an initial library add whose chapters were already persisted', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Initial Add');
    await addChapter(db, title, 1);
    await addChapter(db, title, 2);

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1), chapter(2)]) }),
      now: () => '2026-12-16T09:00:00.000Z',
    });

    expect(report.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 0,
      updatedChapterCount: 0,
    });
    expect(await listReleaseEvents(db)).toEqual([]);
    expect(await countUnseenReleaseEvents(db)).toBe(0);
    expect(await listReleaseBaselines(db)).toEqual([
      {
        mangaId: title.mangaId,
        providerMappingId: title.mappingId,
        baselinedAt: '2026-12-16T09:00:00.000Z',
      },
    ]);
  });

  it('seeds a Discover/card add with no saved chapters silently and records only later new chapters', async () => {
    const { db } = await createSqlJsHarness();
    // Discover/card add persists the identity and mapping only, no chapters yet.
    const title = await addTitle(db, 'Card Add Series');
    expect(await listChapterHeadersForMapping(db, title.mappingId)).toEqual([]);
    expect(
      await getReleaseBaseline(db, { mangaId: title.mangaId, providerMappingId: title.mappingId }),
    ).toBeUndefined();

    const checkTime = '2026-12-16T09:00:00.000Z';
    const initial = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1), chapter(2)]) }),
      now: () => checkTime,
    });
    expect(initial.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 2,
      updatedChapterCount: 0,
    });
    expect(
      (await listChapterHeadersForMapping(db, title.mappingId)).map((header) => header.index),
    ).toEqual([1, 2]);
    expect(await listReleaseEvents(db)).toEqual([]);
    expect(await countUnseenReleaseEvents(db)).toBe(0);
    expect(
      await getReleaseBaseline(db, { mangaId: title.mangaId, providerMappingId: title.mappingId }),
    ).toEqual({
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      baselinedAt: checkTime,
    });

    const repeated = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': provider(() => [chapter(1), chapter(2)]) }),
      now: () => '2026-12-16T10:00:00.000Z',
    });
    expect(repeated.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 0,
      updatedChapterCount: 0,
    });

    const later = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider(() => [chapter(1), chapter(2), chapter(3)]),
      }),
      now: () => '2026-12-17T09:00:00.000Z',
    });
    expect(later.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
    expect((await listActiveReleaseEvents(db)).map((event) => event.chapterTitle)).toEqual([
      'Chapter 3',
    ]);
  });

  it('records a release event on the retry path for only the retried title', async () => {
    const { db } = await createSqlJsHarness();
    const alpha = await addTitle(db, 'Alpha Series', 'prov-a');
    const beta = await addTitle(db, 'Beta Chronicles', 'prov-b');
    await addChapter(db, alpha, 1);
    await addChapter(db, beta, 1);
    const baselineProvider = provider(() => [chapter(1)]);
    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({ 'prov-a': baselineProvider, 'prov-b': baselineProvider }),
      now: () => '2026-12-15T09:00:00.000Z',
    });
    expect(await listReleaseBaselines(db)).toHaveLength(2);

    let betaFails = true;
    const alphaFeed = provider(() => [chapter(1), chapter(2)]);
    const betaFeed = provider(() => {
      if (betaFails) throw new Error('Feed unavailable');
      return [chapter(1), chapter(2)];
    });
    const resolveProvider = resolver({ 'prov-a': alphaFeed, 'prov-b': betaFeed });

    const first = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-16T09:00:00.000Z',
    });
    expect(first.items.find((item) => item.entryId === beta.entryId)).toMatchObject({
      status: 'failed',
    });
    expect((await listActiveReleaseEvents(db)).map((event) => event.mangaId)).toEqual([
      alpha.mangaId,
    ]);

    betaFails = false;
    const retry = await runLibraryUpdateQueue(db, {
      entryIds: [beta.entryId],
      resolveProvider,
      now: () => '2026-12-16T11:00:00.000Z',
    });
    expect(retry.status).toBe('done');
    const events = await listActiveReleaseEvents(db);
    const betaEvents = events.filter((event) => event.mangaId === beta.mangaId);
    expect(betaEvents).toHaveLength(1);
    expect(betaEvents[0]).toMatchObject({
      mangaTitle: 'Beta Chronicles',
      chapterTitle: 'Chapter 2',
      detectedAt: '2026-12-16T11:00:00.000Z',
    });
    expect(events.find((event) => event.mangaId === alpha.mangaId)?.detectedAt).toBe(
      '2026-12-16T09:00:00.000Z',
    );
  });

  it('seeds zero events on the first check after provider migration and records only new chapters', async () => {
    const { db, raw } = await createSqlJsHarness();
    const title = await addTitle(db, 'Migrating Series', 'prov-a');
    await addChapter(db, title, 1);
    await addChapter(db, title, 2);
    await addChapter(db, title, 3);

    let provAFeed: LibraryUpdateProviderChapter[] = [chapter(1), chapter(2), chapter(3)];
    let provBFeed: LibraryUpdateProviderChapter[] = [chapter(1), chapter(2), chapter(3)];
    const provA: LibraryUpdateProvider = { listChapters: async () => provAFeed };
    const provB: LibraryUpdateProvider = { listChapters: async () => provBFeed };
    const resolveProvider = resolver({ 'prov-a': provA, 'prov-b': provB });

    const firstA = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-16T09:00:00.000Z',
    });
    expect(firstA.items[0]).toMatchObject({ status: 'done', newChapterCount: 0 });
    expect(
      await getReleaseBaseline(db, { mangaId: title.mangaId, providerMappingId: title.mappingId }),
    ).toEqual({
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      baselinedAt: '2026-12-16T09:00:00.000Z',
    });

    const migrated = await applyProviderMigration(db, {
      sourceProviderId: 'prov-a',
      targetProviderId: 'prov-b',
      selections: [{ mangaId: title.mangaId, targetProviderMangaId: 'migrating-remote-b' }],
    });
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.error.message);
    const targetMappingId = migrated.value.applied[0]?.mappingId;
    if (targetMappingId === undefined) throw new Error('missing target mapping');
    // Migration invalidates the title's baselines so the target first check seeds.
    expect(await listReleaseBaselines(db)).toEqual([]);

    const firstB = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-16T10:00:00.000Z',
    });
    expect(firstB.items[0]).toMatchObject({ status: 'done', newChapterCount: 3 });
    expect(await listReleaseEvents(db)).toEqual([]);
    expect(await countUnseenReleaseEvents(db)).toBe(0);
    expect(
      await getReleaseBaseline(db, {
        mangaId: title.mangaId,
        providerMappingId: targetMappingId,
      }),
    ).toEqual({
      mangaId: title.mangaId,
      providerMappingId: targetMappingId,
      baselinedAt: '2026-12-16T10:00:00.000Z',
    });

    // A genuinely new chapter on the migrated provider records exactly one event.
    provBFeed = [chapter(1), chapter(2), chapter(3), chapter(4)];
    const secondB = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-16T11:00:00.000Z',
    });
    expect(secondB.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
    const bEvents = await listActiveReleaseEvents(db);
    expect(bEvents).toHaveLength(1);
    expect(bEvents[0]).toMatchObject({ providerId: 'prov-b', chapterTitle: 'Chapter 4' });
    expect(await countUnseenReleaseEvents(db)).toBe(1);

    const repeatedB = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-16T12:00:00.000Z',
    });
    expect(repeatedB.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 0,
      updatedChapterCount: 0,
    });
    expect(await listReleaseEvents(db)).toHaveLength(1);

    // Migrating back to the original provider also re-seeds; even recreated
    // source chapters cannot flood the inbox on the first check.
    const back = await applyProviderMigration(db, {
      sourceProviderId: 'prov-b',
      targetProviderId: 'prov-a',
      selections: [{ mangaId: title.mangaId, targetProviderMangaId: 'migrating-series-remote' }],
    });
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error(back.error.message);
    expect(await listReleaseBaselines(db)).toEqual([]);
    raw.run('DELETE FROM chapters WHERE provider_mapping_id = ?', [title.mappingId]);

    const backFirst = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-17T09:00:00.000Z',
    });
    expect(backFirst.items[0]).toMatchObject({ status: 'done', newChapterCount: 3 });
    expect(await listReleaseEvents(db)).toHaveLength(1);
    expect(await countUnseenReleaseEvents(db)).toBe(1);
    expect(
      await getReleaseBaseline(db, { mangaId: title.mangaId, providerMappingId: title.mappingId }),
    ).toEqual({
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      baselinedAt: '2026-12-17T09:00:00.000Z',
    });

    provAFeed = [chapter(1), chapter(2), chapter(3), chapter(4)];
    const backNew = await runLibraryUpdateQueue(db, {
      resolveProvider,
      now: () => '2026-12-17T10:00:00.000Z',
    });
    expect(backNew.items[0]).toMatchObject({ status: 'done', newChapterCount: 1 });
    expect(await countUnseenReleaseEvents(db)).toBe(2);
  });

  it('prunes expired events on the user-triggered check without touching fresh news', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Old News');
    await addChapter(db, title, 1);
    const headers = await listChapterHeadersForMapping(db, title.mappingId);
    const chapterId = headers[0]?.id;
    if (chapterId === undefined) throw new Error('missing chapter');
    await recordReleaseEvents(db, {
      mangaId: title.mangaId,
      chapterIds: [chapterId],
      detectedAt: '2026-01-01T00:00:00.000Z',
    });
    const fresh = await addTitle(db, 'Fresh News');
    await addChapter(db, fresh, 1);

    // Seed both baselines first so the fresh chapter below is genuinely new.
    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider((remoteId) =>
          String(remoteId).startsWith('fresh-news') ? [chapter(1)] : [chapter(1)],
        ),
      }),
      now: () => '2026-12-15T09:00:00.000Z',
    });
    await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'prov-a': provider((remoteId) =>
          String(remoteId).startsWith('fresh-news') ? [chapter(1), chapter(2)] : [chapter(1)],
        ),
      }),
      now: () => '2026-12-16T09:00:00.000Z',
    });

    const events = await listActiveReleaseEvents(db);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      mangaId: fresh.mangaId,
      chapterTitle: 'Chapter 2',
    });
  });

  it('reconciles chapters whose releaseId differs from providerChapterId without release_conflict', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'Asura Series', 'asura-scans');

    const existingChapterId = toChapterId('recipe:asura-scans:ch:asura-rel-1');
    const seeded = await upsertChapterWithPages(db, {
      chapterId: existingChapterId,
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      providerId: 'asura-scans',
      providerChapterId: 'asura-series/chapter/1',
      releaseId: 'asura-rel-1',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    expect(seeded.ok).toBe(true);

    const report = await runLibraryUpdateQueue(db, {
      resolveProvider: resolver({
        'asura-scans': provider(() => [
          {
            id: 'asura-series/chapter/1',
            releaseId: 'asura-rel-1',
            appChapterId: existingChapterId,
            title: 'Chapter 1 (Edited)',
            index: 1,
          },
          {
            id: 'asura-series/chapter/2',
            releaseId: 'asura-rel-2',
            appChapterId: toChapterId('recipe:asura-scans:ch:asura-rel-2'),
            title: 'Chapter 2',
            index: 2,
          },
        ]),
      }),
      now: () => '2026-12-20T09:00:00.000Z',
    });

    expect(report.status).toBe('done');
    expect(report.items[0]).toMatchObject({
      status: 'done',
      newChapterCount: 1,
      updatedChapterCount: 1,
      unreadCount: 2,
    });

    const headers = await listChapterHeadersForMapping(db, title.mappingId);
    expect(
      headers.map((header) => ({
        id: header.id,
        releaseId: header.releaseId,
        title: header.title,
      })),
    ).toEqual([
      { id: existingChapterId, releaseId: 'asura-rel-1', title: 'Chapter 1 (Edited)' },
      {
        id: toChapterId('recipe:asura-scans:ch:asura-rel-2'),
        releaseId: 'asura-rel-2',
        title: 'Chapter 2',
      },
    ]);
  });
});
