/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createFeedback } from '../../lib/feedback.js';
import type { ProviderContract } from '@app/extensions-sdk';
import type * as LibraryModule from '@/features/library';
import type * as SearchModule from '@/features/search';
import type * as SettingsModule from '@/features/settings';
import type { ExtensionInstallMetadata } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';
import type { ProviderAppBinding } from '../../lib/provider-registry.js';

const mocks = vi.hoisted(() => ({
  binding: {
    providerId: 'healthy',
    sections: [
      { id: 'latest', title: 'Latest', capability: 'discovery.latest', browse: 'browseLatest' },
      { id: 'popular', title: 'Popular', capability: 'discovery.popular', browse: 'browsePopular' },
    ],
    toSearchIdentities: (items: readonly unknown[]) => items,
  },
  search: {} as Record<string, unknown>,
  bindings: [] as unknown[],
  readInstalledExtensions: vi.fn<(db: unknown) => Promise<readonly ExtensionInstallMetadata[]>>(),
  resolveInstalledProviderFrom:
    vi.fn<
      (
        installed: readonly ExtensionInstallMetadata[],
        providerId: string,
      ) => ProviderContract | null
    >(),
  fetchAppSettings: vi.fn<(db: unknown) => Promise<{ settings: { explicitContent: boolean } }>>(),
  navigate: vi.fn<(options: unknown) => void>(),
}));

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => mocks.search }),
  createLazyFileRoute: () => (options: unknown) => ({ options, useSearch: () => mocks.search }),
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ history: { canGoBack: () => false } }),
}));

vi.mock('@/features/library', async (importOriginal) => {
  const actual = await importOriginal<typeof LibraryModule>();
  return {
    ...actual,
    fetchLibraryCardIndex: async () => ({ entriesByManga: new Map(), categories: [] }),
  };
});

vi.mock('@/features/search', async (importOriginal) => {
  const actual = await importOriginal<typeof SearchModule>();
  return {
    ...actual,
    loadDiscoverHomeSourcePrefs: async () => actual.DEFAULT_DISCOVER_HOME_SOURCE_PREFS,
  };
});

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return { ...actual, fetchAppSettings: mocks.fetchAppSettings };
});

vi.mock('../../lib/provider-registry.js', () => ({
  getProviderBinding: () => (mocks.search.section === undefined ? null : mocks.binding),
  listProviderBindings: () => mocks.bindings as unknown as readonly ProviderAppBinding[],
  readInstalledExtensions: mocks.readInstalledExtensions,
  resolveInstalledProviderFrom: mocks.resolveInstalledProviderFrom,
  resolveInstalledProvider: (_db: unknown, providerId: string) =>
    Promise.resolve(mocks.resolveInstalledProviderFrom([], providerId)),
}));

const db = {};

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => db,
  useLocalDbStatus: () => 'ready',
  useLocalDbError: () => null,
  useLocalDbRetry: () => vi.fn<() => void>(),
}));

import { Route } from '../../routes/discover.lazy.js';

const DiscoverRoute = Route.options.component;

if (DiscoverRoute === undefined) {
  throw new Error('The /discover route must expose its component.');
}

function healthyProvider(): ProviderContract {
  const manga = {
    id: 'latest-1',
    canonicalTitle: 'Latest One',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: 'map-1',
    merged: false,
  };
  return {
    manifest: {
      id: 'healthy',
      name: 'Healthy',
      capabilities: { 'discovery.latest': true, 'discovery.popular': true },
    },
    browseLatest: async () => ({ items: [manga], hasMore: false }),
    browsePopular: async () => ({ items: [manga], hasMore: false }),
  } as unknown as ProviderContract;
}

