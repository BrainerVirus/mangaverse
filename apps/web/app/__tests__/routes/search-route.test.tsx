/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as DbBrowserModule from '@app/db/browser';
import type { SavedSearchEntry } from '@app/db';
import type * as ProviderOptionsModule from '../../queries/provider-query-options.js';
import type * as SearchModule from '@/features/search';
import type * as SettingsModule from '@/features/settings';
import type { MangaIdentity } from '@app/shared';
import { searchQueryKeys } from '@/features/search';
import type { SearchPageData, SearchViewState } from '@/features/search';
import type { SearchProviderInfo } from '../../queries/provider-query-options.js';
import { settingsQueryKeys } from '@/features/settings';

const mocks = vi.hoisted(() => ({
  fetchSearchPage:
    vi.fn<
      (
        db: unknown,
        viewState: SearchViewState,
        explicitContent?: boolean,
      ) => Promise<SearchPageData>
    >(),
  listSearchProviders: vi.fn<() => Promise<SearchProviderInfo[]>>(),
  fetchProviderSearchIdentities:
    vi.fn<
      (
        db: unknown,
        providerId: string,
        query: string,
        signal: AbortSignal,
      ) => Promise<readonly MangaIdentity[]>
    >(),
  listSavedSearches: vi.fn<() => Promise<readonly SavedSearchEntry[]>>(),
  upsertSavedSearch: vi.fn<(db: unknown, input: Record<string, unknown>) => Promise<string>>(),
  removeSavedSearch: vi.fn<(db: unknown, id: string) => Promise<boolean>>(),
  fetchAppSettings:
    vi.fn<
      (
        db: unknown,
      ) => Promise<{ settings: { explicitContent: boolean; showProviderErrors: boolean } }>
    >(),
  recordSearchQuery: vi.fn<(db: unknown, query: string) => Promise<void>>(),
  navigate: vi.fn<(options: unknown) => void>(),
  useSearch: vi.fn<() => { q?: string }>(),
}));

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: mocks.useSearch }),
  useNavigate: () => mocks.navigate,
  useRouterState: (opts?: { select?: (state: { location: { state: object } }) => unknown }) => {
    const state = { location: { state: { __TSR_index: 0 } } };
    return opts?.select ? opts.select(state) : state;
  },
}));

vi.mock('@/features/search', async (importOriginal) => {
  const actual = await importOriginal<typeof SearchModule>();
  return {
    ...actual,
    fetchSearchPage: mocks.fetchSearchPage,
    recordSearchQuery: mocks.recordSearchQuery,
  };
});

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return { ...actual, fetchAppSettings: mocks.fetchAppSettings };
});

const db = {};

vi.mock('../../lib/local-db.js', () => ({
  getLocalDb: () => db,
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => db,
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => vi.fn<() => void>(),
}));

vi.mock('../../queries/provider-query-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderOptionsModule>();
  return {
    ...actual,
    listSearchProviders: mocks.listSearchProviders,
    fetchProviderSearchIdentities: mocks.fetchProviderSearchIdentities,
  };
});

vi.mock('@app/db/browser', async (importOriginal) => {
  const actual = await importOriginal<typeof DbBrowserModule>();
  return {
    ...actual,
    listSavedSearches: () => mocks.listSavedSearches(),
    upsertSavedSearch: (db: unknown, input: Record<string, unknown>) =>
      mocks.upsertSavedSearch(db, input),
    removeSavedSearch: (db: unknown, id: string) => mocks.removeSavedSearch(db, id),
  };
});

import { Route } from '../../routes/search.js';

// VirtualSearchGrid measures its container; jsdom has no ResizeObserver.
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// The language combobox scrolls its highlighted option into view; jsdom has no layout.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

const SearchRoute = Route.options.component;

if (SearchRoute === undefined) {
  throw new Error('The /search route must expose its component.');
}

function makeIdentity(title: string): MangaIdentity {
  return {
    id: `manga-${title}` as MangaIdentity['id'],
    canonicalTitle: title,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: 'map-1' as MangaIdentity['defaultProviderMappingId'],
    merged: false,
  };
}

