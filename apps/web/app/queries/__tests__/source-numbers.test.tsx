import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDrizzleDb } from '@app/db/browser';
import { toProviderMangaId, type MangaId, type MangaIdentity } from '@app/shared';

const mocks = vi.hoisted(() => ({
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
    getChapterNews: mocks.news,
  }),
}));
vi.mock('@app/extensions', () => ({ loadProviderSettings: async () => ({}) }));

import { useChapterNews } from '@/stores/useSourceNumbersStore.js';
import { useChapterNewsOf } from '../source-numbers.js';

const db = {} as AppDrizzleDb;

function titleOf(providerId: string, id: string): MangaIdentity {
  return {
    id: `${providerId}:${id}` as MangaId,
    providerMappings: [{ id: 'm', providerId, providerMangaId: toProviderMangaId(id) }],
    defaultProviderMappingId: 'm',
  } as unknown as MangaIdentity;
}

function Page({ titles, ready }: { titles: readonly MangaIdentity[]; ready: boolean }) {
  useChapterNewsOf(db, String(titles[0]!.providerMappings[0]!.providerId), titles, ready);
  const news = useChapterNews(titles[0]!.id);
  return <output>{news?.chapter ?? '-'}</output>;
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
    mocks.news.mockReset().mockResolvedValue(new Map([['a', { chapter: '77', newChapters: 1 }]]));
  });

  it('asks once, only after the lists settled, and nothing of a source without the request', async () => {
    show([titleOf('plain', 'a')]);
    const page = show([titleOf('late-1', 'a'), titleOf('late-1', 'b')], false);
    expect(mocks.news).not.toHaveBeenCalled();
    page.settle();
    await screen.findByText('77');
    expect(mocks.news).toHaveBeenCalledTimes(1);
  });

  it('stays silent after a refusal and leaves the source alone', async () => {
    mocks.news.mockRejectedValue(new Error('429'));
    const first = show([titleOf('late-3', 'a')]);
    await waitFor(() => expect(mocks.news).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(first.container).toHaveTextContent('-'));
    first.unmount();
    show([titleOf('late-3', 'b')]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.news).toHaveBeenCalledTimes(1);
  });
});
