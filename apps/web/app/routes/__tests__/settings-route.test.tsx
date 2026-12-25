/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as SettingsModule from '@/features/settings';
import type * as StorageModule from '@/features/storage/index.js';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  locale: 'en',
  subscribe: null as null | ((cb: () => void) => () => void),
  themeSettings: { themeId: 'ink', dark: true } as unknown,
  childPathname: undefined as string | undefined,
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  captured: null as Record<string, unknown> | null,
  readerSettings: undefined as unknown,
  fetchReaderSettings: vi.fn<() => Promise<unknown>>(),
  formatReaderSetting: vi.fn<(key: string, value: string) => string>(),
  adapter: { marker: 'adapter' } as unknown,
  capabilities: { runtime: 'web' } as unknown,
  storageSummary: undefined as unknown,
  fetchStorageSummary: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    useNavigate: () => mocks.navigate,
    useChildMatches: ({ select }: { select: (m: { pathname: string }[]) => unknown }) =>
      select(mocks.childPathname === undefined ? [] : [{ pathname: mocks.childPathname }]),
    Link: ({ children, to, ...rest }: Record<string, unknown> & { to?: string }) => (
      <a href={String(to ?? '')} {...rest}>
        {children as never}
      </a>
    ),
    Outlet: () => <div data-testid="settings-outlet" />,
  };
});

vi.mock('@/i18n/runtime', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  activeLocale: () => mocks.locale,
  subscribeLocale: (cb: () => void) => {
    mocks.subscribe = cb;
    return () => {};
  },
}));

vi.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ settings: mocks.themeSettings }),
}));

vi.mock('@/features/diagnostics/index.js', () => ({
  createAppPlatformAdapter: () => mocks.adapter,
}));

vi.mock('@/features/storage/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof StorageModule>();
  return {
    ...actual,
    fetchStorageSummary: mocks.fetchStorageSummary,
  };
});

vi.mock('../../providers/platform-provider.js', () => ({
  usePlatform: () => ({ capabilities: mocks.capabilities }),
}));

vi.mock('@/features/settings/components/SettingsIndexPage.js', () => ({
  SettingsIndexPage: (props: Record<string, unknown>) => {
    mocks.captured = props;
    return <div data-testid="settings-index">{props.detail as never}</div>;
  },
}));

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    formatReaderSetting: (key: string, value: string) => mocks.formatReaderSetting(key, value),
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../queries/settings-query-options.js', () => ({
  readerSettingsQueryOptions: () => ({
    queryKey: ['reader-settings'],
    queryFn: () => mocks.fetchReaderSettings(),
  }),
}));

import { activateLocale } from '@/i18n/runtime';
import { Route } from '../settings.lazy.js';

const SettingsRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SettingsRoute />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.locale = 'en';
  mocks.subscribe = null;
  mocks.themeSettings = { themeId: 'ink', dark: true };
  mocks.childPathname = undefined;
  mocks.navigate.mockResolvedValue(undefined);
  mocks.captured = null;
  mocks.readerSettings = { settings: { readingMode: 'rtl' } };
  mocks.fetchReaderSettings.mockImplementation(async () => mocks.readerSettings);
  mocks.formatReaderSetting.mockImplementation((key: string, value: string) => `${key}:${value}`);
  mocks.adapter = { marker: 'adapter' };
  mocks.capabilities = { runtime: 'web' };
  mocks.storageSummary = {
    cacheTotalBytes: 1_288_490_189,
    offline: { readyTitles: 3, partialTitles: 0 },
  };
  mocks.fetchStorageSummary.mockImplementation(async () => mocks.storageSummary);
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

function sections(): { items: { to: string; value?: string }[] }[] {
  return mocks.captured?.sections as never;
}

function storageValue(): string | undefined {
  return sections()
    .flatMap((section) => section.items)
    .find((item) => item.to === '/storage')?.value;
}

