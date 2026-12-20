// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  createMangaIdentityWithInitialMapping,
  getLibraryEntryForManga,
  upsertAppSetting,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { libraryQueryKeys, type MangaDetailData } from '@/features/library';
import {
  toLibraryEntryId,
  toProviderId,
  toMangaId,
  toProviderMangaId,
  toProviderMappingId,
  createAppError,
  type MangaId,
} from '@app/shared';

import {
  MAX_MANGA_REFRESH_JOBS,
  MANGA_REFRESH_QUEUE_KEY,
  drainMangaRefreshQueue,
  enqueueMangaRefresh,
  hasMangaRefreshJob,
  mangaRefreshBackoffMs,
  readMangaRefreshQueue,
  startMangaRefreshQueue,
} from '../manga-refresh-queue.js';
import { createAddToLibraryMutationOptions } from '../../queries/library-mutation-options.js';

const mangaId = toMangaId('manga-refresh-1');
const mappingId = toProviderMappingId('mapping-refresh-1');

function detailFor(id: MangaId): MangaDetailData {
  return {
    manga: {
      id,
      canonicalTitle: 'Refresh Target',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('prov-a'),
          providerMangaId: toProviderMangaId('remote-1'),
        },
      ],
      defaultProviderMappingId: mappingId,
      merged: false,
    },
    chapters: [],
    libraryEntry: undefined,
    continueChapterId: undefined,
  };
}

async function seedIdentity(db: Parameters<typeof enqueueMangaRefresh>[0]) {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Refresh Target',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'remote-1',
  });
  if (!created.ok) throw new Error(created.error.message);
  return created.value.mangaId;
}

