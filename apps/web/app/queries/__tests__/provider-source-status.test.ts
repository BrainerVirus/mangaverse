// @vitest-environment node
import {
  createMangaIdentityWithInitialMapping,
  upsertChapterWithPages,
  type AppDrizzleDb,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { isSourceBroken, loadSourceStatuses, recordSourceFailure } from '@app/extensions';
import {
  createAppError,
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
} from '@app/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const binding = {
    providerId: 'fake',
    sections: [
      { id: 'latest', title: 'Latest', capability: 'discovery.latest', browse: 'browseLatest' },
    ],
    parseAppMangaId: () => 'remote-1',
    parseAppChapterId: () => 'remote-ch-1',
    toSearchIdentities: (items: unknown) => items,
    toMangaDetailData: () => ({}),
    toChapter: (_id: string, chapter: unknown) => chapter,
    toChapterPages: (_id: string, pages: unknown) => pages,
  };
  return { binding, provider: {} as Record<string, unknown> };
});

vi.mock('../../lib/provider-registry.js', () => ({
  resolveInstalledProvider: async () => mocks.provider,
  readInstalledExtensions: async () => [{ manifest: mocks.provider['manifest'], enabled: true }],
  canRunRecipeOnThisRuntime: () => true,
  listProviderBindings: () => [mocks.binding],
  getProviderBinding: () => mocks.binding,
  getBindingForChapterId: () => mocks.binding,
}));
// What happens to an answer after the provider gave it is not under test here.
vi.mock('../../lib/manga-detail-persist.js', () => ({
  shouldRefreshMangaDetail: () => true,
  persistMangaDetailToDb: async () => undefined,
  persistChapterPagesToDb: async () => undefined,
}));
vi.mock('@/features/library/fetch-manga-detail.js', () => ({ fetchMangaDetail: async () => null }));

import { fetchProviderSectionPage, fetchProviderSectionPreview } from '../provider-discover.js';
import {
  ensureProviderChapterPages,
  ensureProviderChaptersForMapping,
  fetchProviderMangaDetail,
  fetchProviderRelatedTitles,
  fetchProviderSearchIdentities,
  refreshProviderChapterPageLocator,
} from '../provider-query-options.js';

type Answer = (ctx: { readonly onAnswerAge?: (ageMs: number) => void }) => Promise<unknown>;

const START = Date.parse('2026-12-22T10:00:00.000Z');
const MINUTE = 60_000;
const MAPPING = {
  id: toProviderMappingId('map-1'),
  providerId: toProviderId('fake'),
  providerMangaId: toProviderMangaId('remote-1'),
};
const EMPTY_CHAPTER = toChapterId('chapter-without-pages');
const PAGED_CHAPTER = toChapterId('chapter-with-pages');
const OLD_URL = 'https://old.example/0.jpg';

const httpError = (status: number) =>
  createAppError({
    code: 'extensions.sdk.request.http_error',
    message: `HTTP ${status}.`,
    details: { status },
  });
const dnsError = createAppError({ code: 'network.dns-failed', message: 'nxdomain' });
const answer = vi.fn<Answer>();

async function seed() {
  const harness = await createSqlJsHarness();
  const { db } = harness;
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Title',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('fake'),
    providerMangaId: 'remote-1',
  });
  if (!created.ok) throw new Error(created.error.message);
  const { mangaId, mappingId } = created.value;
  for (const [index, chapterId] of [EMPTY_CHAPTER, PAGED_CHAPTER].entries()) {
    const saved = await upsertChapterWithPages(db, {
      chapterId,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'fake',
      providerChapterId: `remote-ch-${index}`,
      title: 'Chapter',
      index,
      pages:
        chapterId === EMPTY_CHAPTER
          ? []
          : [{ id: toChapterPageId('page-0'), index: 0, image: { url: OLD_URL } }],
    });
    if (!saved.ok) throw new Error(saved.error.message);
  }
  return { ...harness, mangaId };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

interface ProviderCall {
  /** Which provider method answers; every other one works and says nothing. */
  readonly method: string;
  readonly value: unknown;
  readonly run: (seeded: Seeded, signal?: AbortSignal) => Promise<unknown>;
}

const detail = ({ db, mangaId }: Seeded, signal?: AbortSignal) =>
  fetchProviderMangaDetail(db, mocks.binding as never, mangaId, null, signal);

