/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type * as RouterModule from '@tanstack/react-router';
import type * as BackupModule from '@/features/backup/index.js';
import type * as CacheModule from '@app/cache';
import type * as ExtensionsModule from '@app/extensions';
import type { ExtensionsPageData } from '@app/extensions';
import type * as SettingsModule from '@/features/settings';
import type * as SyncModule from '@/features/sync';
import { extensionsQueryKeys } from '@app/extensions';
import { DEFAULT_SEARCH_VIEW_STATE, discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { getDefaultAppSettings, type AppSettings } from '@app/shared';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn<(opts: unknown) => Promise<void>>(),
  loadSyncOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyBackupImport: vi.fn<(db: unknown, doc: unknown) => Promise<unknown>>(),
  createBackupExport: vi.fn<() => Promise<unknown>>(),
  downloadBackupDocument: vi.fn<() => void>(),
  parseBackupFileContent: vi.fn<(content: string) => unknown>(),
  previewBackupImport: vi.fn<(db: unknown, doc: unknown) => Promise<unknown>>(),
  fetchAppSettings: vi.fn<(db: unknown) => Promise<{ settings: AppSettings }>>(),
  saveAppSettings: vi.fn<(db: unknown, next: AppSettings) => Promise<unknown>>(),
  fetchExtensionsPage: vi.fn<() => Promise<ExtensionsPageData>>(),
  fetchSearchPageProbe: vi.fn<() => Promise<{ results: readonly unknown[] }>>(),
  fetchDiscoverProbe: vi.fn<() => Promise<{ providers: readonly unknown[] }>>(),
  getCoverCacheUsage: vi.fn<() => Promise<{ totalBytes: number }>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof RouterModule>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('@/features/sync', async (importOriginal) => {
  const actual = await importOriginal<typeof SyncModule>();
  return {
    ...actual,
    loadSyncOverview: mocks.loadSyncOverview,
  };
});

vi.mock('@/features/backup/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof BackupModule>();
  return {
    ...actual,
    applyBackupImport: mocks.applyBackupImport,
    createBackupExport: mocks.createBackupExport,
    downloadBackupDocument: mocks.downloadBackupDocument,
    parseBackupFileContent: mocks.parseBackupFileContent,
    previewBackupImport: mocks.previewBackupImport,
  };
});

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    fetchAppSettings: mocks.fetchAppSettings,
    saveAppSettings: mocks.saveAppSettings,
  };
});

vi.mock('@app/cache', async (importOriginal) => {
  const actual = await importOriginal<typeof CacheModule>();
  return { ...actual, getCoverCacheUsage: mocks.getCoverCacheUsage };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return { ...actual, fetchExtensionsPage: mocks.fetchExtensionsPage };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({ id: 'fake-db' }),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => vi.fn<() => void>(),
}));

import { Route as BackupRoute } from '../../routes/backup.lazy.js';
import { Route as SettingsAppRoute } from '../../routes/settings.app.lazy.js';

/** Restore writes the row; reads afterwards must come from this store. */
let storedSettings: AppSettings;

const SETTINGS_STALE_TIME_MS = 10 * 60 * 1_000;

const backupDocument = { schemaVersion: 3, metadata: { createdAt: '', appVersion: 'test' } };

/** Mirrors the /extensions page query so the restore invalidation is observable. */
function ExtensionsProbe() {
  const extensions = useQuery({
    queryKey: extensionsQueryKeys.page(),
    queryFn: () => mocks.fetchExtensionsPage(),
    staleTime: Infinity,
  });
  return <output data-testid="extensions-probe">{extensions.data?.providers.length ?? -1}</output>;
}

/** Mirrors the local search page read; restore replaces the identities it reads. */
function SearchProbe() {
  const page = useQuery({
    queryKey: searchQueryKeys.page(DEFAULT_SEARCH_VIEW_STATE),
    queryFn: () => mocks.fetchSearchPageProbe(),
    staleTime: Infinity,
  });
  return <output data-testid="search-probe">{page.data?.results.length ?? -1}</output>;
}

/** Mirrors the discover feed; restore replaces the extension rows it reads. */
function DiscoverProbe() {
  const discover = useQuery({
    queryKey: discoverQueryKeys.providers(),
    queryFn: () => mocks.fetchDiscoverProbe(),
    staleTime: Infinity,
  });
  return <output data-testid="discover-probe">{discover.data?.providers.length ?? -1}</output>;
}