describe('/discover route provider feed', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bindings = [mocks.binding];
    mocks.readInstalledExtensions.mockResolvedValue([]);
    mocks.search = {};
    mocks.resolveInstalledProviderFrom.mockReturnValue(healthyProvider());
    mocks.fetchAppSettings.mockResolvedValue({ settings: { explicitContent: false } });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  function renderRoute(): void {
    act(() => {
      root.render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <DiscoverRoute />
        </QueryClientProvider>,
      );
    });
  }

  afterEach(async () => {
    act(() => {
      root.unmount();
    });
    container.remove();
    await activateLocale('en');
  });

  it('Given one throwing provider, When discover loads, Then the healthy sections render without an error', async () => {
    mocks.bindings = [{ ...mocks.binding, providerId: 'broken' }, mocks.binding];
    mocks.resolveInstalledProviderFrom.mockImplementation((_installed, providerId) => {
      if (providerId === 'broken') throw new Error('createProvider failed');
      return healthyProvider();
    });
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Latest'));

    expect(mocks.readInstalledExtensions).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Healthy');
    // The source list offers the healthy one alone.
    act(() => container.querySelector<HTMLElement>('[data-dock-pill]')?.click());
    const sources = [...document.querySelectorAll('[data-dock-option]')];
    expect(sources.map((source) => source.textContent)).toEqual(['Healthy']);
    expect(container.textContent).not.toContain('Could not load discover feed');
    expect(container.textContent).not.toContain('Browse providers');
  });

  it('Given Spanish, When discover loads, Then section titles are localized while section ids stay stable', async () => {
    await activateLocale('es');
    renderRoute();

    // Headings render before the preview queries settle: wait for both rails so the
    // loaded-section assertions never race the provider calls on slower CI runners.
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="discover-section-latest"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="discover-section-popular"]')).not.toBeNull();
    });

    expect(container.querySelector('#discover-section-latest')?.textContent).toBe(
      'Capítulos nuevos',
    );
    expect(container.querySelector('#discover-section-popular')?.textContent).toBe('Lo más leído');
    expect(container.querySelector('[data-testid="discover-section-latest"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="discover-section-popular"]')).not.toBeNull();
  });

  it('Given a provider declares only one section capability, Then undeclared sections are absent', async () => {
    mocks.bindings = [
      {
        ...mocks.binding,
        sections: [mocks.binding.sections[0]],
      },
    ];
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Latest One'));
    expect(container.textContent).toContain('Latest');
    expect(container.textContent).not.toContain('Popular');
    expect(container.querySelector('[data-testid="discover-section-popular"]')).toBeNull();
  });

  it('Given one section preview fails, When discover loads, Then its row retries while the healthy section shows', async () => {
    const provider = healthyProvider();
    let popularCalls = 0;
    provider.browsePopular = async () => {
      popularCalls += 1;
      if (popularCalls === 1) throw new Error('HTTP 503.');
      return { items: [], hasMore: false };
    };
    mocks.resolveInstalledProviderFrom.mockReturnValue(provider);
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Popular couldn’t load'));
    expect(container.textContent).toContain('Latest One');
    const popularError = container.querySelector('[data-testid="discover-section-popular-error"]');
    expect(popularError).not.toBeNull();
    const retry = popularError?.querySelector('button');
    expect(retry?.textContent).toContain('Retry');

    await act(async () => {
      retry?.click();
    });
    await vi.waitFor(() => expect(popularCalls).toBe(2));
    await vi.waitFor(() => expect(container.textContent).not.toContain('Popular couldn’t load'));
  });

  it('Given app settings fail, When discover loads, Then safe content still renders with a settings retry', async () => {
    mocks.fetchAppSettings.mockRejectedValue(new Error('settings unavailable'));
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Latest One'));
    expect(container.textContent).toContain('Settings could not be read');
    expect(container.textContent).toContain('Retry');
    expect(container.textContent).not.toContain('Browse providers');
  });

  it('Given a deep link to a failing section, When it loads, Then loaded content keeps its Back button', async () => {
    mocks.search = { provider: 'healthy', section: 'popular' };
    const provider = healthyProvider();
    provider.browsePopular = async () => {
      throw new Error('HTTP 503.');
    };
    mocks.resolveInstalledProviderFrom.mockReturnValue(provider);
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Popular couldn’t load'));
    expect(container.textContent).toContain('Back to discover');
    expect(container.textContent).not.toContain('Could not load discover feed');
  });

  it('Given every section preview fails, When discover mounts, Then one error is logged for the provider', async () => {
    const record = vi.fn<() => void>();
    const feedback = createFeedback({
      record,
      notify: {
        failure: vi.fn<() => void>(),
        success: vi.fn<() => void>(),
        saving: vi.fn<() => void>(),
        saved: vi.fn<() => void>(),
        dismissSaving: vi.fn<() => void>(),
      },
      pathname: () => '/discover',
      isOnline: () => true,
    });
    const client = new QueryClient({
      queryCache: new QueryCache({
        onError: (error, query) =>
          feedback.onFailure(error, {
            source: 'query discover',
            feedback: query.meta?.feedback,
            hasCachedData: query.state.data !== undefined,
          }),
      }),
      defaultOptions: { queries: { retry: false } },
    });
    const provider = healthyProvider();
    provider.browseLatest = async () => {
      throw new Error('HTTP 403.');
    };
    provider.browsePopular = async () => {
      throw new Error('HTTP 403.');
    };
    mocks.resolveInstalledProviderFrom.mockReturnValue(provider);

    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <DiscoverRoute />
        </QueryClientProvider>,
      );
    });

    // Every section failed: one page-level error (O3) replaces the per-section rows.
    await vi.waitFor(() =>
      expect(container.textContent).toContain('Healthy couldn’t load Discover'),
    );
    expect(container.textContent).not.toContain('Latest couldn’t load');
    expect(container.textContent).not.toContain('Popular couldn’t load');
    expect(container.textContent).toContain('Retry');
    expect(record).toHaveBeenCalledOnce();
  });

  it('Given the install read fails, When discover loads, Then the route error state renders', async () => {
    mocks.readInstalledExtensions.mockRejectedValue(new Error('db offline'));
    renderRoute();

    await vi.waitFor(() => expect(container.textContent).toContain('Could not load discover feed'));

    expect(mocks.readInstalledExtensions).toHaveBeenCalledTimes(1);
    expect(mocks.resolveInstalledProviderFrom).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Browse providers');
  });
});