const calls: Readonly<Record<string, ProviderCall>> = {
  search: {
    method: 'search',
    value: { items: [] },
    run: ({ db }, signal) => fetchProviderSearchIdentities(db, 'fake', 'x', signal),
  },
  related: {
    method: 'getRelatedTitles',
    value: { items: [] },
    run: ({ db }, signal) => fetchProviderRelatedTitles(db, MAPPING, 'relatedTitles', signal),
  },
  details: { method: 'getDetails', value: { title: 'Title' }, run: detail },
  chapters: {
    method: 'getChapters',
    value: [],
    run: ({ db }, signal) => ensureProviderChaptersForMapping(db, toMangaId('m'), MAPPING, signal),
  },
  'the page list of a new chapter': {
    method: 'getPages',
    value: [],
    run: ({ db }, signal) => ensureProviderChapterPages(db, EMPTY_CHAPTER, signal),
  },
  'the page list refresh': {
    method: 'getPages',
    value: [],
    run: async ({ db, mangaId }) => {
      const result = await refreshProviderChapterPageLocator(db, {
        providerId: 'fake',
        mangaId,
        chapterId: PAGED_CHAPTER,
        pageIndex: 0,
        staleUrl: OLD_URL,
      });
      // An empty page list is refused only after the provider answered.
      if (!result.ok && result.error.code !== 'page.locator.invalid') {
        throw new Error(result.error.message);
      }
    },
  },
  'a discover section': {
    method: 'browseLatest',
    value: { items: [] },
    run: ({ db }, signal) =>
      fetchProviderSectionPage(db, mocks.binding as never, 'latest', 0, 20, signal),
  },
  'a discover preview': {
    method: 'browseLatest',
    value: { items: [] },
    run: ({ db }, signal) => fetchProviderSectionPreview(db, 'fake', 'latest', signal),
  },
};

/** The status write never delays the call, so wait for it separately. */
async function settledStatus(db: AppDrizzleDb, providerId = 'fake') {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return (await loadSourceStatuses(db))[providerId];
}

function useMethod(method: string): void {
  mocks.provider = {
    manifest: {
      id: 'fake',
      name: 'Fake',
      version: '1.0.0',
      languages: ['en'],
      capabilities: {
        'discovery.search': true,
        'discovery.latest': true,
        'metadata.chapters': true,
        'metadata.relatedTitles': true,
      },
    },
    [method]: answer,
  };
}