describe('manga refresh queue', () => {
  it('dedupes by manga, keeping one job and its attempt count', async () => {
    const { db } = await createSqlJsHarness();

    await enqueueMangaRefresh(db, mangaId, 'detail');
    await enqueueMangaRefresh(db, mangaId, 'add');
    await enqueueMangaRefresh(db, mangaId, 'add');

    const jobs = await readMangaRefreshQueue(db);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ mangaId, reason: 'add', attempts: 0 });
  });

  it('bounds the queue by dropping the oldest jobs', async () => {
    const { db } = await createSqlJsHarness();

    for (let index = 0; index < MAX_MANGA_REFRESH_JOBS + 5; index += 1) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded unit fixture; ordering is the assertion
      await enqueueMangaRefresh(db, toMangaId(`manga-${index}`), 'add');
    }

    const jobs = await readMangaRefreshQueue(db);
    expect(jobs).toHaveLength(MAX_MANGA_REFRESH_JOBS);
    expect(jobs[0]?.mangaId).toBe('manga-5');
    expect(jobs.at(-1)?.mangaId).toBe(`manga-${MAX_MANGA_REFRESH_JOBS + 4}`);
  });

  it('backs off exponentially and caps the wait', () => {
    expect(mangaRefreshBackoffMs(0)).toBe(0);
    expect(mangaRefreshBackoffMs(1)).toBe(15_000);
    expect(mangaRefreshBackoffMs(2)).toBe(30_000);
    expect(mangaRefreshBackoffMs(3)).toBe(60_000);
    expect(mangaRefreshBackoffMs(20)).toBe(30 * 60_000);
  });

  it('removes the job and writes the refreshed detail into the open cache on success', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), null);
    await enqueueMangaRefresh(db, mangaId, 'detail');

    const refreshed = detailFor(mangaId);
    await drainMangaRefreshQueue(db, queryClient, {}, { refresh: async () => refreshed });

    expect(await readMangaRefreshQueue(db)).toEqual([]);
    expect(queryClient.getQueryData(libraryQueryKeys.detail(mangaId))).toEqual(refreshed);
  });

  it('keeps the job with backoff and logs when the provider fails', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    const refresh = vi.fn<(db: unknown, id: MangaId) => Promise<MangaDetailData | null>>(
      async () => {
        throw new Error('provider offline');
      },
    );
    await enqueueMangaRefresh(db, mangaId, 'detail', () => 1_000);

    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 1_000 });

    const [job] = await readMangaRefreshQueue(db);
    expect(job).toMatchObject({ mangaId, attempts: 1 });
    expect(job?.nextAttemptAt).toBe(new Date(16_000).toISOString());
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: 'provider offline' }));

    // The stored backoff is respected: a due-time drain does not call again.
    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 1_001 });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('resumes a persisted job after a reload and clears it once the provider recovers', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    await enqueueMangaRefresh(db, mangaId, 'add');

    // A reload only keeps the settings row; a fresh read is the resume point.
    const resumed = await readMangaRefreshQueue(db);
    expect(resumed.map((job) => job.mangaId)).toEqual([mangaId]);

    await drainMangaRefreshQueue(
      db,
      queryClient,
      { force: true },
      { refresh: async () => detailFor(mangaId) },
    );

    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('reads an unknown version or malformed row as an empty queue', async () => {
    const { db } = await createSqlJsHarness();

    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, {
      version: 99,
      jobs: [{ mangaId, reason: 'detail', enqueuedAt: 'now', attempts: 0 }],
    });
    expect(await readMangaRefreshQueue(db)).toEqual([]);

    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, 'not a queue');
    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('Given an offline add, When the provider fails, Then the local entry and the queued refresh both survive', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const targetId = await seedIdentity(db);
    const log = vi.fn<(error: unknown) => void>();

    const options = createAddToLibraryMutationOptions(db, queryClient, targetId);
    await options.mutationFn(toLibraryEntryId('entry-offline'));

    expect(await getLibraryEntryForManga(db, targetId)).toBeDefined();
    expect(await readMangaRefreshQueue(db)).toHaveLength(1);

    await drainMangaRefreshQueue(
      db,
      queryClient,
      {},
      {
        log,
        refresh: async () => {
          throw new Error('provider offline');
        },
      },
    );

    // The entry is durable and the job is still queued for the next drain.
    expect(await getLibraryEntryForManga(db, targetId)).toBeDefined();
    expect((await readMangaRefreshQueue(db))[0]).toMatchObject({ mangaId: targetId, attempts: 1 });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('marks a job exhausted after the attempt limit and only a forced drain retries it', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    const refresh = vi.fn<(db: unknown, id: MangaId) => Promise<MangaDetailData | null>>(
      async () => {
        throw new Error('still offline');
      },
    );
    await enqueueMangaRefresh(db, mangaId, 'detail');

    for (let attempt = 0; attempt < 5; attempt += 1) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- the attempt count and exhaustion flag are the assertion
      await drainMangaRefreshQueue(
        db,
        queryClient,
        { force: true },
        { refresh, log, now: () => 1_000 },
      );
    }

    const [job] = await readMangaRefreshQueue(db);
    expect(job?.attempts).toBe(5);
    expect(job?.exhausted).toBe(true);

    // A normal drain respects the limit and stays quiet.
    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 2_000 });
    expect(refresh).toHaveBeenCalledTimes(5);

    // Startup/reconnect is a fresh chance and can clear it.
    await drainMangaRefreshQueue(
      db,
      queryClient,
      { force: true },
      { refresh: async () => detailFor(mangaId), log, now: () => 3_000 },
    );
    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('hasMangaRefreshJob answers from the stored queue', async () => {
    const { db } = await createSqlJsHarness();

    expect(await hasMangaRefreshJob(db, mangaId)).toBe(false);
    await enqueueMangaRefresh(db, mangaId, 'detail');
    expect(await hasMangaRefreshJob(db, mangaId)).toBe(true);
    expect(await hasMangaRefreshJob(db, toMangaId('manga-other'))).toBe(false);
  });

  it('re-enqueueing an exhausted job resets its attempts but keeps its position stamp', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, {
      version: 1,
      jobs: [
        {
          mangaId: 'manga-before',
          reason: 'detail',
          enqueuedAt: '2026-01-01T00:00:00.000Z',
          attempts: 0,
        },
        {
          mangaId,
          reason: 'detail',
          enqueuedAt: '2026-01-02T00:00:00.000Z',
          attempts: 5,
          nextAttemptAt: '2026-01-03T00:00:00.000Z',
          exhausted: true,
        },
      ],
    });

    await enqueueMangaRefresh(db, mangaId, 'add');

    const jobs = await readMangaRefreshQueue(db);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]).toEqual({
      mangaId,
      reason: 'add',
      enqueuedAt: '2026-01-02T00:00:00.000Z',
      attempts: 0,
    });
  });

  it('a stored document longer than the cap reads back bounded to the newest window', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, {
      version: 1,
      jobs: Array.from({ length: MAX_MANGA_REFRESH_JOBS + 5 }, (_, index) => ({
        mangaId: `manga-${index}`,
        reason: 'detail',
        enqueuedAt: '2026-01-01T00:00:00.000Z',
        attempts: 0,
      })),
    });

    const jobs = await readMangaRefreshQueue(db);

    expect(jobs).toHaveLength(MAX_MANGA_REFRESH_JOBS);
    expect(jobs[0]?.mangaId).toBe('manga-5');
  });

  it('draining for one manga leaves the other queued jobs untouched', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const other = toMangaId('manga-other');
    await enqueueMangaRefresh(db, mangaId, 'detail');
    await enqueueMangaRefresh(db, other, 'detail');
    const refresh = vi.fn<(_db: unknown, id: MangaId) => Promise<unknown>>(
      async (_db: unknown, id: MangaId) => detailFor(id),
    );

    await drainMangaRefreshQueue(db, queryClient, { mangaId: other }, { refresh });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(db, other, undefined);
    expect((await readMangaRefreshQueue(db)).map((job) => job.mangaId)).toEqual([mangaId]);
  });

  it('a null refresh result retires the job without touching the query cache', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const setQueryData = vi.spyOn(queryClient, 'setQueryData');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    await enqueueMangaRefresh(db, mangaId, 'detail');

    await drainMangaRefreshQueue(db, queryClient, {}, { refresh: async () => null });

    expect(await readMangaRefreshQueue(db)).toEqual([]);
    expect(setQueryData).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('a successful refresh without an open detail query still invalidates the library', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const setQueryData = vi.spyOn(queryClient, 'setQueryData');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    await enqueueMangaRefresh(db, mangaId, 'detail');

    await drainMangaRefreshQueue(db, queryClient, {}, { refresh: async () => detailFor(mangaId) });

    expect(await readMangaRefreshQueue(db)).toEqual([]);
    expect(setQueryData).not.toHaveBeenCalledWith(
      libraryQueryKeys.detail(mangaId),
      expect.anything(),
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: libraryQueryKeys.all,
      refetchType: 'none',
    });
  });

  it('a job retired during its provider call is not resurrected by the failure record', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    await enqueueMangaRefresh(db, mangaId, 'detail');
    const refresh = async () => {
      await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, { version: 1, jobs: [] });
      throw new Error('provider offline');
    };

    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 1_000 });

    expect(await readMangaRefreshQueue(db)).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('aborting during a successful refresh keeps its job and stops the drain', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const other = toMangaId('manga-other');
    await enqueueMangaRefresh(db, mangaId, 'detail');
    await enqueueMangaRefresh(db, other, 'detail');
    const controller = new AbortController();
    const refresh = vi.fn<(_db: unknown, id: MangaId) => Promise<unknown>>(
      async (_db: unknown, id: MangaId) => {
        controller.abort();
        return detailFor(id);
      },
    );

    await drainMangaRefreshQueue(db, queryClient, { signal: controller.signal }, { refresh });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await readMangaRefreshQueue(db)).toHaveLength(2);
  });

  it('concurrent drains serialize: the second sees the emptied queue instead of double-calling', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    await enqueueMangaRefresh(db, mangaId, 'detail');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const refresh = vi.fn<(_db: unknown, id: MangaId) => Promise<unknown>>(
      async (_db: unknown, id: MangaId) => {
        await gate;
        return detailFor(id);
      },
    );

    const first = drainMangaRefreshQueue(db, queryClient, {}, { refresh });
    const second = drainMangaRefreshQueue(db, queryClient, {}, { refresh });
    release();
    await Promise.all([first, second]);

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('the default refresh path retires the job when no provider binding claims the title', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    const targetId = await seedIdentity(db);
    await enqueueMangaRefresh(db, targetId, 'detail');

    await drainMangaRefreshQueue(db, queryClient, {}, { log });

    expect(await readMangaRefreshQueue(db)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('starting the queue without a window is a harmless no-op', () => {
    const stop = startMangaRefreshQueue({} as never, new QueryClient());

    expect(stop).toBeTypeOf('function');
    expect(() => stop()).not.toThrow();
  });

  it('leaves the job untouched when the drain is cancelled', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const refresh = vi.fn<(db: unknown, id: MangaId) => Promise<MangaDetailData | null>>(
      async (_db, id) => detailFor(id),
    );
    await enqueueMangaRefresh(db, mangaId, 'detail');

    const controller = new AbortController();
    controller.abort();
    await drainMangaRefreshQueue(db, queryClient, { signal: controller.signal }, { refresh });

    expect(refresh).not.toHaveBeenCalled();
    expect(await readMangaRefreshQueue(db)).toHaveLength(1);
  });

  it('Given a gateway 429, Then the job keeps its attempts and honors retry-after even on force drains', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    const rateLimited = createAppError({
      code: 'platform.gateway-refused',
      message: 'Your shared gateway allowance is used up. Try again in 90s.',
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        source: 'gateway_quota',
        scope: 'user_rate',
        retryAfterMs: 90_000,
        retryAfterSeconds: 90,
      },
    });
    const refresh = vi
      .fn<(db: unknown, id: MangaId) => Promise<MangaDetailData | null>>()
      .mockRejectedValueOnce(rateLimited)
      .mockResolvedValueOnce(detailFor(mangaId));
    await enqueueMangaRefresh(db, mangaId, 'detail');

    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 1_000 });

    const [job] = await readMangaRefreshQueue(db);
    expect(job).toMatchObject({
      mangaId,
      attempts: 0,
      rateLimited: true,
      nextAttemptAt: new Date(91_000).toISOString(),
    });
    expect(job?.exhausted).toBeUndefined();
    expect(log).toHaveBeenCalledWith(rateLimited);

    // Online/startup use force; a rate-limited job must still wait its full horizon.
    await drainMangaRefreshQueue(
      db,
      queryClient,
      { force: true },
      { refresh, log, now: () => 2_000 },
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    await drainMangaRefreshQueue(db, queryClient, {}, { refresh, log, now: () => 5_000 });
    expect(refresh).toHaveBeenCalledTimes(1);

    // Once the horizon passes the job runs and retires cleanly.
    await drainMangaRefreshQueue(
      db,
      queryClient,
      { force: true },
      { refresh, log, now: () => 91_000 },
    );
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('Given an ordinary transient failure after a rate limit, Then attempts still count and exhaust', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const log = vi.fn<(error: unknown) => void>();
    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, {
      version: 1,
      jobs: [
        {
          mangaId,
          reason: 'detail',
          enqueuedAt: '2026-01-01T00:00:00.000Z',
          attempts: 4,
          nextAttemptAt: '2026-01-01T00:00:00.000Z',
          rateLimited: true,
        },
      ],
    });
    const refresh = vi.fn<(...args: never[]) => Promise<unknown>>(async () => {
      throw new Error('provider offline');
    });

    await drainMangaRefreshQueue(
      db,
      queryClient,
      {},
      {
        refresh: refresh as never,
        log,
        now: () => Date.parse('2026-01-02T00:00:00.000Z'),
      },
    );

    const [job] = await readMangaRefreshQueue(db);
    expect(job?.attempts).toBe(5);
    expect(job?.exhausted).toBe(true);
    expect(job?.rateLimited).toBe(false);
  });

  it('online event force-drains due jobs but not a rate-limited job before its retry-after', async () => {
    const { db } = await createSqlJsHarness();
    const queryClient = new QueryClient();
    const future = new Date(Date.now() + 5 * 60_000).toISOString();
    await upsertAppSetting(db, MANGA_REFRESH_QUEUE_KEY, {
      version: 1,
      jobs: [
        {
          mangaId,
          reason: 'detail',
          enqueuedAt: '2026-01-01T00:00:00.000Z',
          attempts: 0,
          nextAttemptAt: future,
          rateLimited: true,
        },
      ],
    });
    const added: string[] = [];
    const removed: string[] = [];
    const originalAdd = (globalThis as { addEventListener?: unknown }).addEventListener;
    const originalRemove = (globalThis as { removeEventListener?: unknown }).removeEventListener;
    try {
      (globalThis as Record<string, unknown>).addEventListener = (type: string) => {
        added.push(type);
      };
      (globalThis as Record<string, unknown>).removeEventListener = (type: string) => {
        removed.push(type);
      };
      vi.stubGlobal('window', {});
      const stop = startMangaRefreshQueue(db, queryClient);
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(added).toEqual(['online']);
      // The initial online/startup drain respected the parked horizon.
      expect(await readMangaRefreshQueue(db)).toHaveLength(1);
      stop();
      expect(removed).toEqual(['online']);
    } finally {
      if (originalAdd === undefined) {
        delete (globalThis as Record<string, unknown>).addEventListener;
      } else {
        (globalThis as Record<string, unknown>).addEventListener = originalAdd;
      }
      if (originalRemove === undefined) {
        delete (globalThis as Record<string, unknown>).removeEventListener;
      } else {
        (globalThis as Record<string, unknown>).removeEventListener = originalRemove;
      }
      vi.unstubAllGlobals();
    }
  });
});
