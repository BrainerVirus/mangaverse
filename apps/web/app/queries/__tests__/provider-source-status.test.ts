// @vitest-environment node
import { createSqlJsHarness } from '@app/db/testing';
import { isSourceBroken, loadSourceStatuses } from '@app/extensions';
import { createAppError, toMangaId, toProviderId, toProviderMappingId } from '@app/shared';
import { toProviderMangaId } from '@app/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ provider: {} as Record<string, unknown> }));

vi.mock('../../lib/provider-registry.js', () => ({
  resolveInstalledProvider: async () => mocks.provider,
  getProviderBinding: () => ({
    providerId: 'fake',
    toSearchIdentities: (items: unknown) => items,
    toChapter: (_id: string, chapter: unknown) => chapter,
  }),
}));

import {
  ensureProviderChaptersForMapping,
  fetchProviderRelatedTitles,
  fetchProviderSearchIdentities,
} from '../provider-query-options.js';

type Db = Awaited<ReturnType<typeof createSqlJsHarness>>['db'];

const START = Date.parse('2026-12-22T10:00:00.000Z');
const MAPPING = {
  id: toProviderMappingId('map-1'),
  providerId: toProviderId('fake'),
  providerMangaId: toProviderMangaId('remote-1'),
};
const httpError = (status: number) =>
  createAppError({
    code: 'extensions.sdk.request.http_error',
    message: `HTTP ${status}.`,
    details: { status },
  });
const answer = vi.fn<() => Promise<unknown>>();

const calls = {
  search: (db: Db, signal?: AbortSignal) => fetchProviderSearchIdentities(db, 'fake', 'x', signal),
  related: (db: Db, signal?: AbortSignal) =>
    fetchProviderRelatedTitles(db, MAPPING, 'relatedTitles', signal),
  chapters: (db: Db, signal?: AbortSignal) =>
    ensureProviderChaptersForMapping(db, toMangaId('m'), MAPPING, signal),
};

/** The status write never delays the call, so wait for it separately. */
async function settledStatus(db: Db) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return (await loadSourceStatuses(db))['fake'];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  answer.mockReset();
  mocks.provider = {
    manifest: {
      id: 'fake',
      name: 'Fake',
      languages: ['en'],
      capabilities: {
        'discovery.search': true,
        'metadata.chapters': true,
        'metadata.relatedTitles': true,
      },
    },
    search: answer,
    getRelatedTitles: answer,
    getChapters: answer,
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('source status from real provider calls', () => {
  it.each(Object.entries(calls))(
    'Given %s keeps failing for ten minutes, Then the source is broken until one call succeeds',
    async (name, call) => {
      const { db } = await createSqlJsHarness();
      answer.mockRejectedValue(httpError(500));
      for (const minutes of [0, 5, 10]) {
        vi.setSystemTime(START + minutes * 60_000);
        await expect(call(db)).rejects.toThrow('HTTP 500.');
        await settledStatus(db);
      }
      const status = await settledStatus(db);
      expect(isSourceBroken(status)).toBe(true);
      expect(status?.firstFailureAt).toBe(new Date(START).toISOString());

      answer.mockReset().mockResolvedValue(name === 'chapters' ? [] : { items: [] });
      await call(db);
      expect(isSourceBroken(await settledStatus(db))).toBe(false);
    },
  );

  it('Given a 429, an offline device or a cancelled call, Then nothing is counted', async () => {
    const { db } = await createSqlJsHarness();
    answer.mockRejectedValue(httpError(429));
    await expect(calls.search(db)).rejects.toThrow('HTTP 429.');

    answer.mockRejectedValue(httpError(500));
    vi.stubGlobal('navigator', { onLine: false });
    await expect(calls.search(db)).rejects.toThrow('HTTP 500.');
    vi.unstubAllGlobals();

    const controller = new AbortController();
    controller.abort();
    await expect(calls.search(db, controller.signal)).rejects.toBeDefined();
    expect(await settledStatus(db)).toBeUndefined();
  });

  it('Given chapters that arrived but could not be saved, Then the source is healthy', async () => {
    const { db, raw } = await createSqlJsHarness();
    answer.mockResolvedValue([{ id: 'c1', title: 'One', index: 1 }]);
    raw.run('DROP TABLE chapters');
    await expect(calls.chapters(db)).rejects.toBeDefined();
    expect((await settledStatus(db))?.failureCount).toBe(0);
  });

  it('Given the status cannot be saved, Then the call still answers', async () => {
    const { db, raw } = await createSqlJsHarness();
    answer.mockImplementation(async () => {
      raw.run('DROP TABLE app_settings');
      return { items: [{ id: 's1' }] };
    });
    await expect(calls.related(db)).resolves.toEqual([{ id: 's1' }]);
  });
});