function localPage(viewState: SearchViewState): SearchPageData {
  const query = viewState.query.trim();
  return {
    results: query.length > 0 ? [makeIdentity(`Local ${query}`)] : [],
    recentSearches: [{ id: 'recent-1', query: 'berserk', searchedAt: '2026-10-20T00:00:00Z' }],
    viewState,
  };
}

function emptyPage(viewState: SearchViewState): SearchPageData {
  return { results: [], recentSearches: [], viewState };
}

describe('/search route', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useSearch.mockReturnValue({});
    mocks.fetchAppSettings.mockResolvedValue({
      settings: { explicitContent: false, showProviderErrors: true },
    });
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(localPage(viewState)),
    );
    mocks.listSearchProviders.mockResolvedValue([{ providerId: 'fixture', label: 'fixture' }]);
    mocks.fetchProviderSearchIdentities.mockResolvedValue([]);
    mocks.listSavedSearches.mockResolvedValue([]);
    mocks.upsertSavedSearch.mockResolvedValue('saved-1');
    mocks.removeSavedSearch.mockResolvedValue(true);
    mocks.recordSearchQuery.mockResolvedValue(undefined);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SearchRoute />
        </QueryClientProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function setQuery(value: string) {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error('Missing search input');
    setInputValue(input, value);
  }

  function setInputValue(input: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /**
   * The language filter is a combobox (W3.5): typing only queries the list, Enter commits
   * the highlighted language. The displayed text is the language's name, never its code.
   */
  function commitLanguage(name: string) {
    const input = inputByLabel('Language filter');
    setInputValue(input, name);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  }

  async function setProviders(providers: SearchProviderInfo[]) {
    mocks.listSearchProviders.mockResolvedValue(providers);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    });
  }

  async function setSavedSearches(entries: readonly SavedSearchEntry[]) {
    mocks.listSavedSearches.mockResolvedValue(entries);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: searchQueryKeys.savedSearches() });
    });
  }

  function inputByLabel(label: string): HTMLInputElement {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (!input) throw new Error(`Missing input ${label}`);
    return input;
  }

  function buttonByText(label: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === label,
    );
  }

  /** The page's provider status, not a tag field's (empty) rejected-tags region. */
  function providerStatus(): Element | null {
    return (
      [...container.querySelectorAll('output')].find(
        (output) => output.closest('[aria-label="Search filters"]') === null,
      ) ?? null
    );
  }

  async function hideProviderErrors() {
    await vi.waitFor(() => expect(mocks.fetchAppSettings).toHaveBeenCalled());
    await act(async () => {
      queryClient.setQueryData(settingsQueryKeys.app(), {
        settings: { explicitContent: false, showProviderErrors: false },
      });
    });
  }

  async function enableExplicitContent() {
    await vi.waitFor(() => expect(mocks.fetchAppSettings).toHaveBeenCalled());
    await act(async () => {
      queryClient.setQueryData(settingsQueryKeys.app(), {
        settings: { explicitContent: true, showProviderErrors: true },
      });
    });
  }

  /** Mounts the route again, e.g. after changing what the URL or the local read returns. */
  function remount() {
    act(() => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <div />
        </QueryClientProvider>,
      );
    });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SearchRoute />
        </QueryClientProvider>,
      );
    });
  }

  it('Given an empty query and no history, Then a neutral prompt shows instead of "No results found"', async () => {
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(emptyPage(viewState)),
    );
    remount();

    await vi.waitFor(() => expect(container.textContent).toContain('Search your manga'));
    expect(container.textContent).not.toContain('No matches for');
  });

  it('Given ?q= in the URL, When the page opens, Then the query is filled in and searched', async () => {
    mocks.useSearch.mockReturnValue({ q: 'berserk' });
    remount();

    expect(inputByLabel('Search manga').value).toBe('berserk');
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    expect(
      mocks.fetchSearchPage.mock.calls.some(([, viewState]) => viewState.query === 'berserk'),
    ).toBe(true);
  });

  it('Given a typed query, When it settles, Then the URL is replaced so Back can restore it', async () => {
    await act(async () => setQuery('berserk'));

    await vi.waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        search: { q: 'berserk' },
        replace: true,
        resetScroll: false,
      }),
    );
    // Replacing keeps one history entry: typing never pushes one per keystroke.
    expect(mocks.navigate).not.toHaveBeenCalledWith(expect.objectContaining({ replace: false }));
  });

  it('Given rapid typing, Then only the settled term reaches provider search', async () => {
    mocks.fetchProviderSearchIdentities.mockResolvedValue([]);
    // Wait for initial provider list and selection scopes (which dynamically load
    // local DB procedures on first call) to settle before freezing timers.
    await vi.waitFor(() => {
      expect(
        queryClient
          .getQueriesData({ queryKey: ['provider-selection', 'search'] })
          .some(([, data]) => Array.isArray(data) && data.length > 0),
      ).toBe(true);
    });
    // Fake timers make the pre-elapse assertion deterministic: a real 250ms
    // timer can fire during a CPU stall before the assertion runs.
    vi.useFakeTimers();
    try {
      await act(async () => {
        setQuery('b');
        setQuery('be');
        setQuery('ber');
      });

      // The debounce has not elapsed: no intermediate provider query started.
      expect(mocks.fetchProviderSearchIdentities).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalledWith(
        expect.anything(),
        'fixture',
        'ber',
        expect.anything(),
        false,
      );
      const terms = mocks.fetchProviderSearchIdentities.mock.calls.map((call) => call[2]);
      expect(terms).toEqual(['ber']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Given a filter, When it changes, Then the URL carries it with the query', async () => {
    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());

    await act(async () => commitLanguage('English'));

    await vi.waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          search: expect.objectContaining({ q: 'berserk', language: 'en' }),
          replace: true,
        }),
      ),
    );
  });

  it('Given a restored URL after Back or reload, Then the query and filters fill back in', async () => {
    mocks.useSearch.mockReturnValue({ q: 'naruto', language: 'en', rating: 'safe' });
    remount();

    expect(inputByLabel('Search manga').value).toBe('naruto');
    // The combobox displays the language's name; the committed code stays `en` (asserted
    // through the fetch filters below).
    await vi.waitFor(() => expect(inputByLabel('Language filter').value).toBe('English'));
    await vi.waitFor(() => expect(buttonByText('Local naruto')).toBeDefined());
    expect(
      mocks.fetchSearchPage.mock.calls.some(
        ([, viewState]) =>
          viewState.query === 'naruto' &&
          viewState.filters?.language === 'en' &&
          viewState.filters?.contentRating === 'safe',
      ),
    ).toBe(true);
  });

  it('Given results, Then the result count shows once', async () => {
    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    // The provider debounce settles before the count is final.
    await vi.waitFor(() => expect(container.textContent?.match(/1 result(?!s)/g)).toHaveLength(1));
  });

  it('Given a provider failure, Then the notice sits above the filters and the results', async () => {
    mocks.fetchProviderSearchIdentities.mockRejectedValue(new Error('provider offline'));

    await act(async () => setQuery('berserk'));

    // The local read and the provider settle independently; wait for both.
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    await vi.waitFor(() =>
      expect(providerStatus()?.textContent).toContain('Provider search unavailable'),
    );
    const notice = providerStatus()!;
    const filters = container.querySelector('section[aria-label="Search filters"]')!;
    const result = buttonByText('Local berserk')!;
    expect(notice.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Given local results, When the provider is slow, Then local results render before the provider answers', async () => {
    let resolveProvider!: (identities: readonly MangaIdentity[]) => void;
    mocks.fetchProviderSearchIdentities.mockImplementation(
      () =>
        new Promise<readonly MangaIdentity[]>((resolve) => {
          resolveProvider = resolve;
        }),
    );

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    await vi.waitFor(() => expect(providerStatus()?.textContent).toContain('Searching providers…'));
    await vi.waitFor(() => expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalled());
    expect(container.textContent).not.toContain('No matches for');

    await act(async () => {
      resolveProvider([makeIdentity('LOCAL BERSERK'), makeIdentity('Provider Series')]);
    });

    await vi.waitFor(() => expect(buttonByText('Provider Series')).toBeDefined());
    // Same title, different provider mapping: both works stay visible.
    expect(buttonByText('Local berserk')).toBeDefined();
    expect(buttonByText('LOCAL BERSERK')).toBeDefined();
    expect(providerStatus()).toBeNull();
  });

  it('Given a provider failure, Then local results stay visible with a quiet retryable notice', async () => {
    mocks.fetchProviderSearchIdentities.mockRejectedValue(new Error('provider offline'));

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    await vi.waitFor(() =>
      expect(providerStatus()?.textContent).toContain('Provider search unavailable'),
    );

    expect(buttonByText('Local berserk')).toBeDefined();
    expect(buttonByText('Retry')).toBeDefined();
    expect(container.textContent).not.toContain('Could not load search');
    expect(container.textContent).not.toContain('No matches for');
  });

  it('Given no local matches and a provider failure, Then a distinct provider-unavailable state offers Retry', async () => {
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(emptyPage(viewState)),
    );
    mocks.fetchProviderSearchIdentities.mockRejectedValue(new Error('provider offline'));

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(container.textContent).toContain('Provider search unavailable'));
    expect(buttonByText('Retry')).toBeDefined();
    expect(container.textContent).not.toContain('No matches for');
    expect(container.textContent).not.toContain('Could not load search');
  });

  it('Given show provider errors is off and no local matches, Then only the ordinary empty state shows', async () => {
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(emptyPage(viewState)),
    );
    mocks.fetchProviderSearchIdentities.mockRejectedValue(new Error('provider offline'));
    await hideProviderErrors();

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(container.textContent).toContain('No matches for “berserk”'));
    expect(container.textContent).not.toContain('Provider search unavailable');
    expect(container.textContent).not.toContain('Searching providers…');
    expect(buttonByText('Retry')).toBeUndefined();
    expect(container.textContent).not.toContain('Could not load search');
  });

  it('Given show provider errors is off and local results, Then the results stay and no notice appears', async () => {
    mocks.fetchProviderSearchIdentities.mockRejectedValue(new Error('provider offline'));
    await hideProviderErrors();

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    await vi.waitFor(() => expect(container.textContent).not.toContain('Searching providers…'));

    expect(buttonByText('Local berserk')).toBeDefined();
    expect(container.textContent).not.toContain('Provider search unavailable');
    expect(buttonByText('Retry')).toBeUndefined();
  });

  it('Given no local matches and a slow provider, Then the empty state waits for the provider', async () => {
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(emptyPage(viewState)),
    );
    let resolveProvider!: (identities: readonly MangaIdentity[]) => void;
    mocks.fetchProviderSearchIdentities.mockImplementation(
      () =>
        new Promise<readonly MangaIdentity[]>((resolve) => {
          resolveProvider = resolve;
        }),
    );

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(providerStatus()?.textContent).toContain('Searching providers…'));
    await vi.waitFor(() => expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalled());
    expect(container.textContent).not.toContain('No matches for');
    expect(container.textContent).not.toContain('Provider search unavailable');

    await act(async () => {
      resolveProvider([]);
    });

    await vi.waitFor(() => expect(container.textContent).toContain('No matches for “berserk”'));
  });

  it('Given a failed provider search with no local matches, When Retry runs, Then only the provider refetches', async () => {
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) =>
      Promise.resolve(emptyPage(viewState)),
    );
    // The first failure is retried once automatically, so both of those attempts
    // must fail before the Retry control appears and the manual retry can succeed.
    mocks.fetchProviderSearchIdentities
      .mockRejectedValueOnce(new Error('provider offline'))
      .mockRejectedValueOnce(new Error('provider offline'))
      .mockResolvedValueOnce([makeIdentity('Provider Series')]);

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Retry')).toBeDefined());
    const localReads = mocks.fetchSearchPage.mock.calls.length;
    const recordedQueries = mocks.recordSearchQuery.mock.calls.length;

    await act(async () => {
      buttonByText('Retry')?.click();
    });

    await vi.waitFor(() => expect(buttonByText('Provider Series')).toBeDefined());
    expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalledTimes(3);
    expect(mocks.fetchSearchPage).toHaveBeenCalledTimes(localReads);
    expect(mocks.recordSearchQuery).toHaveBeenCalledTimes(recordedQueries);
    expect(container.textContent).not.toContain('Provider search unavailable');
  });

  it('Given a blank query, Then no provider request is made', async () => {
    await vi.waitFor(() => expect(buttonByText('berserk')).toBeDefined());

    expect(mocks.fetchProviderSearchIdentities).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'Given explicit content is %s, When a pending history write finishes after clearing, Then fresh recents render',
    async (explicitContent) => {
      await vi.waitFor(() => expect(buttonByText('berserk')).toBeDefined());
      await act(async () => {
        queryClient.setQueryData(settingsQueryKeys.app(), { settings: { explicitContent } });
      });

      let savedQuery = 'berserk';
      let finishWrite!: () => void;
      mocks.fetchSearchPage.mockImplementation((_db, viewState) =>
        Promise.resolve({
          ...localPage(viewState),
          recentSearches: [
            { id: 'recent-1', query: savedQuery, searchedAt: '2026-10-20T00:00:00Z' },
          ],
        }),
      );
      mocks.recordSearchQuery.mockImplementation(
        (_db, query) =>
          new Promise<void>((resolve) => {
            finishWrite = () => {
              savedQuery = query;
              resolve();
            };
          }),
      );

      await act(async () => setQuery('naruto'));
      await vi.waitFor(() => expect(buttonByText('Local naruto')).toBeDefined());
      await act(async () => setQuery(''));
      await vi.waitFor(() => expect(buttonByText('berserk')).toBeDefined());
      const providerCalls = mocks.fetchProviderSearchIdentities.mock.calls.length;

      await act(async () => finishWrite());

      await vi.waitFor(() => expect(buttonByText('naruto')).toBeDefined());
      expect(buttonByText('berserk')).toBeUndefined();
      expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalledTimes(providerCalls);
    },
  );

  it('Given a slow provider, When the query clears, Then recent searches render without waiting', async () => {
    let resolveProvider!: (identities: readonly MangaIdentity[]) => void;
    mocks.fetchProviderSearchIdentities.mockImplementation(
      () =>
        new Promise<readonly MangaIdentity[]>((resolve) => {
          resolveProvider = resolve;
        }),
    );

    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    await vi.waitFor(() => expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalled());

    await act(async () => setQuery(''));

    await vi.waitFor(() => expect(buttonByText('berserk')).toBeDefined());
    expect(providerStatus()).toBeNull();

    await act(async () => {
      resolveProvider([]);
    });
  });

  it('Given a pending provider request, When the query changes, Then the old request is aborted', async () => {
    const signals: AbortSignal[] = [];
    mocks.fetchProviderSearchIdentities.mockImplementation(
      (_db: unknown, _providerId: string, _query: string, signal: AbortSignal) => {
        signals.push(signal);
        return new Promise<readonly MangaIdentity[]>(() => {});
      },
    );

    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(signals).toHaveLength(1));

    await act(async () => setQuery('naruto'));

    await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  });

  it('Given a slow local read for the next query, When typing, Then previous results stay on screen', async () => {
    let resolveNext!: (page: SearchPageData) => void;
    mocks.fetchSearchPage.mockImplementation((_db, viewState: SearchViewState) => {
      if (viewState.query === 'naruto') {
        return new Promise<SearchPageData>((resolve) => (resolveNext = resolve));
      }
      return Promise.resolve(localPage(viewState));
    });

    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());

    await act(async () => setQuery('naruto'));
    await vi.waitFor(() =>
      expect(mocks.fetchSearchPage).toHaveBeenCalledWith(
        db,
        expect.objectContaining({ query: 'naruto' }),
        false,
      ),
    );

    // The grid is not replaced by a loading state while the next read runs.
    expect(buttonByText('Local berserk')).toBeDefined();

    await act(async () => resolveNext(localPage({ query: 'naruto' })));
    await vi.waitFor(() => expect(buttonByText('Local naruto')).toBeDefined());
  });

  it('Given app settings still loading, When a query is typed, Then local results are not gated', async () => {
    act(() => root.unmount());
    mocks.fetchAppSettings.mockImplementation(() => new Promise(() => {}));
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}
        >
          <SearchRoute />
        </QueryClientProvider>,
      );
    });

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());
    expect(mocks.fetchProviderSearchIdentities).not.toHaveBeenCalled();
  });

  it('Given two providers, When one fails, Then the other keeps its results and Retry refetches only the failure', async () => {
    await setProviders([
      { providerId: 'prov-a', label: 'prov-a' },
      { providerId: 'prov-b', label: 'prov-b' },
    ]);
    let firstProviderCalls = 0;
    mocks.fetchProviderSearchIdentities.mockImplementation((_db, providerId) => {
      if (providerId === 'prov-a') {
        firstProviderCalls += 1;
        // Initial attempt and the automatic retry both fail; the manual Retry
        // click is the third call and succeeds.
        return firstProviderCalls < 3
          ? Promise.reject(new Error('provider offline'))
          : Promise.resolve([makeIdentity('Provider Mars')]);
      }
      return Promise.resolve([makeIdentity('Provider Venus')]);
    });

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() => expect(buttonByText('Provider Venus')).toBeDefined());
    await vi.waitFor(() => expect(container.textContent).toContain('Provider search unavailable'));
    expect(buttonByText('Provider Mars')).toBeUndefined();

    await act(async () => {
      buttonByText('Retry')?.click();
    });

    await vi.waitFor(() => expect(buttonByText('Provider Mars')).toBeDefined());
    expect(firstProviderCalls).toBe(3);
    expect(
      mocks.fetchProviderSearchIdentities.mock.calls.filter((call) => call[1] === 'prov-b'),
    ).toHaveLength(1);
    expect(container.textContent).not.toContain('Provider search unavailable');
  });

  it('Given two providers, When one is selected, Then its chip is pressed and the other is filtered out', async () => {
    await setProviders([
      { providerId: 'prov-a', label: 'prov-a' },
      { providerId: 'prov-b', label: 'prov-b' },
    ]);
    mocks.fetchProviderSearchIdentities.mockResolvedValue([makeIdentity('Remote Series')]);

    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('prov-b')).toBeDefined());

    await act(async () => {
      buttonByText('prov-b')?.click();
    });

    await vi.waitFor(() => {
      const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')].map((button) =>
        button.textContent?.trim(),
      );
      expect(pressed).toEqual(['prov-b']);
    });
  });

  it('Given a selected provider, When All providers is clicked, Then only All stays pressed and every provider is queried', async () => {
    await setProviders([
      { providerId: 'prov-a', label: 'prov-a' },
      { providerId: 'prov-b', label: 'prov-b' },
    ]);
    mocks.fetchProviderSearchIdentities.mockResolvedValue([makeIdentity('Remote Series')]);

    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('prov-b')).toBeDefined());

    await act(async () => {
      buttonByText('prov-b')?.click();
    });
    await vi.waitFor(() => {
      const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')].map((button) =>
        button.textContent?.trim(),
      );
      expect(pressed).toEqual(['prov-b']);
    });

    await act(async () => {
      buttonByText('All providers')?.click();
    });

    await vi.waitFor(() => {
      const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')].map((button) =>
        button.textContent?.trim(),
      );
      expect(pressed).toEqual(['All providers']);
    });
    await vi.waitFor(() => {
      const queried = new Set(
        mocks.fetchProviderSearchIdentities.mock.calls.map((call) => call[1]),
      );
      expect(queried).toEqual(new Set(['prov-a', 'prov-b']));
    });
  });

  it('Given a saved search naming a removed provider, When applied, Then it recovers to All providers', async () => {
    await setProviders([{ providerId: 'prov-b', label: 'prov-b' }]);
    mocks.fetchProviderSearchIdentities.mockResolvedValue([makeIdentity('Remote Series')]);
    await setSavedSearches([
      {
        id: 'saved-1',
        name: 'Old provider',
        query: 'berserk',
        filter: { providerId: 'prov-a' },
        createdAt: '2026-10-20T00:00:00Z',
      },
    ]);

    await vi.waitFor(() => expect(buttonByText('Old provider')).toBeDefined());
    await act(async () => {
      buttonByText('Old provider')?.click();
    });

    await vi.waitFor(() => {
      const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')].map((button) =>
        button.textContent?.trim(),
      );
      expect(pressed).toEqual(['All providers']);
    });
    await vi.waitFor(() =>
      expect(mocks.fetchProviderSearchIdentities).toHaveBeenCalledWith(
        db,
        'prov-b',
        'berserk',
        expect.any(AbortSignal),
        false,
      ),
    );
    expect(
      mocks.fetchProviderSearchIdentities.mock.calls.filter((call) => call[1] === 'prov-a'),
    ).toHaveLength(0);
  });

  it('Given explicit content is on, Then the local page and provider queries carry it', async () => {
    await setProviders([{ providerId: 'prov-a', label: 'prov-a' }]);
    await enableExplicitContent();

    await act(async () => setQuery('berserk'));

    await vi.waitFor(() =>
      expect(mocks.fetchSearchPage).toHaveBeenCalledWith(
        db,
        expect.objectContaining({ query: 'berserk' }),
        true,
      ),
    );
    await vi.waitFor(() =>
      expect(
        queryClient.getQueryCache().find({
          queryKey: searchQueryKeys.provider('prov-a', 'berserk', true, 'missing|app:all'),
          exact: true,
        }),
      ).toBeDefined(),
    );
    expect(
      queryClient
        .getQueryCache()
        .find({ queryKey: searchQueryKeys.page({ query: 'berserk' }, true), exact: true }),
    ).toBeDefined();
  });

  it('Given local results, When the temporary language filter changes, Then the local read and provider query follow it without touching saved settings', async () => {
    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());

    await act(async () => commitLanguage('English'));

    await vi.waitFor(() =>
      expect(mocks.fetchSearchPage).toHaveBeenCalledWith(
        db,
        expect.objectContaining({
          query: 'berserk',
          filters: expect.objectContaining({ language: 'en' }),
        }),
        false,
      ),
    );
    // The temporary filter is a query overlay with its own provider scope key.
    await vi.waitFor(() =>
      expect(
        mocks.fetchProviderSearchIdentities.mock.calls.some(
          (call) => call[1] === 'fixture' && (call as unknown[])[5] === 'en',
        ),
      ).toBe(true),
    );
    expect(JSON.stringify(queryClient.getQueryData(settingsQueryKeys.app()))).not.toContain(
      '"language":"en"',
    );
  });

  it('Given saved searches, When one is applied or deleted, Then the view and the saved row follow', async () => {
    await setSavedSearches([
      {
        id: 'saved-1',
        name: 'English action',
        query: 'berserk',
        filter: { language: 'en', sort: 'title' },
        createdAt: '2026-10-20T00:00:00Z',
      },
    ]);

    await vi.waitFor(() => expect(buttonByText('English action')).toBeDefined());

    await act(async () => {
      buttonByText('English action')?.click();
    });

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(searchInput?.value).toBe('berserk');
    // Displayed as the language's name; the saved code underneath is still `en`.
    expect(inputByLabel('Language filter').value).toBe('English');

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Delete saved search English action"]')
        ?.click();
    });

    await vi.waitFor(() => expect(mocks.removeSavedSearch).toHaveBeenCalledWith(db, 'saved-1'));
  });

  it('Given a query, When it is saved with an existing name, Then the existing row is updated', async () => {
    await setSavedSearches([
      {
        id: 'saved-1',
        name: 'My search',
        query: 'older query',
        createdAt: '2026-10-20T00:00:00Z',
      },
    ]);
    await act(async () => setQuery('berserk'));
    await vi.waitFor(() => expect(buttonByText('Local berserk')).toBeDefined());

    await act(async () => {
      buttonByText('Save search')?.click();
    });

    const nameInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="Saved search name"]',
    );
    if (nameInput === null) throw new Error('Missing saved search name input');
    await act(async () => setInputValue(nameInput, 'My search'));

    const saveButton = [...document.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Save',
    );
    await act(async () => saveButton?.click());

    await vi.waitFor(() =>
      expect(mocks.upsertSavedSearch).toHaveBeenCalledWith(
        db,
        expect.objectContaining({ id: 'saved-1', name: 'My search', query: 'berserk' }),
      ),
    );
  });
});
