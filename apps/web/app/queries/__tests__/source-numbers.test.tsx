import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDrizzleDb } from '@app/db/browser';
import { toProviderMangaId, type MangaId, type MangaIdentity } from '@app/shared';

const mocks = vi.hoisted(() => ({
  scores:
    vi.fn<
      (
        ctx: unknown,
        ids: readonly string[],
      ) => Promise<ReadonlyMap<string, { score?: number; followers?: number }>>
    >(),
  news: vi.fn<(ctx: unknown) => Promise<ReadonlyMap<string, object>>>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({
  getProviderBinding: (providerId: string) => ({
    providerId,
    ...(providerId.startsWith('late') ? { lateNumbers: true } : {}),
    parseAppMangaId: (id: string) => id.split(':')[1],
  }),
  resolveInstalledProvider: async () => ({
    manifest: {},
    getCommunityNumbers: mocks.scores,
    getChapterNews: mocks.news,
  }),
}));
vi.mock('@app/extensions', () => ({ loadProviderSettings: async () => ({}) }));

import { useChapterNews, useCommunityScore, useFollowers } from '@/stores/useSourceNumbersStore.js';
import { hasLateNumbers, useChapterNewsOf, useCommunityNumbers } from '../source-numbers.js';

const db = {} as AppDrizzleDb;

function titleOf(providerId: string, id: string, communityScore?: number): MangaIdentity {
  return {
    id: `${providerId}:${id}` as MangaId,
    providerMappings: [{ id: 'm', providerId, providerMangaId: toProviderMangaId(id) }],
    defaultProviderMappingId: 'm',
    ...(communityScore === undefined ? {} : { communityScore }),
  } as unknown as MangaIdentity;
}

function Page({ titles, ready }: { titles: readonly MangaIdentity[]; ready: boolean }) {
  useCommunityNumbers(db, titles, ready);
  useChapterNewsOf(db, String(titles[0]!.providerMappings[0]!.providerId), titles, ready);
  const score = useCommunityScore(titles[0]!.id);
  const followers = useFollowers(titles[0]!.id);
  const news = useChapterNews(titles[0]!.id);
  return <output>{`${score ?? '-'} ${followers ?? '-'} ${news?.chapter ?? '-'}`}</output>;
}

function show(titles: readonly MangaIdentity[], ready = true) {
  const page = (now: boolean) => (
    <QueryClientProvider client={new QueryClient()}>
      <Page titles={titles} ready={now} />
    </QueryClientProvider>
  );
  const view = render(page(ready));
  return { ...view, settle: () => view.rerender(page(true)) };
}

describe('numbers a source sends after its lists', () => {
  beforeEach(() => {
    mocks.scores.mockReset().mockResolvedValue(new Map([['a', { score: 8.7, followers: 1200 }]]));
    mocks.news.mockReset().mockResolvedValue(new Map([['a', { chapter: '77', newChapters: 1 }]]));
  });

  it('asks once for the whole page, only after the lists settled, and never twice for a title', async () => {
    const titles = [titleOf('late-1', 'a'), titleOf('late-1', 'b'), titleOf('late-1', 'a')];
    const first = show(titles, false);
    expect(mocks.scores).not.toHaveBeenCalled();
    first.settle();
    await screen.findByText('8.7 1200 77');
    expect(mocks.scores.mock.calls.map(([, ids]) => ids)).toEqual([['a', 'b']]);
    first.unmount();

    show([titles[0]!, titleOf('late-1', 'c')]);
    await waitFor(() => expect(mocks.scores).toHaveBeenCalledTimes(2));
    expect(mocks.scores.mock.lastCall![1]).toEqual(['c']);
  });

  it('asks nothing of a source that has no such request, or whose list already has the score', () => {
    show([titleOf('plain', 'a')]);
    show([titleOf('late-2', 'a', 9)], true);
    expect(mocks.scores).not.toHaveBeenCalled();
  });

  it('knows which titles get their score after the list', () => {
    expect(hasLateNumbers(titleOf('late-4', 'a'))).toBe(true);
    expect(hasLateNumbers(titleOf('plain', 'a'))).toBe(false);
    expect(hasLateNumbers({ ...titleOf('late-4', 'a'), providerMappings: [] })).toBe(false);
  });

  it('stays silent after a refusal and leaves the source alone', async () => {
    mocks.scores.mockRejectedValue(new Error('429'));
    mocks.news.mockRejectedValue(new Error('429'));
    const first = show([titleOf('late-3', 'a')]);
    await waitFor(() => expect(mocks.scores).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(first.container).toHaveTextContent('- - -'));
    first.unmount();
    show([titleOf('late-3', 'b')]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.scores).toHaveBeenCalledTimes(1);
  });
});
