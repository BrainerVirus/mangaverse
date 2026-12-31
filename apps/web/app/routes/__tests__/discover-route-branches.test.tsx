/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as SearchModule from '@/features/search';
import type * as SettingsModule from '@/features/settings';
import type { DiscoverProviderDescriptor } from '../../queries/provider-discover.js';
import { toMangaId } from '@app/shared';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  dbError: null as string | null,
  retryDb: vi.fn<(...args: any[]) => any>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  history: { canGoBack: () => true, back: vi.fn<(...args: any[]) => any>() } as Record<
    string,
    unknown
  >,
  account: {
    gateway: true,
    pending: false,
    providerEnabled: true,
    signedIn: true,
    epoch: 1,
  } as Record<string, unknown>,
  sessionPrompt: undefined as string | undefined,
  captured: null as Record<string, unknown> | null,
  dnsCaptured: null as Record<string, unknown> | null,
  checkCaptured: null as Record<string, unknown> | null,
  settingsResult: { settings: { explicitContent: false } } as unknown,
  settingsFn: vi.fn<() => Promise<unknown>>(),
  providersFn: vi.fn<() => Promise<unknown>>(),
  homeSourceFn: vi.fn<() => Promise<{ homeProviderId: string | null; promptSeen: boolean }>>(),
  saveHomeSourceFn:
    vi.fn<
      (
        db: unknown,
        providerId: string,
      ) => Promise<{ homeProviderId: string | null; promptSeen: boolean }>
    >(),
  flushLocalDbFn: vi.fn<() => Promise<void>>(),
  previewFns: {} as Record<string, () => Promise<unknown>>,
  previewSpecs: [] as {
    providerId: string;
    sectionId: string;
    explicit: boolean;
    scopeKey: string;
  }[],
  sectionPageFn: vi.fn<(...args: never[]) => Promise<unknown>>(),
  sectionTitle: 'Section title' as string | null,
  binding: null as unknown,
  backIfMarked: false,
  runSourceActionResult: false,
  libraryIds: ['lib-1'] as unknown,
  createAddToLibraryMutationOptions: vi.fn<(...args: any[]) => any>(),
  copyText: vi.fn<(...args: any[]) => any>(),
  desktopDns: undefined as unknown,
  goBackIfMarked: vi.fn<() => boolean>(),
}));

// Its own tests cover it; the titles here are too bare to belong to a source.
vi.mock('../../queries/source-numbers.js', () => ({
  useChapterNewsOf: () => {},
  useCommunityNumbers: () => {},
}));
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useNavigate: () => mocks.navigate,
    useRouter: () => ({ history: mocks.history }),
  };
});

vi.mock('@/features/search', async (importOriginal) => {
  const actual = await importOriginal<typeof SearchModule>();
  return {
    ...actual,
    saveDiscoverHomeSource: (db: unknown, providerId: string) =>
      mocks.saveHomeSourceFn(db, providerId),
    useProviderAccount: () => mocks.account,
    useProviderSessionPrompt: () => mocks.sessionPrompt,
    DiscoverPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="discover-page">{props.dnsSuggestion as never}</div>;
    },
  };
});

vi.mock('../../lib/local-db.js', () => ({
  flushLocalDb: () => mocks.flushLocalDbFn(),
}));

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    desktopDns: () => mocks.desktopDns,
    CloudflareDnsSuggestion: (props: Record<string, unknown>) => {
      mocks.dnsCaptured = props;
      return <div data-testid="dns-suggestion" />;
    },
  };
});

vi.mock('@/features/search/components/CheckConnection.js', () => ({
  CheckConnection: (props: Record<string, unknown>) => {
    mocks.checkCaptured = props;
    return <button type="button">check</button>;
  },
}));

vi.mock('../../queries/discover-query-options.js', () => ({
  discoverPreviewQueryOptions: (
    _db: unknown,
    providerId: string,
    sectionId: string,
    explicit: boolean,
    scopeKey: string,
  ) => {
    mocks.previewSpecs.push({ providerId, sectionId, explicit, scopeKey });
    return {
      queryKey: ['preview', providerId, sectionId, explicit, scopeKey],
      queryFn: () => mocks.previewFns[sectionId]?.() ?? Promise.resolve({ results: [] }),
    };
  },
  discoverHomeSourceQueryOptions: () => ({
    queryKey: ['discover', 'home-source'],
    queryFn: () => mocks.homeSourceFn(),
  }),
  discoverProvidersQueryOptions: () => ({
    queryKey: ['discover-providers'],
    queryFn: () => mocks.providersFn(),
  }),
  discoverSettingsQueryOptions: () => ({
    queryKey: ['discover-settings'],
    queryFn: () => mocks.settingsFn(),
  }),
}));

vi.mock('../../queries/provider-discover.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchProviderSectionPage: (...args: unknown[]) => mocks.sectionPageFn(...(args as never[])),
  getSectionTitle: () => mocks.sectionTitle,
  PROVIDER_SECTION_PAGE_SIZE: 2,
}));

vi.mock('../../lib/provider-registry.js', () => ({
  getProviderBinding: () => mocks.binding,
}));

vi.mock('../../lib/navigation-history.js', () => ({
  goBackIfMarked: () => mocks.goBackIfMarked(),
}));

vi.mock('../../lib/manga-source.js', () => ({
  runSourceAction: () => mocks.runSourceActionResult,
}));

vi.mock('../../lib/copy-details.js', () => ({
  copyText: (...args: unknown[]) => mocks.copyText(...args),
}));

vi.mock('../../queries/library-query-options.js', () => ({
  libraryCardIndexQueryOptions: () => ({
    queryKey: ['library-card-index'],
    queryFn: async () => {
      const ids = Array.isArray(mocks.libraryIds) ? (mocks.libraryIds as string[]) : [];
      return {
        entriesByManga: new Map(
          ids.map((id) => [
            id,
            {
              id: `entry-${id}`,
              mangaId: id,
              favorite: false,
              categoryIds: [],
              status: 'planned',
              unreadCount: 0,
            },
          ]),
        ),
        categories: [],
      };
    },
  }),
}));