function answerWithOldCopy(value: unknown): Answer {
  return async (ctx) => {
    ctx.onAnswerAge?.(5 * MINUTE);
    return value;
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  answer.mockReset();
  useMethod('search');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(Object.entries(calls))('source status from %s', (_name, { method, value, run }) => {
  beforeEach(() => useMethod(method));

  it('Given it keeps failing for ten minutes, Then the source is broken until one call succeeds', async () => {
    const seeded = await seed();
    answer.mockRejectedValue(httpError(500));
    for (const minutes of [0, 5, 10]) {
      vi.setSystemTime(START + minutes * MINUTE);
      await expect(run(seeded)).rejects.toThrow('HTTP 500.');
      await settledStatus(seeded.db);
    }
    const status = await settledStatus(seeded.db);
    expect(isSourceBroken(status)).toBe(true);
    expect(status?.firstFailureAt).toBe(new Date(START).toISOString());

    answer.mockReset().mockResolvedValue(value);
    await run(seeded);
    expect(await settledStatus(seeded.db)).toMatchObject({ failureCount: 0 });
  });

  it("Given the gateway answers with an old copy, Then it is neither the source's success nor its failure", async () => {
    const seeded = await seed();
    answer.mockImplementation(answerWithOldCopy(value));
    await run(seeded);
    expect(await settledStatus(seeded.db)).toBeUndefined();

    await recordSourceFailure(seeded.db, {
      providerId: 'fake',
      operation: 'search',
      error: httpError(502),
    });
    const before = await settledStatus(seeded.db);
    expect(before?.failureCount).toBe(1);
    await run(seeded);
    expect(await settledStatus(seeded.db)).toEqual(before);
  });
});

describe('source status from the chapter list on the details page', () => {
  const chapters = vi.fn<Answer>();

  beforeEach(() => {
    chapters.mockReset();
    useMethod('getDetails');
    mocks.provider = { ...mocks.provider, getChapters: chapters };
  });

  it('Given details work and chapters fail, Then the failure is counted after the success', async () => {
    const seeded = await seed();
    answer.mockResolvedValue({ title: 'Title' });
    chapters.mockRejectedValue(httpError(500));
    await expect(detail(seeded)).rejects.toThrow('HTTP 500.');
    expect(await settledStatus(seeded.db)).toMatchObject({
      failureCount: 1,
      lastSuccessAt: new Date(START).toISOString(),
    });
  });

  it('Given both are old copies, Then nothing is recorded', async () => {
    const seeded = await seed();
    answer.mockImplementation(answerWithOldCopy({ title: 'Title' }));
    chapters.mockImplementation(answerWithOldCopy([]));
    await detail(seeded);
    expect(await settledStatus(seeded.db)).toBeUndefined();
  });

  it('Given only details are an old copy, Then the live chapters are a success', async () => {
    const seeded = await seed();
    answer.mockImplementation(answerWithOldCopy({ title: 'Title' }));
    chapters.mockResolvedValue([]);
    await detail(seeded);
    expect(await settledStatus(seeded.db)).toMatchObject({ failureCount: 0 });
  });
});

describe('what a provider call does not count', () => {
  const search = (db: AppDrizzleDb, providerId = 'fake', signal?: AbortSignal) =>
    fetchProviderSearchIdentities(db, providerId, 'x', signal);

  it('Given a 429, an offline device or a cancelled call, Then nothing is counted', async () => {
    const { db } = await seed();
    answer.mockRejectedValue(httpError(429));
    await expect(search(db)).rejects.toThrow('HTTP 429.');

    answer.mockRejectedValue(httpError(500));
    vi.stubGlobal('navigator', { onLine: false });
    await expect(search(db)).rejects.toThrow('HTTP 500.');
    vi.unstubAllGlobals();

    const controller = new AbortController();
    controller.abort();
    await expect(search(db, 'fake', controller.signal)).rejects.toBeDefined();
    expect(await settledStatus(db)).toBeUndefined();
  });

  it('Given a network without internet, Then no source is broken however long it lasts', async () => {
    const { db } = await seed();
    vi.stubGlobal('navigator', { onLine: true });
    answer.mockRejectedValue(dnsError);
    for (const minutes of [0, 5, 10, 15]) {
      vi.setSystemTime(START + minutes * MINUTE);
      for (const id of ['a', 'b', 'c']) await expect(search(db, id)).rejects.toBeDefined();
    }
    await settledStatus(db);
    expect(await loadSourceStatuses(db)).toEqual({});
  });

  it('Given one dead domain while another source answers, Then only the dead one is broken', async () => {
    const { db } = await seed();
    vi.stubGlobal('navigator', { onLine: true });
    for (const minutes of [0, 5, 10]) {
      vi.setSystemTime(START + minutes * MINUTE);
      answer.mockRejectedValueOnce(dnsError).mockResolvedValueOnce({ items: [] });
      await expect(search(db, 'dead')).rejects.toBeDefined();
      await search(db, 'alive');
      await settledStatus(db);
    }
    expect(isSourceBroken(await settledStatus(db, 'dead'))).toBe(true);
    expect(await settledStatus(db, 'alive')).toMatchObject({ failureCount: 0 });
  });

  it('Given an old copy of another source, Then the gateway answered, so a dead domain counts', async () => {
    const { db } = await seed();
    answer.mockRejectedValueOnce(dnsError).mockImplementationOnce(answerWithOldCopy({ items: [] }));
    await expect(search(db, 'dead')).rejects.toBeDefined();
    await search(db, 'stale');
    expect(await settledStatus(db, 'dead')).toMatchObject({ failureCount: 1 });
    expect(await settledStatus(db, 'stale')).toBeUndefined();
  });

  it('Given chapters that arrived but could not be saved, Then the source is healthy', async () => {
    const seeded = await seed();
    useMethod('getChapters');
    answer.mockResolvedValue([{ id: 'c1', title: 'One', index: 1 }]);
    seeded.raw.run('DROP TABLE chapters');
    await expect(
      ensureProviderChaptersForMapping(seeded.db, toMangaId('m'), MAPPING),
    ).rejects.toBeDefined();
    expect((await settledStatus(seeded.db))?.failureCount).toBe(0);
  });

  it('Given the status cannot be saved, Then the call still answers', async () => {
    const { db, raw } = await seed();
    useMethod('getRelatedTitles');
    answer.mockImplementation(async () => {
      raw.run('DROP TABLE app_settings');
      return { items: [{ id: 's1' }] };
    });
    await expect(fetchProviderRelatedTitles(db, MAPPING, 'relatedTitles')).resolves.toEqual([
      { id: 's1' },
    ]);
  });
});
