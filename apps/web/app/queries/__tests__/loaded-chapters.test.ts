// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { upsertChapterWithPages, upsertMangaIdentity, type AppDrizzleDb } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import {
  toChapterId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type MangaId,
} from '@app/shared';
import { fetchMangaDetail, type MangaDetailData } from '@/features/library';

const mocks = vi.hoisted(() => ({
  fetchProviderMangaDetail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock('../provider-query-options.js', () => ({
  fetchProviderMangaDetail: mocks.fetchProviderMangaDetail,
}));

import { readMangaRefreshQueue } from '../../lib/manga-refresh-queue.js';
import { loadedChaptersQueryOptions, stopLoadedChapters } from '../loaded-chapters.js';
import {
  localMangaDetailQueryOptions,
  mangaDetailRefreshQueryOptions,
  warmMangaDetail,
} from '../manga-detail-refresh.js';

const FIRST = toMangaId('dev-md-11111111-1111-4111-8111-111111111111');
const SECOND = toMangaId('dev-md-22222222-2222-4222-8222-222222222222');

/** What the real call does on success: it saves the title with one chapter. */
async function answer(
  db: AppDrizzleDb,
  mangaId: MangaId,
  withChapter = true,
): Promise<MangaDetailData> {
  const mappingId = toProviderMappingId(`mapping-${mangaId}`);
  await upsertMangaIdentity(db, {
    id: mangaId,
    canonicalTitle: 'Loaded',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [
      {
        id: mappingId,
        providerId: toProviderId('mangadex'),
        providerMangaId: toProviderMangaId(mangaId.slice('dev-md-'.length)),
      },
    ],
    defaultProviderMappingId: mappingId,
    merged: false,
  });
  if (!withChapter) return (await fetchMangaDetail(db, mangaId))!;
  const written = await upsertChapterWithPages(db, {
    chapterId: toChapterId(mangaId.replace('dev-md-', 'dev-md-ch-')),
    mangaId,
    providerMappingId: mappingId,
    providerId: 'mangadex',
    title: 'Chapter 1',
    index: 1,
    pages: [],
  });
  if (!written.ok) throw new Error(written.error.message);
  return (await fetchMangaDetail(db, mangaId))!;
}

/** Hangs until its signal aborts, like a slow source. */
function hang(...args: unknown[]): Promise<never> {
  const signal = args[4] as AbortSignal;
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

let clock = Date.parse('2026-12-24T12:00:00Z');
const tooMany = () => Object.assign(new Error('HTTP 429'), { status: 429 });
const calls = () => mocks.fetchProviderMangaDetail.mock.calls;
const answerFromSource = async (...args: unknown[]) =>
  answer(args[0] as AppDrizzleDb, args[2] as MangaId);

/** Opens the title as the route loader and then its page do. */
async function openTitle(db: AppDrizzleDb, client: QueryClient, mangaId: MangaId) {
  await warmMangaDetail(client, db, mangaId);
  await client.ensureQueryData(mangaDetailRefreshQueryOptions(db, client, mangaId));
  return client.fetchQuery(localMangaDetailQueryOptions(db, mangaId));
}

describe('the background chapter count', () => {
  let db: AppDrizzleDb;
  let client: QueryClient;
  beforeEach(async () => {
    // A source that refused in one test rests for half an hour: each test starts an hour later.
    clock += 60 * 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    mocks.fetchProviderMangaDetail.mockReset().mockImplementation(answerFromSource);
    ({ db } = await createSqlJsHarness());
    client = new QueryClient();
  });

  it('Given a title never opened, Then it asks with short waits and its own signal, and queues nothing', async () => {
    await expect(client.fetchQuery(loadedChaptersQueryOptions(db, client, FIRST))).resolves.toBe(1);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]![4]).toBeInstanceOf(AbortSignal);
    expect(calls()[0]![5]).toEqual({ timeoutMs: 15_000, maxGateWaitMs: 10_000 });
    expect(await readMangaRefreshQueue(db)).toEqual([]);
  });

  it('Given the count got a 429, When the title is opened, Then the source is asked again and the title loads', async () => {
    mocks.fetchProviderMangaDetail.mockRejectedValueOnce(tooMany());
    const count = loadedChaptersQueryOptions(db, client, FIRST);
    await expect(client.fetchQuery(count)).resolves.toBeNull();
    expect(await readMangaRefreshQueue(db)).toEqual([]);

    expect((await openTitle(db, client, FIRST))?.chapters).toHaveLength(1);
    expect(calls()).toHaveLength(2);
    // Back on Discover the count is there, though it had no answer before.
    await expect(client.fetchQuery(count)).resolves.toBe(1);
    expect(calls()).toHaveLength(2);
  });

  it('Given a refusal, Then no other title is counted until the source has rested', async () => {
    mocks.fetchProviderMangaDetail.mockRejectedValueOnce(tooMany());
    await client.fetchQuery(loadedChaptersQueryOptions(db, client, FIRST));
    const other = loadedChaptersQueryOptions(db, client, SECOND);
    await expect(client.fetchQuery(other)).resolves.toBeNull();
    expect(calls()).toHaveLength(1);
    clock += 31 * 60_000;
    await expect(client.fetchQuery(other)).resolves.toBe(1);
  });

  it('Given a title its source has no chapters for, Then it is asked again only after five minutes', async () => {
    mocks.fetchProviderMangaDetail.mockImplementation(async (...args: unknown[]) =>
      answer(args[0] as AppDrizzleDb, args[2] as MangaId, false),
    );
    const count = loadedChaptersQueryOptions(db, client, FIRST);
    await expect(client.fetchQuery(count)).resolves.toBeNull();
    clock += 4 * 60_000;
    await expect(client.fetchQuery(count)).resolves.toBeNull();
    expect(calls()).toHaveLength(1);
    // Swiping back does not start the five minutes over.
    clock += 2 * 60_000;
    await client.fetchQuery(count);
    expect(calls()).toHaveLength(2);
  });

  it('Given a title that had no chapters, When opening it brings some, Then the count shows at once', async () => {
    mocks.fetchProviderMangaDetail.mockImplementationOnce(async (...args: unknown[]) =>
      answer(args[0] as AppDrizzleDb, args[2] as MangaId, false),
    );
    const count = loadedChaptersQueryOptions(db, client, FIRST);
    await expect(client.fetchQuery(count)).resolves.toBeNull();
    await answer(db, FIRST);
    await expect(client.fetchQuery(count)).resolves.toBe(1);
    expect(calls()).toHaveLength(1);
  });

  it('Given a slow count, When another title is opened, Then it loads without waiting for the count', async () => {
    mocks.fetchProviderMangaDetail.mockImplementationOnce(hang);
    const observer = new QueryObserver(client, loadedChaptersQueryOptions(db, client, FIRST));
    const leave = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(calls()).toHaveLength(1));

    expect((await openTitle(db, client, SECOND))?.chapters).toHaveLength(1);
    expect(observer.getCurrentResult().fetchStatus).toBe('fetching');
    leave();
  });

  it('Given a slow count, When Discover is left, Then its request is cancelled and the source does not rest', async () => {
    mocks.fetchProviderMangaDetail.mockImplementationOnce(hang);
    const count = loadedChaptersQueryOptions(db, client, FIRST);
    const leave = new QueryObserver(client, count).subscribe(() => undefined);
    await vi.waitFor(() => expect(calls()).toHaveLength(1));
    leave();
    expect((calls()[0]![4] as AbortSignal).aborted).toBe(true);

    await expect(client.fetchQuery(count)).resolves.toBe(1);
    expect(calls()).toHaveLength(2);
  });

  it('Given a slow count, When its own title is tapped, Then the count stops without an error', async () => {
    mocks.fetchProviderMangaDetail.mockImplementationOnce(hang);
    const observer = new QueryObserver(client, loadedChaptersQueryOptions(db, client, FIRST));
    const leave = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(calls()).toHaveLength(1));
    await stopLoadedChapters(client, FIRST);
    expect((calls()[0]![4] as AbortSignal).aborted).toBe(true);
    expect(observer.getCurrentResult().isError).toBe(false);
    leave();
  });
});
