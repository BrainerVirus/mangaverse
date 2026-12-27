/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { activateLocale } from '@/i18n/runtime';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  pathname: '/extensions',
  search: {} as Record<string, unknown>,
  providers: [] as { providerId: string; providerName: string }[],
  prefs: { homeProviderId: null as string | null, promptSeen: false },
  prefsError: null as Error | null,
  settings: {
    contentLanguages: { kind: 'all' } as
      | { readonly kind: 'all' }
      | { readonly kind: 'only'; readonly tags: readonly string[] },
    locale: 'system',
    explicitContent: false,
  },
  settingsPromise: null as Promise<{
    settings: {
      contentLanguages:
        | { readonly kind: 'all' }
        | { readonly kind: 'only'; readonly tags: readonly string[] };
      locale: string;
      explicitContent: boolean;
    };
  }> | null,
  seedState: {
    seededIds: [] as readonly string[],
    uninstalledIds: [] as readonly string[],
  },
  seedStatePromise: null as Promise<{
    seededIds: readonly string[];
    uninstalledIds: readonly string[];
  }> | null,
  saveHome:
    vi.fn<
      (db: unknown, providerId: string) => Promise<{ homeProviderId: string; promptSeen: boolean }>
    >(),
  dismissPrompt:
    vi.fn<
      (
        db: unknown,
        current: string | null,
      ) => Promise<{ homeProviderId: string | null; promptSeen: boolean }>
    >(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: ({
    select,
  }: {
    select: (loc: { pathname: string; search: Record<string, unknown> }) => unknown;
  }) => select({ pathname: mocks.pathname, search: mocks.search }),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../lib/local-db.js', () => ({
  flushLocalDb: () => mocks.flushLocalDb(),
}));

vi.mock('../../queries/discover-query-options.js', () => ({
  discoverProvidersQueryOptions: () => ({
    queryKey: ['discover', 'providers'],
    queryFn: async () => mocks.providers,
  }),
  discoverHomeSourceQueryOptions: () => ({
    queryKey: ['discover', 'home-source'],
    queryFn: async () => {
      if (mocks.prefsError !== null) throw mocks.prefsError;
      return mocks.prefs;
    },
  }),
  discoverSettingsQueryOptions: () => ({
    queryKey: ['settings', 'app'],
    queryFn: async () =>
      mocks.settingsPromise !== null ? mocks.settingsPromise : { settings: mocks.settings },
  }),
  discoverDefaultShopSeedStateQueryOptions: () => ({
    queryKey: ['extensions', 'default-catalog-shops', 'seed-state'],
    queryFn: async () =>
      mocks.seedStatePromise !== null ? mocks.seedStatePromise : mocks.seedState,
  }),
}));

vi.mock('@/features/search/discover-home-source.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    saveDiscoverHomeSource: (db: unknown, providerId: string) => mocks.saveHome(db, providerId),
    dismissDiscoverHomeSourcePrompt: (db: unknown, current: string | null) =>
      mocks.dismissPrompt(db, current),
  };
});

import { HomeSourcePromptHost } from '../HomeSourcePromptHost.js';

function renderHost() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <HomeSourcePromptHost />
      </QueryClientProvider>,
    ),
  };
}