vi.mock('@/data/library-repository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLibraryEntryForManga: async () => undefined,
}));

vi.mock('../../queries/library-mutation-options.js', () => ({
  createAddToLibraryMutationOptions: (...args: unknown[]) =>
    mocks.createAddToLibraryMutationOptions(...(args as never[])),
  createLibraryOrganizationMutationOptions: () => ({ mutationFn: async () => undefined }),
  createRemoveFromLibraryMutationOptions: () => ({ mutationFn: async () => undefined }),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbError: () => mocks.dbError,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../discover.lazy.js';

const DiscoverRoute = (Route.options as { component: () => JSX.Element }).component;

const PROVIDERS: readonly DiscoverProviderDescriptor[] = [
  {
    providerId: 'prov-a',
    providerName: 'Provider A',
    selectionScopeKey: 'scope-a',
    sections: [
      {
        id: 'latest',
        title: 'Latest',
        capability: 'discovery.latest',
        browse: 'browseLatest',
      } as never,
      {
        id: 'popular',
        title: 'Popular',
        capability: 'discovery.popular',
        browse: 'browsePopular',
      } as never,
    ],
  },
  {
    providerId: 'prov-b',
    providerName: 'Provider B',
    selectionScopeKey: 'scope-b',
    sections: [
      {
        id: 'latest',
        title: 'Latest B',
        capability: 'discovery.latest',
        browse: 'browseLatest',
      } as never,
    ],
  },
];

function renderRoute(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <DiscoverRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.dbError = null;
  mocks.retryDb = vi.fn<(...args: any[]) => any>();
  mocks.search = {};
  mocks.navigate.mockResolvedValue(undefined);
  mocks.account = {
    gateway: true,
    pending: false,
    providerEnabled: true,
    signedIn: true,
    epoch: 1,
  };
  mocks.sessionPrompt = undefined;
  mocks.captured = null;
  mocks.dnsCaptured = null;
  mocks.checkCaptured = null;
  mocks.settingsResult = { settings: { explicitContent: true, dnsResolver: undefined } };
  mocks.settingsFn.mockImplementation(async () => mocks.settingsResult);
  mocks.providersFn.mockResolvedValue(PROVIDERS);
  mocks.homeSourceFn.mockResolvedValue({ homeProviderId: null, promptSeen: false });
  mocks.saveHomeSourceFn.mockImplementation(async (_db, providerId) => ({
    homeProviderId: providerId,
    promptSeen: true,
  }));
  mocks.flushLocalDbFn.mockResolvedValue(undefined);
  mocks.previewSpecs = [];
  mocks.previewFns = {
    latest: async () => ({ results: [{ id: 'manga-1', canonicalTitle: 'One' }] }),
    popular: async () => ({ results: [] }),
  };
  mocks.sectionPageFn.mockResolvedValue({
    results: [{ id: 'manga-1', canonicalTitle: 'One' }],
    offset: 0,
    hasMore: false,
  });
  mocks.sectionTitle = 'Section title';
  mocks.binding = { providerId: 'prov-a', sections: [] };
  mocks.backIfMarked = false;
  mocks.runSourceActionResult = false;
  mocks.libraryIds = ['lib-1'];
  mocks.createAddToLibraryMutationOptions.mockReturnValue({
    mutationFn: async () => undefined,
  });
  mocks.desktopDns = { providerId: 'cloudflare' };
  mocks.goBackIfMarked.mockImplementation(() => mocks.backIfMarked);
});

afterEach(() => {
  cleanup();
});

describe('/discover route callbacks and branches', () => {
  it('joins provider previews, passes settings and library ids, and wires every callback', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    const props = mocks.captured!;
    expect(props.selectedProviderId).toBe('prov-a');
    expect(props.homeProviderId).toBe('prov-a');
    expect(props.showProviderHint).toBe(false);
    expect(props.isLoading).toBe(false);
    expect(props.sessionPending).toBe(false);
    expect(props.libraryMangaIds).toEqual(new Set(['lib-1']));
    expect(props.libraryEntries?.get(toMangaId('lib-1'))?.mangaId).toBe('lib-1');
    expect(props.failure).toBeUndefined();
    expect(props.settingsFailure).toBeUndefined();
    const data = props.data as {
      providers: {
        providerId: string;
        sections: { id: string; status: string; results: unknown[] }[];
      }[];
    };
    expect(data.providers[0]?.sections.map((s) => s.status)).toEqual(['ok', 'empty']);
    expect(data.providers[1]?.sections[0]?.results).toEqual([]);
    expect(mocks.previewSpecs[0]).toEqual({
      providerId: 'prov-a',
      sectionId: 'latest',
      explicit: true,
      scopeKey: 'scope-a',
    });
    expect(mocks.previewSpecs.some((spec) => spec.sectionId === 'popular')).toBe(true);
    expect(mocks.previewSpecs.every((spec) => spec.providerId === 'prov-a')).toBe(true);

    (props.onSignIn as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/', search: { signIn: true } });
    (props.onSelectProvider as (id: string) => void)('prov-b');
    expect(mocks.navigate).toHaveBeenCalledWith({ search: { provider: 'prov-b' } });
    (props.onOpenManga as (id: string) => void)('m-2');
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/manga/$id', params: { id: 'm-2' } });

    (props.onResultAction as (manga: unknown, action: string) => void)(
      { id: 'm' },
      'add-to-library',
    );
    await waitFor(() =>
      expect(mocks.createAddToLibraryMutationOptions).toHaveBeenCalledWith(
        mocks.db,
        expect.any(QueryClient),
        'm',
        { id: 'm' },
        { announce: false },
      ),
    );
    mocks.runSourceActionResult = true;
    (props.onResultAction as (manga: unknown, action: string) => void)(
      { id: 'm' },
      'add-to-library',
    );
    mocks.runSourceActionResult = false;
    (props.onResultAction as (manga: unknown, action: string) => void)({ id: 'm' }, 'open');

    (props.onSeeAllSection as (provider: string, section: string) => void)('prov-b', 'latest');
    const seeAllCall = mocks.navigate.mock.calls.at(-1)?.[0] as {
      search: unknown;
      state: (previous: unknown) => unknown;
    };
    expect(seeAllCall.search).toEqual({ provider: 'prov-b', section: 'latest' });
    expect(seeAllCall.state({ old: true })).toEqual({
      old: true,
      navigationOpener: 'discover-feed',
    });

    mocks.search = { provider: 'prov-a', section: 'latest' };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    const propsWithSection = mocks.captured!;
    (propsWithSection.onSeeAllSection as (provider: string, section: string) => void)(
      'prov-a',
      'popular',
    );
    const secondCall = mocks.navigate.mock.calls.at(-1)?.[0] as {
      state: (previous: unknown) => unknown;
    };
    expect(secondCall.state({ old: true })).toEqual({ old: true, navigationOpener: undefined });

    mocks.goBackIfMarked.mockReturnValue(true);
    const before = mocks.navigate.mock.calls.length;
    (propsWithSection.onBackFromSection as () => void)();
    expect(mocks.navigate.mock.calls.length).toBe(before);

    mocks.goBackIfMarked.mockReturnValue(false);
    (propsWithSection.onBackFromSection as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({
      search: { provider: 'prov-a' },
      replace: true,
    });

    mocks.search = {};
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    const noProvider = mocks.captured!;
    (noProvider.onBackFromSection as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ search: {}, replace: true });

    (noProvider.onLoadMoreSection as () => void)();
    (noProvider.onRetryExpandedSection as () => void)();
    (noProvider.onRetrySection as (id: string) => void)('latest');
    (noProvider.onRetrySection as (id: string) => void)('unknown');
    await act(async () => {
      await (noProvider.onRetrySettings as () => Promise<void>)();
    });
    expect(mocks.settingsFn).toHaveBeenCalled();
    (noProvider.onBrowseProviders as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
    const check = (noProvider.renderCheckConnection as (id: string, name: string) => JSX.Element)(
      'prov-a',
      'Provider A',
    );
    expect(check).toBeDefined();
    render(check);
    expect(mocks.checkCaptured).toMatchObject({
      providerId: 'prov-a',
      providerName: 'Provider A',
      dnsAvailable: true,
    });
    (mocks.checkCaptured!.onOpenDns as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/app' });
    (noProvider.onCopyDetails as (text: string) => void)('details');
    expect(mocks.copyText).toHaveBeenCalledWith('details');
    await act(async () => {
      (noProvider.onRetry as () => void)();
    });
    await waitFor(() => expect(mocks.providersFn.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('handles loading, database errors, pending account and disabled providers', async () => {
    mocks.dbStatus = 'loading';
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isLoading).toBe(true);
    unmount();

    mocks.dbStatus = 'error';
    mocks.dbError = null;
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.failure).toEqual({
        kind: 'database',
        title: 'Could not open your library',
        message: 'The local library could not be opened. Try again.',
      }),
    );
    (mocks.captured!.onRetry as () => void)();
    expect(mocks.retryDb).toHaveBeenCalled();
    cleanup();

    mocks.dbStatus = 'error';
    mocks.dbError = 'disk read failed';
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.failure).toEqual({
        kind: 'database',
        title: 'Could not open your library',
        message: 'disk read failed',
      }),
    );
    cleanup();

    mocks.dbStatus = 'ready';
    mocks.account = {
      gateway: true,
      pending: true,
      providerEnabled: false,
      signedIn: undefined,
      epoch: 2,
    };
    mocks.sessionPrompt = 'signed-out';
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await waitFor(() => expect(mocks.captured?.showProviderHint).toBe(true));
    expect(mocks.captured?.isLoading).toBe(true);
    expect(mocks.captured?.sessionPending).toBe(true);
    expect(mocks.captured?.sessionPrompt).toBe('signed-out');
    expect(mocks.captured?.data).toBeUndefined();
    expect(mocks.settingsFn).toHaveBeenCalled();
  });

  it('Given a deep-linked expanded section, Then only the expanded grid fetches: hidden preview queries stay disabled', async () => {
    mocks.search = { provider: 'prov-a', section: 'latest' };
    const previewCalls = vi.fn<() => Promise<unknown>>(async () => ({ results: [] }));
    mocks.previewFns = { latest: previewCalls, popular: previewCalls };
    renderRoute();

    await waitFor(() => expect(mocks.sectionPageFn).toHaveBeenCalled());
    await waitFor(() =>
      expect(mocks.captured?.expandedSection).toEqual({
        providerId: 'prov-a',
        sectionId: 'latest',
      }),
    );
    expect(previewCalls).not.toHaveBeenCalled();
    expect(mocks.sectionPageFn).toHaveBeenCalledTimes(1);
  });

  it('keeps a rate limit calm: one plain sentence, no countdown and no blame', async () => {
    mocks.previewFns = {
      latest: async () => {
        throw Object.assign(new Error('Your shared gateway allowance is used up.'), {
          code: 'platform.gateway-refused',
          details: {
            status: 429,
            gatewayError: 'rate_limited',
            source: 'gateway_quota',
            scope: 'user_rate',
            retryAfterMs: 20_000,
            retryAfterSeconds: 20,
          },
        });
      },
      popular: async () => ({ results: [] }),
    };
    renderRoute();

    await waitFor(() => {
      const data = mocks.captured?.data as {
        providers: {
          sections: {
            status: string;
            error?: { kind: string; message: string; retryAfterMs?: number };
          }[];
        }[];
      };
      expect(data.providers[0]?.sections[0]?.error).toEqual(
        expect.objectContaining({
          kind: 'rate-limited',
          transient: true,
          message: 'Titles are taking longer than usual to load.',
        }),
      );
    });
  });

  it.each([
    ['a section', {}],
    ['the expanded section', { provider: 'prov-a', section: 'latest' }],
  ])(
    'keeps the calm note of %s through a background recovery, and Retry clears it',
    async (_label, search) => {
      mocks.search = search;
      // A horizon this long skips the retries inside a load, so one rejection is one failed load.
      const limited = Object.assign(new Error('HTTP 429'), {
        code: 'platform.gateway-refused',
        details: { status: 429, gatewayError: 'rate_limited', retryAfterMs: 60_000 },
      });
      const page = { results: [{ id: 'manga-1', canonicalTitle: 'One' }], offset: 0 };
      const loads: { fail: () => void; succeed: () => void }[] = [];
      const load = () =>
        new Promise<unknown>((resolve, reject) => {
          loads.push({ fail: () => reject(limited), succeed: () => resolve(page) });
        });
      mocks.previewFns = { latest: load, popular: async () => ({ results: [] }) };
      mocks.sectionPageFn.mockImplementation(load);
      const { client } = renderRoute();
      const expanded = 'section' in search;
      const queryKey = expanded ? ['discover', 'section'] : ['preview', 'prov-a', 'latest'];
      const view = () => {
        type View = { error?: { transient?: boolean }; results: unknown[] } | undefined;
        const data = mocks.captured?.data as { providers: { sections: View[] }[] } | undefined;
        const shown = expanded
          ? (mocks.captured?.expandedSectionState as View)
          : data?.providers[0]?.sections[0];
        return { note: shown?.error?.transient === true, titles: shown?.results.length };
      };
      const settle = async (index: number, outcome: 'fail' | 'succeed') => {
        await waitFor(() => expect(loads).toHaveLength(index + 1));
        await act(async () => loads[index]![outcome]());
        await waitFor(() => expect(client.isFetching({ queryKey })).toBe(0));
      };
      const recover = async (index: number) => {
        // What the recovery interval does.
        act(() => void client.refetchQueries({ queryKey }));
        await waitFor(() => expect(loads).toHaveLength(index + 1));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
        expect(client.isFetching({ queryKey })).toBe(1);
      };

      await settle(0, 'fail');
      await waitFor(() => expect(view()).toEqual({ note: true, titles: 0 }));
      for (const attempt of [1, 2]) {
        await recover(attempt);
        expect(view()).toEqual({ note: true, titles: 0 });
        await settle(attempt, 'fail');
        expect(view()).toEqual({ note: true, titles: 0 });
      }

      // Retry pressed while a background attempt is in flight starts over behind the skeleton.
      await recover(3);
      act(() => {
        if (expanded) (mocks.captured!.onRetryExpandedSection as () => void)();
        else (mocks.captured!.onRetrySection as (id: string) => void)('latest');
      });
      await waitFor(() => expect(loads).toHaveLength(5));
      await waitFor(() => expect(view()).toEqual({ note: false, titles: 0 }));
      await settle(4, 'fail');
      await waitFor(() => expect(view()).toEqual({ note: true, titles: 0 }));

      await recover(5);
      await settle(5, 'succeed');
      await waitFor(() => expect(view()).toEqual({ note: false, titles: 1 }));
    },
  );

  it('keeps remaining transient section failures active when another section recovers, then clears once all recover (#795)', async () => {
    const limited = Object.assign(new Error('HTTP 429'), {
      code: 'platform.gateway-refused',
      details: { status: 429, gatewayError: 'rate_limited', retryAfterMs: 60_000 },
    });
    const latestLoads: { fail: () => void; succeed: () => void }[] = [];
    const popularLoads: { fail: () => void; succeed: () => void }[] = [];
    mocks.previewFns = {
      latest: () =>
        new Promise<unknown>((resolve, reject) => {
          latestLoads.push({
            fail: () => reject(limited),
            succeed: () => resolve({ results: [{ id: 'manga-1', canonicalTitle: 'One' }] }),
          });
        }),
      popular: () =>
        new Promise<unknown>((resolve, reject) => {
          popularLoads.push({
            fail: () => reject(limited),
            succeed: () => resolve({ results: [{ id: 'manga-2', canonicalTitle: 'Two' }] }),
          });
        }),
    };
    const { client } = renderRoute();
    const sections = () => {
      const data = mocks.captured?.data as
        | {
            providers: {
              sections: {
                id: string;
                status: string;
                error?: { transient?: boolean };
                results: unknown[];
              }[];
            }[];
          }
        | undefined;
      return data?.providers[0]?.sections ?? [];
    };

    // Both sections fail transiently.
    await waitFor(() => {
      expect(latestLoads).toHaveLength(1);
      expect(popularLoads).toHaveLength(1);
    });
    await act(async () => {
      latestLoads[0]!.fail();
      popularLoads[0]!.fail();
    });
    await waitFor(() => {
      expect(sections().map((s) => [s.id, s.status, s.error?.transient === true])).toEqual([
        ['latest', 'error', true],
        ['popular', 'error', true],
      ]);
    });

    // Latest recovers in the background while Popular stays in transient error.
    act(() => void client.refetchQueries({ queryKey: ['preview', 'prov-a', 'latest'] }));
    await waitFor(() => expect(latestLoads).toHaveLength(2));
    await act(async () => latestLoads[1]!.succeed());
    await waitFor(() => {
      expect(sections().map((s) => [s.id, s.status, s.error?.transient === true])).toEqual([
        ['latest', 'ok', false],
        ['popular', 'error', true],
      ]);
    });

    // Retrying Popular succeeds and clears all transient failures.
    act(() => (mocks.captured!.onRetrySection as (id: string) => void)('popular'));
    await waitFor(() => expect(popularLoads).toHaveLength(2));
    await act(async () => popularLoads[1]!.succeed());
    await waitFor(() => {
      expect(sections().map((s) => [s.id, s.status, s.error?.transient === true])).toEqual([
        ['latest', 'ok', false],
        ['popular', 'ok', false],
      ]);
    });
  });

  it('keeps the titles on screen when a refresh of a loaded section fails', async () => {
    const latest = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ results: [{ id: 'manga-1', canonicalTitle: 'One' }] })
      .mockRejectedValue(Object.assign(new Error('HTTP 403'), { status: 403 }));
    mocks.previewFns = { latest, popular: async () => ({ results: [] }) };
    const { client, invalidate } = renderRoute();
    invalidate.mockRestore();
    const section = () =>
      (
        mocks.captured?.data as
          | { providers: { sections: { status: string; results: { id: string }[] }[] }[] }
          | undefined
      )?.providers[0]?.sections[0];
    await waitFor(() => expect(section()?.status).toBe('ok'));
    await act(async () => {
      await client.refetchQueries({ queryKey: ['preview'] });
    });
    expect(latest).toHaveBeenCalledTimes(2);
    expect(section()).toMatchObject({ status: 'ok', results: [{ id: 'manga-1' }] });
  });

  it('opens on the saved home source when no provider is in the URL and persists changes (#903)', async () => {
    mocks.providersFn.mockResolvedValue([
      ...PROVIDERS,
      {
        providerId: 'prov-b',
        providerName: 'Provider B',
        sections: [{ id: 'latest', title: 'Latest' }],
        selectionScopeKey: 'scope-b',
      },
    ]);
    mocks.homeSourceFn.mockResolvedValue({ homeProviderId: 'prov-b', promptSeen: true });
    renderRoute();

    await waitFor(() => expect(mocks.captured?.selectedProviderId).toBe('prov-b'));
    expect(mocks.captured?.homeProviderId).toBe('prov-b');

    await act(async () => {
      (mocks.captured!.onSetHomeProvider as (providerId: string) => void)('prov-a');
    });
    await waitFor(() => expect(mocks.saveHomeSourceFn).toHaveBeenCalledWith(mocks.db, 'prov-a'));
    expect(mocks.flushLocalDbFn).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.captured?.homeProviderId).toBe('prov-a'));
  });

  it('rolls back optimistic homeProviderId when saving the home source fails (#903)', async () => {
    mocks.providersFn.mockResolvedValue([
      ...PROVIDERS,
      {
        providerId: 'prov-b',
        providerName: 'Provider B',
        sections: [{ id: 'latest', title: 'Latest' }],
        selectionScopeKey: 'scope-b',
      },
    ]);
    mocks.homeSourceFn.mockResolvedValue({ homeProviderId: 'prov-b', promptSeen: true });
    mocks.saveHomeSourceFn.mockRejectedValueOnce(new Error('disk full'));
    renderRoute();

    await waitFor(() => expect(mocks.captured?.homeProviderId).toBe('prov-b'));

    await act(async () => {
      (mocks.captured!.onSetHomeProvider as (providerId: string) => void)('prov-a');
    });
    await waitFor(() => expect(mocks.saveHomeSourceFn).toHaveBeenCalledWith(mocks.db, 'prov-a'));
    await waitFor(() => expect(mocks.captured?.homeProviderId).toBe('prov-b'));
  });

  it('reports settings failure and section and page failure classifications', async () => {
    mocks.settingsFn.mockRejectedValue(new Error('settings failed'));
    mocks.previewFns = {
      latest: async () => {
        throw Object.assign(new Error('HTTP 429'), {
          status: 429,
          details: { retryAfterMs: 15_000 },
        });
      },
      popular: async () => {
        throw Object.assign(new Error('forbidden'), { status: 403 });
      },
    };
    const { unmount } = renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.settingsFailure).toEqual({
        kind: 'settings',
        title: 'Settings could not be read',
        message:
          'Discover is showing safe content only. Try again to load your content preferences.',
      }),
    );
    await waitFor(() => {
      const data = mocks.captured?.data as {
        providers: {
          sections: {
            status: string;
            error?: { kind: string; message: string; retryAfterMs?: number };
          }[];
        }[];
      };
      expect(data.providers[0]?.sections[0]?.status).toBe('error');
      expect(data.providers[0]?.sections[0]?.error).toMatchObject({
        kind: 'rate-limited',
        message: 'Titles are taking longer than usual to load.',
      });
      expect(data.providers[0]?.sections[1]?.error).toBeDefined();
      expect(data.providers[0]?.sections[1]?.error).not.toHaveProperty('transient');
    });
    await act(async () => {
      await (mocks.captured!.onRetrySettings as () => Promise<void>)();
    });
    expect(mocks.settingsFn).toHaveBeenCalledTimes(2);
    unmount();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({ settings: { explicitContent: false } });
    mocks.providersFn.mockRejectedValue(
      Object.assign(new Error('db broke'), { code: 'db.locked' }),
    );
    renderRoute();
    await waitFor(() => expect(mocks.captured?.failure?.title).toBe('Could not open your library'));
    cleanup();

    mocks.providersFn.mockRejectedValue(
      Object.assign(new Error('net failed'), { code: 'network.tls' }),
    );
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderRoute();
    await waitFor(() => expect(mocks.captured?.failure?.title).toBe("You're offline"));
    online.mockRestore();
    cleanup();

    mocks.providersFn.mockRejectedValue(new Error('plain failure'));
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.failure?.title).toBe('Could not load discover feed'),
    );
  });

  it('renders DNS suggestions for section and expanded failures and retries them', async () => {
    const dnsError = Object.assign(new Error('dns failed'), {
      code: 'network.dns-failed',
      details: { dnsHostname: 'api.example.test' },
    });
    mocks.previewFns = {
      latest: async () => {
        throw dnsError;
      },
      popular: async () => ({ results: [] }),
    };
    renderRoute();
    await waitFor(() => expect(mocks.dnsCaptured).not.toBeNull());
    expect(mocks.dnsCaptured).toMatchObject({
      target: { providerId: 'prov-a', hostname: 'api.example.test' },
    });
    (mocks.dnsCaptured!.onRetry as () => void)();
    await waitFor(() => expect(mocks.previewSpecs.length).toBeGreaterThan(0));
    cleanup();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({
      settings: { explicitContent: false, dnsResolver: 'cloudflare' },
    });
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    mocks.search = { provider: 'prov-a', section: 'latest' };
    mocks.sectionTitle = 'Latest';
    mocks.binding = { providerId: 'prov-a', sections: [] };
    mocks.sectionPageFn.mockRejectedValue(dnsError);
    renderRoute();
    await waitFor(() => expect(mocks.dnsCaptured?.resolver).toBe('cloudflare'));
    expect(mocks.dnsCaptured).toMatchObject({
      resolver: 'cloudflare',
      target: { providerId: 'prov-a', hostname: 'api.example.test' },
    });
    (mocks.dnsCaptured!.onRetry as () => void)();
    await waitFor(() => expect(mocks.sectionPageFn.mock.calls.length).toBeGreaterThanOrEqual(2));
    cleanup();

    // Expanded DNS failure without hostname or with non-dns cause supplies no suggestion.
    mocks.dnsCaptured = null;
    mocks.captured = null;
    mocks.sectionPageFn.mockRejectedValue(new Error('plain expanded'));
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.expandedSectionState).toMatchObject({
        title: 'Latest',
        hasNextPage: false,
        error: { message: 'Something went wrong. Try again.' },
      }),
    );
    expect(mocks.dnsCaptured).toBeNull();
  });

  it('handles expanded section meta missing, mismatched provider and session failure', async () => {
    mocks.search = { provider: 'prov-a', section: 'latest' };
    mocks.binding = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    expect(mocks.captured?.expandedSection).toEqual({ providerId: 'prov-a', sectionId: 'latest' });
    expect(mocks.captured?.expandedSectionState).toBeUndefined();
    expect(mocks.sectionPageFn).not.toHaveBeenCalled();
    cleanup();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({ settings: { explicitContent: false } });
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    mocks.search = { provider: 'prov-b', section: 'latest' };
    mocks.sectionTitle = null;
    mocks.binding = { providerId: 'prov-b', sections: [] };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    expect(mocks.captured?.expandedSectionState).toBeUndefined();
    cleanup();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({ settings: { explicitContent: false } });
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    mocks.search = { provider: 'prov-b', section: 'latest' };
    mocks.sectionTitle = 'Latest B';
    mocks.binding = { providerId: 'prov-b', sections: [] };
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.expandedSectionState).toMatchObject({
        title: 'Latest B',
      }),
    );
    // Expanded section belongs to non-active provider so it stays disabled.
    expect(mocks.sectionPageFn).not.toHaveBeenCalled();
    cleanup();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({ settings: { explicitContent: false } });
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    mocks.search = { provider: 'prov-a', section: 'latest' };
    mocks.sectionTitle = 'Latest';
    mocks.binding = { providerId: 'prov-a', sections: [] };
    mocks.sectionPageFn.mockRejectedValueOnce(
      Object.assign(new Error('expired'), { code: 'gateway.session_expired' }),
    );
    renderRoute();
    await waitFor(() => expect(mocks.captured?.expandedSectionState?.error).toBeDefined());
    expect(mocks.captured?.sessionPrompt).toBe(mocks.sessionPrompt);
  });

  it('pages the expanded section, retries the next page and keeps load-more guarded', async () => {
    mocks.search = { provider: 'prov-a', section: 'latest' };
    mocks.sectionTitle = 'Latest';
    mocks.binding = { providerId: 'prov-a', sections: [] };
    mocks.sectionPageFn
      .mockResolvedValueOnce({
        results: [{ id: 'one', canonicalTitle: 'One' }],
        offset: 0,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        results: [{ id: 'two', canonicalTitle: 'Two' }],
        offset: 2,
        hasMore: false,
      });
    const { unmount } = renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.expandedSectionState).toMatchObject({
        title: 'Latest',
        hasNextPage: true,
      }),
    );
    expect(mocks.captured?.expandedSectionState).toMatchObject({
      results: [{ id: 'one' }],
      isLoading: false,
      isFetchingNextPage: false,
    });
    (mocks.captured!.onLoadMoreSection as () => void)();
    await waitFor(() => expect(mocks.captured?.expandedSectionState?.results).toHaveLength(2));
    expect(mocks.captured?.expandedSectionState).toMatchObject({ hasNextPage: false });
    unmount();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.settingsFn.mockResolvedValue({ settings: { explicitContent: false } });
    mocks.providersFn.mockResolvedValue(PROVIDERS);
    mocks.search = { provider: 'prov-a', section: 'latest' };
    mocks.sectionTitle = 'Latest';
    mocks.binding = { providerId: 'prov-a', sections: [] };
    mocks.sectionPageFn
      .mockResolvedValueOnce({
        results: [{ id: 'one', canonicalTitle: 'One' }],
        offset: 0,
        hasMore: true,
      })
      .mockRejectedValueOnce(new Error('next page failed'));
    renderRoute();
    await waitFor(() => expect(mocks.captured?.expandedSectionState?.hasNextPage).toBe(true));
    (mocks.captured!.onLoadMoreSection as () => void)();
    await waitFor(() =>
      expect(mocks.captured?.expandedSectionState).toMatchObject({
        nextPageError: { kind: 'unexpected', message: 'Something went wrong. Try again.' },
      }),
    );
    // A failed next page retries the next page instead of reloading page one.
    (mocks.captured!.onRetryExpandedSection as () => void)();
    await waitFor(() => expect(mocks.sectionPageFn).toHaveBeenCalledTimes(3));
  });

  it('loads the next preview rail page, deduplicates it and stops when the provider has no more', async () => {
    mocks.previewFns = {
      latest: async () => ({
        results: [
          { id: 'manga-1', canonicalTitle: 'One' },
          { id: 'manga-1', canonicalTitle: 'One' },
          { id: 'manga-2', canonicalTitle: 'Two' },
        ],
        hasMore: true,
      }),
      popular: async () => ({ results: [], hasMore: false }),
    };
    mocks.sectionPageFn.mockResolvedValueOnce({
      results: [
        { id: 'manga-2', canonicalTitle: 'Two' },
        { id: 'manga-3', canonicalTitle: 'Three' },
        { id: 'manga-3', canonicalTitle: 'Three' },
      ],
      offset: 16,
      hasMore: false,
    });
    renderRoute();
    const latestSection = () => {
      const data = mocks.captured?.data as
        | {
            providers: {
              sections: {
                id: string;
                results: { id?: string }[];
                hasMore?: boolean;
                isFetchingNextPage?: boolean;
                nextPageError?: unknown;
              }[];
            }[];
          }
        | undefined;
      return data?.providers[0]?.sections.find((section) => section.id === 'latest');
    };
    await waitFor(() =>
      expect(latestSection()).toMatchObject({
        id: 'latest',
        results: [{ id: 'manga-1' }, { id: 'manga-2' }],
        hasMore: true,
      }),
    );
    const capturedData = mocks.captured?.data as
      | { providers: { sections: { id: string; hasMore?: boolean }[] }[] }
      | undefined;
    expect(capturedData?.providers[0]?.sections[1]).toMatchObject({
      id: 'popular',
      results: [],
      hasMore: false,
    });
    const props = mocks.captured!;
    const loadMore = props.onLoadMoreRailSection as (sectionId: string) => void;
    const retry = props.onRetryRailSection as (sectionId: string) => void;
    expect(typeof loadMore).toBe('function');
    expect(retry).toBe(loadMore);

    act(() => loadMore('latest'));
    await waitFor(() => expect(mocks.sectionPageFn).toHaveBeenCalledTimes(1));
    expect(mocks.sectionPageFn.mock.calls[0]?.slice(2, 5)).toEqual(['latest', 16, 16]);
    await waitFor(() =>
      expect(latestSection()).toMatchObject({
        id: 'latest',
        results: [{ id: 'manga-1' }, { id: 'manga-2' }, { id: 'manga-3' }],
        hasMore: false,
      }),
    );
    expect(latestSection()?.isFetchingNextPage).toBeUndefined();
    // No more pages: a second call is a no-op.
    act(() => loadMore('latest'));
    expect(mocks.sectionPageFn).toHaveBeenCalledTimes(1);
  });

  it('keeps loaded rail titles when the next page fails and retries the same offset', async () => {
    mocks.previewFns = {
      latest: async () => ({
        results: [{ id: 'manga-1', canonicalTitle: 'One' }],
        hasMore: true,
      }),
      popular: async () => ({ results: [], hasMore: false }),
    };
    mocks.sectionPageFn.mockRejectedValueOnce(new Error('next page failed')).mockResolvedValueOnce({
      results: [{ id: 'manga-2', canonicalTitle: 'Two' }],
      offset: 16,
      hasMore: false,
    });
    renderRoute();
    const latestSection = () => {
      const data = mocks.captured?.data as
        | {
            providers: {
              sections: {
                id: string;
                results: { id?: string }[];
                hasMore?: boolean;
                isFetchingNextPage?: boolean;
                nextPageError?: unknown;
              }[];
            }[];
          }
        | undefined;
      return data?.providers[0]?.sections.find((section) => section.id === 'latest');
    };
    await waitFor(() =>
      expect(latestSection()).toMatchObject({
        id: 'latest',
        results: [{ id: 'manga-1' }],
        hasMore: true,
      }),
    );
    const props = mocks.captured!;
    act(() => (props.onLoadMoreRailSection as (sectionId: string) => void)('latest'));
    await waitFor(() =>
      expect(latestSection()).toMatchObject({
        id: 'latest',
        results: [{ id: 'manga-1' }],
        nextPageError: { message: 'Something went wrong. Try again.' },
      }),
    );
    const failedSection = latestSection();
    expect(failedSection?.results).toHaveLength(1);
    expect(failedSection?.nextPageError).toBeDefined();
    expect(failedSection?.isFetchingNextPage).toBeUndefined();
    // Retry asks the same page again, keeps the loaded title and appends the next.
    act(() => (mocks.captured!.onRetryRailSection as (sectionId: string) => void)('latest'));
    await waitFor(() => expect(mocks.sectionPageFn).toHaveBeenCalledTimes(2));
    expect(mocks.sectionPageFn.mock.calls[1]?.slice(2, 5)).toEqual(['latest', 16, 16]);
    await waitFor(() =>
      expect(latestSection()).toMatchObject({
        id: 'latest',
        results: [{ id: 'manga-1' }, { id: 'manga-2' }],
        hasMore: false,
      }),
    );
    expect(latestSection()?.nextPageError).toBeUndefined();
  });

  it('falls back to no provider data when the provider list is empty', async () => {
    mocks.providersFn.mockResolvedValue([]);
    mocks.account = {
      gateway: false,
      pending: false,
      providerEnabled: true,
      signedIn: undefined,
      epoch: 1,
    };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toEqual({ providers: [] }));
    expect(mocks.captured?.selectedProviderId).toBeNull();
    expect(mocks.captured?.showProviderHint).toBe(true);
  });

  it('wires extended Discover sections and genre tiles for a recipe shop and expands a genre tile', async () => {
    const recipeProvider: DiscoverProviderDescriptor = {
      providerId: 'recipe-shop',
      providerName: 'Recipe Shop',
      selectionScopeKey: 'scope-recipe',
      sections: [
        {
          id: 'latest',
          title: 'Recientes',
          capability: 'discovery.latest',
          browse: 'browseLatest',
        } as never,
        {
          id: 'trending',
          title: 'Tendencias del mes',
          capability: 'discovery.browse',
          browse: 'browseTrending',
        } as never,
        {
          id: 'popular',
          title: 'Populares',
          capability: 'discovery.popular',
          browse: 'browsePopular',
        } as never,
        {
          id: 'recent',
          title: 'Añadidos recientemente',
          capability: 'discovery.browse',
          browse: 'browseRecent',
        } as never,
        {
          id: 'top-rated',
          title: 'Mejor valorados',
          capability: 'discovery.browse',
          browse: 'browseTopRated',
        } as never,
        {
          id: 'finished',
          title: 'Terminadas: léelas de un tirón',
          capability: 'discovery.browse',
          browse: 'browseFinished',
        } as never,
      ],
      genres: [
        {
          id: 'genre-action',
          title: 'Acción',
          capability: 'discovery.browse',
          browse: 'browseGenre',
          tagId: 'accion',
        } as never,
        {
          id: 'genre-romance',
          title: 'Romance',
          capability: 'discovery.browse',
          browse: 'browseGenre',
          tagId: 'romance',
        } as never,
      ],
    };
    mocks.providersFn.mockResolvedValue([recipeProvider]);
    mocks.previewFns = {
      latest: async () => ({ results: [{ id: 'r-latest', canonicalTitle: 'Latest Title' }] }),
      trending: async () => ({ results: [{ id: 'r-trend', canonicalTitle: 'Trending Title' }] }),
      popular: async () => ({ results: [{ id: 'r-pop', canonicalTitle: 'Popular Title' }] }),
      recent: async () => ({ results: [{ id: 'r-rec', canonicalTitle: 'Recent Title' }] }),
      'top-rated': async () => ({ results: [{ id: 'r-top', canonicalTitle: 'Top Title' }] }),
      finished: async () => ({ results: [{ id: 'r-fin', canonicalTitle: 'Finished Title' }] }),
    };

    const { unmount } = renderRoute();
    await waitFor(() => {
      const data = mocks.captured?.data as
        | {
            providers: {
              providerId: string;
              genres?: { id: string; title: string }[];
              sections: { id: string; status: string }[];
            }[];
          }
        | undefined;
      expect(data?.providers[0]?.sections.every((section) => section.status === 'ok')).toBe(true);
    });
    const data = mocks.captured!.data as {
      providers: {
        providerId: string;
        genres?: { id: string; title: string }[];
        sections: { id: string; status: string }[];
      }[];
    };
    expect(data.providers[0]?.sections.map((section) => section.id)).toEqual([
      'latest',
      'trending',
      'popular',
      'recent',
      'top-rated',
      'finished',
    ]);
    expect(data.providers[0]?.genres?.map((genre) => [genre.id, genre.title])).toEqual([
      ['genre-action', 'Acción'],
      ['genre-romance', 'Romance'],
    ]);
    unmount();

    // Expanding a genre tile fetches that genre section through fetchProviderSectionPage.
    mocks.search = { provider: 'recipe-shop', section: 'genre-action' };
    mocks.sectionTitle = 'Acción';
    mocks.binding = { providerId: 'recipe-shop', sections: [] };
    mocks.sectionPageFn.mockResolvedValueOnce({
      results: [{ id: 'r-action-1', canonicalTitle: 'Action Hit' }],
      offset: 0,
      hasMore: false,
    });
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.expandedSectionState).toMatchObject({
        title: 'Acción',
        results: [{ id: 'r-action-1', canonicalTitle: 'Action Hit' }],
      }),
    );
    expect(mocks.sectionPageFn).toHaveBeenCalledWith(
      mocks.db,
      mocks.binding,
      'genre-action',
      0,
      2,
      expect.any(AbortSignal),
      true,
    );
  });

  it('keeps staged secondary previews from double-fetching when Retry resets all failed sections', async () => {
    const sections = [
      { id: 'latest', title: 'Latest', capability: 'discovery.latest', browse: 'browseLatest' },
      {
        id: 'trending',
        title: 'Trending',
        capability: 'discovery.browse',
        browse: 'browseTrending',
      },
      { id: 'popular', title: 'Popular', capability: 'discovery.popular', browse: 'browsePopular' },
      { id: 'recent', title: 'Recent', capability: 'discovery.browse', browse: 'browseRecent' },
      {
        id: 'top-rated',
        title: 'Top Rated',
        capability: 'discovery.browse',
        browse: 'browseTopRated',
      },
      {
        id: 'finished',
        title: 'Finished',
        capability: 'discovery.browse',
        browse: 'browseFinished',
      },
    ];
    mocks.providersFn.mockResolvedValue([
      {
        providerId: 'recipe-shop',
        providerName: 'Recipe Shop',
        selectionScopeKey: 'recipe-shop',
        sections: sections as never,
      },
    ]);

    const callsBySection = new Map<string, number>();
    const pendingPrimaries: (() => void)[] = [];
    const primaryIds = new Set(['latest', 'trending', 'popular']);

    mocks.previewFns = Object.fromEntries(
      sections.map((section) => [
        section.id,
        () => {
          callsBySection.set(section.id, (callsBySection.get(section.id) ?? 0) + 1);
          if (primaryIds.has(section.id)) {
            return new Promise<never>((_resolve, reject) => {
              pendingPrimaries.push(() => reject(new Error('HTTP 403')));
            });
          }
          return Promise.reject(new Error('HTTP 403'));
        },
      ]),
    );

    renderRoute();
    // Cold load: primary rails fire first while secondary rails stay staged.
    await waitFor(() => {
      expect(pendingPrimaries).toHaveLength(3);
    });
    expect(callsBySection.get('recent') ?? 0).toBe(0);
    expect(callsBySection.get('top-rated') ?? 0).toBe(0);
    expect(callsBySection.get('finished') ?? 0).toBe(0);

    // Let primary rails fail -> secondary rails unlock and fail once.
    while (pendingPrimaries.length > 0) pendingPrimaries.shift()!();
    await waitFor(() => {
      const data = mocks.captured?.data as
        | { providers: { sections: { id: string; status: string }[] }[] }
        | undefined;
      expect(data?.providers[0]?.sections.every((s) => s.status === 'error')).toBe(true);
    });
    expect(sections.map((s) => callsBySection.get(s.id))).toEqual([1, 1, 1, 1, 1, 1]);

    // Retry all sections synchronously: secondary fails immediately while primary is still in flight.
    const onRetrySection = mocks.captured?.onRetrySection as (id: string) => void;
    for (const round of [2, 3]) {
      act(() => {
        for (const section of sections) onRetrySection(section.id);
      });
      await waitFor(() => {
        expect(pendingPrimaries).toHaveLength(3);
      });
      // Give secondary rejections a turn to settle before primary finishes.
      await new Promise((resolve) => setTimeout(resolve, 20));
      act(() => {
        while (pendingPrimaries.length > 0) pendingPrimaries.shift()!();
      });
      await waitFor(() => {
        const data = mocks.captured?.data as
          | { providers: { sections: { id: string; status: string }[] }[] }
          | undefined;
        expect(data?.providers[0]?.sections.every((s) => s.status === 'error')).toBe(true);
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(sections.map((s) => callsBySection.get(s.id))).toEqual([
        round,
        round,
        round,
        round,
        round,
        round,
      ]);
    }
  });
});