async function renderRoutes(client: QueryClient): Promise<{ root: Root; container: HTMLElement }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <BackupRoute.options.component />
        <SettingsAppRoute.options.component />
        <ExtensionsProbe />
        <SearchProbe />
        <DiscoverProbe />
      </QueryClientProvider>,
    );
  });
  return { root, container };
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function selectBackupFile(): Promise<void> {
  const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (fileInput === null) throw new Error('Backup file input not found.');
  const file = new File(['{}'], 'backup.json', { type: 'application/json' });
  await act(async () => {
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function runRestore(): Promise<void> {
  await selectBackupFile();

  // The docked restore bar and the confirmation dialog both carry the
  // verb-plus-object label ("Restore N titles"); the dialog's is scoped to it.
  await click(await vi.waitFor(() => getButton(/^Restore \d+ titles?$/)));
  await click(await vi.waitFor(() => getDialogButton(/^Restore \d+ titles?$/)));
}

function getButton(name: string | RegExp): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find((candidate) => {
    const text = candidate.textContent?.trim();
    return typeof name === 'string' ? text === name : name.test(text ?? '');
  });
  if (button === undefined) throw new Error(`Button "${String(name)}" not found.`);
  return button;
}

function getDialogButton(name: RegExp): HTMLButtonElement {
  const dialog = document.querySelector('[role="alertdialog"]');
  const button =
    dialog === null
      ? undefined
      : [...dialog.querySelectorAll('button')].find((candidate) =>
          name.test(candidate.textContent?.trim() ?? ''),
        );
  if (button === undefined) throw new Error(`Dialog button "${String(name)}" not found.`);
  return button as HTMLButtonElement;
}

function settingsSwitch(label: string): HTMLButtonElement {
  const control = document.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${label}"]`,
  );
  if (control === null) throw new Error(`Switch "${label}" not found.`);
  return control;
}

describe('/backup restore and /settings/app freshness', () => {
  beforeEach(() => {
    storedSettings = getDefaultAppSettings();
    mocks.navigate.mockReset();
    mocks.navigate.mockResolvedValue(undefined);
    mocks.loadSyncOverview.mockReset();
    mocks.loadSyncOverview.mockResolvedValue({
      configured: true,
      available: true,
      signedIn: true,
      accountId: 'acc-1',
      lastAccountId: 'acc-1',
      email: 'reader@mangaverse.moe',
      lastSyncedAt: '2026-12-31T00:00:00Z',
      pending: 0,
      hasUnsentEdits: false,
      generationStopped: false,
      keyNeeded: false,
      keySetupNeeded: false,
      encrypted: true,
      uploadLocalData: true,
    });
    mocks.fetchAppSettings.mockReset();
    mocks.fetchAppSettings.mockImplementation(async () => ({ settings: storedSettings }));
    mocks.saveAppSettings.mockReset();
    mocks.saveAppSettings.mockImplementation(async (_db, next) => {
      storedSettings = next;
      return { ok: true, value: next };
    });
    mocks.parseBackupFileContent.mockReset();
    mocks.parseBackupFileContent.mockReturnValue({ ok: true, value: backupDocument });
    mocks.previewBackupImport.mockReset();
    mocks.previewBackupImport.mockResolvedValue({
      backupOk: true,
      backupIssues: [],
      previewIssues: [],
      schemaVersion: 4,
      counts: {
        libraryEntries: 0,
        categories: 0,
        categoryMemberships: 0,
        chapters: 0,
        chapterReadStates: 0,
        readingHistory: 0,
        migrationHistory: 0,
        libraryViews: 0,
        releaseEvents: 0,
        releaseBaselines: 0,
      },
    });
    mocks.applyBackupImport.mockReset();
    mocks.applyBackupImport.mockImplementation(async () => {
      storedSettings = { ...storedSettings, explicitContent: true };
      return { ok: true, value: backupDocument };
    });
    mocks.getCoverCacheUsage.mockReset();
    mocks.getCoverCacheUsage.mockResolvedValue({ totalBytes: 0 });
    mocks.fetchExtensionsPage.mockReset();
    mocks.fetchExtensionsPage.mockResolvedValue({ providers: [] });
    mocks.fetchSearchPageProbe.mockReset();
    mocks.fetchSearchPageProbe.mockResolvedValue({ results: [] });
    mocks.fetchDiscoverProbe.mockReset();
    mocks.fetchDiscoverProbe.mockResolvedValue({ providers: [] });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('Given a restore, When settings are open, Then the settings query refetches and the next edit keeps the restored row', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: SETTINGS_STALE_TIME_MS } },
    });
    const { root, container } = await renderRoutes(client);

    await vi.waitFor(() =>
      expect(settingsSwitch('Explicit content').getAttribute('aria-checked')).toBe('false'),
    );
    expect(mocks.fetchAppSettings).toHaveBeenCalledTimes(1);

    await runRestore();

    // Without the settings invalidation the page keeps the 10-minute-old row.
    await vi.waitFor(() =>
      expect(settingsSwitch('Explicit content').getAttribute('aria-checked')).toBe('true'),
    );
    expect(mocks.fetchAppSettings).toHaveBeenCalledTimes(2);

    await click(settingsSwitch('Motion'));

    expect(mocks.saveAppSettings).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ explicitContent: true, reduceMotion: true }),
    );

    act(() => root.unmount());
    container.remove();
    client.clear();
  });

  it('Given a valid backup, When previewed, Then the counts for the new sections are visible', async () => {
    mocks.previewBackupImport.mockResolvedValue({
      backupOk: true,
      backupIssues: [],
      previewIssues: [],
      schemaVersion: 4,
      counts: {
        libraryEntries: 3,
        categories: 2,
        categoryMemberships: 4,
        chapters: 37,
        chapterReadStates: 7,
        readingHistory: 9,
        migrationHistory: 1,
      },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { root, container } = await renderRoutes(client);

    await selectBackupFile();

    await vi.waitFor(() => {
      const list = document.querySelector('dl[aria-label="Backup contents"]');
      expect(list).not.toBeNull();
      expect(list?.textContent).toContain('Categories');
      expect(list?.textContent).toContain('2');
      expect(list?.textContent).toContain('Chapter progress');
      expect(list?.textContent).toContain('7');
      expect(list?.textContent).toContain('Reading history');
      expect(list?.textContent).toContain('9');
      expect(list?.textContent).toContain('Migration history');
    });

    act(() => root.unmount());
    container.remove();
    client.clear();
  });

  it('Given a restore, When the extensions list is mounted, Then providers are refetched and search providers invalidated', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { root, container } = await renderRoutes(client);

    await vi.waitFor(() => expect(mocks.fetchExtensionsPage).toHaveBeenCalledTimes(1));

    await runRestore();

    // Without the extensions invalidation the page keeps the pre-restore providers.
    await vi.waitFor(() => expect(mocks.fetchExtensionsPage).toHaveBeenCalledTimes(2));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: extensionsQueryKeys.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: searchQueryKeys.providers() });

    act(() => root.unmount());
    container.remove();
    client.clear();
  });

  it('Given a restore, When search and discover are mounted, Then only their local queries refetch', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { root, container } = await renderRoutes(client);

    await vi.waitFor(() => expect(mocks.fetchSearchPageProbe).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(mocks.fetchDiscoverProbe).toHaveBeenCalledTimes(1));

    await runRestore();

    // Restore replaces the identities search reads and the extensions discover reads.
    await vi.waitFor(() => expect(mocks.fetchSearchPageProbe).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(mocks.fetchDiscoverProbe).toHaveBeenCalledTimes(2));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: searchQueryKeys.pages() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: discoverQueryKeys.all });
    // Saved searches and provider result grids do not read restored rows.
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: searchQueryKeys.all });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: searchQueryKeys.savedSearches() });

    act(() => root.unmount());
    container.remove();
    client.clear();
  });

  it('Given a signed-in session on /backup, When Manage sync settings is clicked, Then it navigates to /settings/app', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { root, container } = await renderRoutes(client);

    const manageButton = await vi.waitFor(() => getButton('Manage sync settings'));
    await click(manageButton);
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/app' });

    act(() => root.unmount());
    container.remove();
    client.clear();
  });
});