beforeEach(async () => {
  await activateLocale('en');
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.pathname = '/extensions';
  mocks.search = {};
  mocks.providers = [
    { providerId: 'mangadex', providerName: 'MangaDex' },
    { providerId: 'asura', providerName: 'Asura Scans' },
  ];
  mocks.prefs = { homeProviderId: null, promptSeen: false };
  mocks.prefsError = null;
  mocks.settings = {
    contentLanguages: { kind: 'all' },
    locale: 'system',
    explicitContent: false,
  };
  mocks.settingsPromise = null;
  mocks.seedState = { seededIds: [], uninstalledIds: [] };
  mocks.seedStatePromise = null;
  mocks.saveHome.mockImplementation(async (_db, providerId) => {
    mocks.prefs = { homeProviderId: providerId, promptSeen: true };
    return { homeProviderId: providerId, promptSeen: true };
  });
  mocks.dismissPrompt.mockImplementation(async (_db, current) => {
    const kept = mocks.prefs.homeProviderId ?? current;
    mocks.prefs = { homeProviderId: kept, promptSeen: true };
    return { homeProviderId: kept, promptSeen: true };
  });
  mocks.flushLocalDb.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('HomeSourcePromptHost', () => {
  it('stays closed when fewer than two sources exist', async () => {
    mocks.providers = [{ providerId: 'mangadex', providerName: 'MangaDex' }];
    renderHost();
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(mocks.saveHome).not.toHaveBeenCalled();
    expect(mocks.dismissPrompt).not.toHaveBeenCalled();
  });

  it('opens once when two sources exist and saves the chosen source as home', async () => {
    renderHost();
    const sheet = await screen.findByTestId('home-source-sheet');
    expect(sheet).toHaveTextContent('Which one is home?');
    expect(sheet).toHaveTextContent('MangaDex');
    expect(sheet).toHaveTextContent('Current');
    expect(sheet).toHaveTextContent('Asura Scans');

    fireEvent.click(screen.getByRole('button', { name: 'Asura Scans' }));
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(mocks.saveHome).toHaveBeenCalledWith(mocks.db, 'asura');
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
  });

  it('skips cleanly keeping the current source as home and never asks again', async () => {
    renderHost();
    await screen.findByTestId('home-source-sheet');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(mocks.dismissPrompt).toHaveBeenCalledWith(mocks.db, 'mangadex');
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
  });

  it('never opens once promptSeen is already true', async () => {
    mocks.prefs = { homeProviderId: 'mangadex', promptSeen: true };
    renderHost();
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
  });

  it('fails closed when reading home-source preferences fails', async () => {
    mocks.prefsError = new Error('db locked');
    renderHost();
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(mocks.saveHome).not.toHaveBeenCalled();
    expect(mocks.dismissPrompt).not.toHaveBeenCalled();
  });

  it('dismisses via Escape and persists the skip', async () => {
    renderHost();
    const sheet = await screen.findByTestId('home-source-sheet');

    fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() => expect(mocks.dismissPrompt).toHaveBeenCalledWith(mocks.db, 'mangadex'));
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
  });

  it('dismisses via outside backdrop click and persists the skip', async () => {
    const user = userEvent.setup();
    renderHost();
    await screen.findByTestId('home-source-sheet');

    const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop!);
    await waitFor(() => expect(mocks.dismissPrompt).toHaveBeenCalledWith(mocks.db, 'mangadex'));
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
  });

  it('preserves a previously saved homeProviderId when skipping even on another Discover provider', async () => {
    mocks.pathname = '/discover';
    mocks.search = { provider: 'mangadex' };
    mocks.prefs = { homeProviderId: 'asura', promptSeen: false };
    const { client } = renderHost();
    await screen.findByTestId('home-source-sheet');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(mocks.dismissPrompt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('home-source-sheet')).toBeNull());
    expect(client.getQueryData(['discover', 'home-source'])).toEqual({
      homeProviderId: 'asura',
      promptSeen: true,
    });
  });

  it('rolls back optimistic prefs when saving the chosen home source fails', async () => {
    mocks.saveHome.mockRejectedValueOnce(new Error('disk full'));
    const { client } = renderHost();
    await screen.findByTestId('home-source-sheet');

    fireEvent.click(screen.getByRole('button', { name: 'Asura Scans' }));
    await waitFor(() => expect(mocks.saveHome).toHaveBeenCalledWith(mocks.db, 'asura'));
    await waitFor(() =>
      expect(client.getQueryData(['discover', 'home-source'])).toEqual({
        homeProviderId: null,
        promptSeen: false,
      }),
    );
    expect(await screen.findByTestId('home-source-sheet')).toBeInTheDocument();
  });

  it('marks the audited language-ranked default shop as Current when home is unset', async () => {
    mocks.providers = [
      { providerId: 'mangadex', providerName: 'MangaDex' },
      { providerId: 'mangapill', providerName: 'MangaPill' },
      { providerId: 'weebcentral', providerName: 'Weeb Central' },
    ];
    mocks.settings = {
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      explicitContent: false,
    };
    renderHost();
    await screen.findByTestId('home-source-sheet');

    const weebRow = screen.getByRole('button', { name: /Weeb Central/ });
    expect(weebRow).toHaveTextContent('Current');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(mocks.dismissPrompt).toHaveBeenCalledWith(mocks.db, 'weebcentral'));
  });

  it('stays closed and does not persist homeProviderId when all extra shops were auto-seeded', async () => {
    mocks.providers = [
      { providerId: 'mangadex', providerName: 'MangaDex' },
      { providerId: 'weebcentral', providerName: 'Weeb Central' },
    ];
    mocks.seedState = { seededIds: ['weebcentral'], uninstalledIds: [] };
    mocks.settings = {
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      explicitContent: false,
    };

    renderHost();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(screen.queryByTestId('home-source-sheet')).toBeNull();
    expect(mocks.saveHome).not.toHaveBeenCalled();
    expect(mocks.dismissPrompt).not.toHaveBeenCalled();
  });

  it('opens after settings and seed state settle when a non-seeded shop is installed manually', async () => {
    mocks.providers = [
      { providerId: 'mangadex', providerName: 'MangaDex' },
      { providerId: 'weebcentral', providerName: 'Weeb Central' },
      { providerId: 'kumo-discover', providerName: 'Kumo Discover' },
    ];
    let resolveSettings!: (value: { settings: typeof mocks.settings }) => void;
    let resolveSeedState!: (value: typeof mocks.seedState) => void;
    mocks.settingsPromise = new Promise((resolve) => {
      resolveSettings = resolve;
    });
    mocks.seedStatePromise = new Promise((resolve) => {
      resolveSeedState = resolve;
    });

    renderHost();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(screen.queryByTestId('home-source-sheet')).toBeNull();

    resolveSettings({
      settings: {
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
        explicitContent: false,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(screen.queryByTestId('home-source-sheet')).toBeNull();

    resolveSeedState({ seededIds: ['weebcentral'], uninstalledIds: [] });
    const sheet = await screen.findByTestId('home-source-sheet');
    expect(sheet).toHaveTextContent('Kumo Discover');
    expect(screen.getByRole('button', { name: /Weeb Central/ })).toHaveTextContent('Current');
  });
});
