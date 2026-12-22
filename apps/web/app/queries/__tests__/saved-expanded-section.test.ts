import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import type { MangaIdentity } from '@app/shared';
import { discoverQueryKeys } from '@/features/search';

import {
  installFakeIndexedDb,
  removeFakeIndexedDb,
  type FakeIndexedDb,
} from '../../lib/__tests__/fake-indexed-db.js';
import type { ProviderSectionPage } from '../provider-discover.js';
import { savedExpandedSection } from '../saved-expanded-section.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));
const queryKey = discoverQueryKeys.section('mangadex', 'latest', false, 'scope');

function page(offset: number): ProviderSectionPage {
  const title = {
    id: `manga-${offset}`,
    canonicalTitle: `Title ${offset}`,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    providerMappings: [],
  } as unknown as MangaIdentity;
  return { results: [title], hasMore: true, offset };
}

function open(load: (offset: number) => Promise<ProviderSectionPage>) {
  const queryFn = vi.fn<typeof load>(load);
  const observer = new InfiniteQueryObserver(new QueryClient(), {
    queryKey,
    queryFn: ({ pageParam }: { pageParam: number }) => queryFn(pageParam),
    persister: savedExpandedSection,
    initialPageParam: 0,
    getNextPageParam: (last: ProviderSectionPage) => last.offset + 1,
    staleTime: 60_000,
    retry: false,
  });
  observer.subscribe(() => undefined);
  return { observer, queryFn };
}

let fake: FakeIndexedDb;
beforeEach(() => {
  fake = installFakeIndexedDb();
});
afterEach(removeFakeIndexedDb);

it('keeps the first page only, and a reload pages on from it', async () => {
  const first = open((offset) => Promise.resolve(page(offset)));
  await flush();
  await first.observer.fetchNextPage();
  expect(first.observer.getCurrentResult().data?.pages).toHaveLength(2);
  await flush();

  const second = open((offset) => Promise.resolve(page(offset)));
  await flush();
  expect(second.queryFn).not.toHaveBeenCalled();
  expect(second.observer.getCurrentResult().data).toEqual({ pages: [page(0)], pageParams: [0] });
  await second.observer.fetchNextPage();
  expect(second.queryFn.mock.calls).toEqual([[1]]);
});

it('keeps the first page’s own date when a later page loads', async () => {
  let now = 1_780_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const savedAt = now;
  open((offset) => Promise.resolve(page(offset)));
  await flush();
  // Reopened from the device, still fresh, then read further down.
  now += 30_000;
  const reload = open((offset) => Promise.resolve(page(offset)));
  await flush();
  await reload.observer.fetchNextPage();
  await flush();
  expect([...fake.rows.values()]).toMatchObject([{ savedAt }]);
  vi.restoreAllMocks();
});

it('drops a stored section that is not one usable page', async () => {
  open((offset) => Promise.resolve(page(offset)));
  await flush();
  const [row] = fake.rows.values();
  fake.rows.set(row!.key, { ...row!, payload: '{"pages":[{}],"pageParams":[0]}' });
  const reload = open(() => Promise.reject(new Error('HTTP 503')));
  await flush();
  expect(reload.observer.getCurrentResult().data).toBeUndefined();
  expect(fake.rows.size).toBe(0);
});