describe('/settings route', () => {
  it('renders the hub with theme, locale and reader values', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.currentPath).toBe('/settings');
    expect(mocks.captured?.detail).toBeUndefined();
    const items = sections().flatMap((section) => section.items);
    expect(items.find((item) => item.to === '/theme')?.value).toBe('ink · Dark');
    expect(items.find((item) => item.to === '/settings/app')?.value).toBe('Locale · en');
    await waitFor(() =>
      expect(
        sections()
          .flatMap((section) => section.items)
          .find((item) => item.to === '/settings/reader')?.value,
      ).toBe('readingMode:rtl'),
    );
    await waitFor(() => expect(storageValue()).toBe('1.2 GB, 3 offline titles'));
    expect(mocks.fetchStorageSummary).toHaveBeenCalledWith({
      db: mocks.db,
      adapter: mocks.adapter,
      capabilities: mocks.capabilities,
    });
  });

  it('falls back to the static storage hint while loading and on error', async () => {
    let resolveSummary: ((value: unknown) => void) | undefined;
    mocks.fetchStorageSummary.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        }),
    );
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(storageValue()).toBe('Usage and cache controls');
    await act(async () => {
      resolveSummary?.(mocks.storageSummary);
    });
    await waitFor(() => expect(storageValue()).toBe('1.2 GB, 3 offline titles'));
    unmount();

    mocks.fetchStorageSummary.mockRejectedValueOnce(new Error('summary failed'));
    renderRoute();
    await waitFor(() => expect(mocks.fetchStorageSummary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(storageValue()).toBe('Usage and cache controls'));
  });

  it('formats zero and singular offline title counts', async () => {
    mocks.storageSummary = {
      cacheTotalBytes: 1_288_490_189,
      offline: { readyTitles: 0, partialTitles: 0 },
    };
    const { unmount } = renderRoute();
    await waitFor(() => expect(storageValue()).toBe('1.2 GB, 0 offline titles'));
    unmount();

    mocks.storageSummary = {
      cacheTotalBytes: 1_288_490_189,
      offline: { readyTitles: 1, partialTitles: 0 },
    };
    renderRoute();
    await waitFor(() => expect(storageValue()).toBe('1.2 GB, 1 offline title'));
  });

  it('renders the storage summary from the Spanish catalog', async () => {
    await activateLocale('es');
    mocks.locale = 'es';
    mocks.storageSummary = {
      cacheTotalBytes: 1_288_490_189,
      offline: { readyTitles: 1, partialTitles: 0 },
    };
    renderRoute();
    await waitFor(() => expect(storageValue()).toBe('1.2 GB, 1 título sin conexión'));
  });

  it('maps light theme, another locale and fallback reader item', async () => {
    mocks.themeSettings = { themeId: 'paper', dark: false };
    mocks.locale = 'es-419';
    mocks.readerSettings = undefined as never;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const items = sections().flatMap((section) => section.items);
    expect(items.find((item) => item.to === '/theme')?.value).toBe('paper · Light');
    expect(items.find((item) => item.to === '/settings/app')?.value).toBe('Locale · es-419');
    expect(items.find((item) => item.to === '/settings/reader')?.value).toBe(
      'Paged, right-to-left',
    );
  });

  it.each([
    ['system on a dark device', { dark: false, appearance: 'system' }, true, 'Dark'],
    ['system on a light device', { dark: true, appearance: 'system' }, false, 'Light'],
    ['a chosen mode', { dark: false, appearance: 'dark' }, false, 'Dark'],
  ])('names the mode on screen for %s (#881)', async (_, mode, systemDark, expected) => {
    vi.stubGlobal('matchMedia', () => ({ matches: systemDark }));
    mocks.themeSettings = { themeId: 'default', ...mode };
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const items = sections().flatMap((section) => section.items);
    expect(items.find((item) => item.to === '/theme')?.value).toBe(`Minimal · ${expected}`);
    vi.unstubAllGlobals();
  });

  it('subscribes to locale and language changes and cleans up', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(add).toHaveBeenCalledWith('languagechange', expect.any(Function));
    expect(mocks.subscribe).not.toBeNull();
    await act(async () => {
      mocks.locale = 'ja';
      mocks.subscribe?.();
    });
    await waitFor(() =>
      expect(
        sections()
          .flatMap((section) => section.items)
          .find((item) => item.to === '/settings/app')?.value,
      ).toBe('Locale · ja'),
    );
    unmount();
    expect(remove).toHaveBeenCalledWith('languagechange', expect.any(Function));
  });

  it('renders the detail outlet for a child path and navigates on selection', async () => {
    mocks.childPathname = '/settings/reader';
    const { getByTestId } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.currentPath).toBe('/settings/reader');
    expect(getByTestId('settings-outlet')).toBeInTheDocument();
    await act(async () => {
      (mocks.captured!.onNavigate as (to: string) => void)('/theme');
    });
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/theme' });
  });

  it('disables the reader and storage queries when the database is not ready', async () => {
    mocks.dbStatus = 'loading';
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.fetchReaderSettings).not.toHaveBeenCalled();
    expect(mocks.fetchStorageSummary).not.toHaveBeenCalled();
    expect(
      sections()
        .flatMap((section) => section.items)
        .find((item) => item.to === '/settings/reader')?.value,
    ).toBe('Paged, right-to-left');
    expect(storageValue()).toBe('Usage and cache controls');
  });
});
