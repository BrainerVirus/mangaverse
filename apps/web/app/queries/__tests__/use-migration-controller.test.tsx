/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtensionsModule from '@app/extensions';
import { err, ok, toMangaId, UserFacingError } from '@app/shared';
import type { MigrationCandidate, MigrationProviderOption } from '@/features/migration/index.js';
import type * as MigrationModule from '@/features/migration/index.js';

interface FakeProvider {
  manifest: { id: string; name: string };
  search?: ReturnType<typeof vi.fn<(ctx: never, input: { query: string }) => Promise<unknown>>>;
}

const mocks = vi.hoisted(() => ({
  db: { id: 'fake-db' } as unknown,
  dbStatus: 'ready' as string,
  fetchProviders: vi.fn<() => Promise<MigrationProviderOption[]>>(),
  fetchCandidates: vi.fn<(...args: never[]) => Promise<MigrationCandidate[]>>(),
  fetchHistory: vi.fn<() => Promise<unknown[]>>(),
  previewMigration: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyMigration: vi.fn<(...args: never[]) => Promise<unknown>>(),
  rollbackMigration: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getMangaIdentities: vi.fn<(...args: never[]) => Promise<unknown[]>>(),
  resolveInstalledProvider: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadProviderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  providerSearch:
    vi.fn<(ctx: never, input: { query: string; limit: number }) => Promise<unknown>>(),
}));

vi.mock('@/features/migration/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof MigrationModule>();
  return {
    ...actual,
    fetchMigrationProviders: mocks.fetchProviders,
    fetchMigrationCandidates: mocks.fetchCandidates,
    fetchMigrationHistory: mocks.fetchHistory,
    previewMigration: mocks.previewMigration,
    applyMigration: mocks.applyMigration,
    rollbackMigration: mocks.rollbackMigration,
  };
});

vi.mock('@app/db', () => ({
  getMangaIdentities: mocks.getMangaIdentities,
  getAppSettings: async () => ({
    contentLanguages: { kind: 'all' },
    explicitContent: false,
  }),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => vi.fn<() => void>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({
  resolveInstalledProvider: mocks.resolveInstalledProvider,
}));

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return { ...actual, loadProviderSettings: mocks.loadProviderSettings };
});

import { useMigrationController } from '../use-migration-controller.js';
import type { MigrationSearch } from '../../lib/migration-search.js';

const PROVIDERS: MigrationProviderOption[] = [
  { id: 'source', name: 'Source', enabled: true },
  { id: 'target', name: 'Target', enabled: true },
];

function candidate(mangaId: string, title: string): MigrationCandidate {
  return {
    mangaId,
    canonicalTitle: title,
    sourceProviderMangaId: `${mangaId}-source`,
    sourceMappingId: `${mangaId}-mapping`,
    isDefaultProvider: true,
    isActiveProvider: true,
  };
}

const CANDIDATES = [candidate('m1', 'Title One'), candidate('m2', 'Title Two')];

function previewReport(items: readonly Record<string, unknown>[]) {
  return {
    sourceProviderId: 'source',
    targetProviderId: 'target',
    canApply: true,
    items: items.map((item) => ({
      canonicalTitle: 'Title',
      sourceProviderId: 'source',
      sourceProviderMangaId: 'src',
      targetProviderId: 'target',
      willAddMapping: true,
      willUpdateDefault: false,
      willUpdateActive: false,
      issues: [],
      ...item,
    })),
  };
}

function setup(search: MigrationSearch = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useMigrationController(search), { wrapper });
  return { ...hook, client, invalidate };
}

async function chooseSource(hook: ReturnType<typeof setup>) {
  await act(async () => {
    hook.result.current.onSourceProviderChange('source');
  });
  await waitFor(() => expect(hook.result.current.candidates).toHaveLength(2));
}

async function chooseTarget(hook: ReturnType<typeof setup>) {
  await act(async () => {
    hook.result.current.onTargetProviderChange('target');
  });
  await waitFor(() => expect(hook.result.current.targetSearches['m1']?.results).toHaveLength(1));
}

beforeEach(() => {
  mocks.db = { id: 'fake-db' };
  mocks.dbStatus = 'ready';
  mocks.fetchProviders.mockReset().mockResolvedValue(PROVIDERS);
  mocks.fetchCandidates.mockReset().mockResolvedValue(CANDIDATES);
  mocks.fetchHistory.mockReset().mockResolvedValue([{ batchId: 'b0' }]);
  mocks.previewMigration.mockReset();
  mocks.applyMigration.mockReset();
  mocks.rollbackMigration.mockReset();
  mocks.getMangaIdentities.mockReset().mockResolvedValue([]);
  mocks.loadProviderSettings.mockReset().mockResolvedValue({});
  mocks.providerSearch
    .mockReset()
    .mockImplementation(async (_ctx: never, { query }: { query: string }) => ({
      items: [{ providerMangaId: query === 'Title One' ? 'remote-1' : 'remote-2', title: query }],
    }));
  mocks.resolveInstalledProvider.mockReset().mockImplementation(
    async () =>
      ({
        manifest: { id: 'target', name: 'Target' },
        search: mocks.providerSearch,
      }) satisfies FakeProvider,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loading and provider wiring', () => {
  it('Given the db is still loading, Then the controller reports loading and no query runs', async () => {
    mocks.dbStatus = 'loading';
    const hook = setup();

    expect(hook.result.current.isLoading).toBe(true);
    expect(hook.result.current.isError).toBe(false);
    await act(async () => undefined);
    expect(mocks.fetchProviders).not.toHaveBeenCalled();
  });

  it('Given the db failed, Then the controller reports the error state', async () => {
    mocks.dbStatus = 'error';
    const hook = setup();

    expect(hook.result.current.isError).toBe(true);
    expect(hook.result.current.isLoading).toBe(false);
    expect(mocks.fetchProviders).not.toHaveBeenCalled();
  });

  it('Given no db, Then providers stay empty even when ready', async () => {
    mocks.db = null;
    const hook = setup();
    await act(async () => undefined);

    expect(hook.result.current.providers).toEqual([]);
    expect(mocks.fetchProviders).not.toHaveBeenCalled();
  });

  it('Given providers and history loaded, Then both pass through to the page props', async () => {
    const hook = setup();
    await chooseSource(hook);

    expect(hook.result.current.providers).toEqual(PROVIDERS);
    expect(hook.result.current.history).toEqual([{ batchId: 'b0' }]);
    expect(hook.result.current.sourceProviderId).toBe('source');
    expect(hook.result.current.targetProviderId).toBeNull();
  });

  it('Given an unknown source chosen, Then the active source resolves back to null once providers settle', async () => {
    const hook = setup();
    await waitFor(() => expect(hook.result.current.providers).toHaveLength(2));

    await act(async () => {
      hook.result.current.onSourceProviderChange('nope');
    });

    await waitFor(() => expect(hook.result.current.sourceProviderId).toBeNull());
    expect(hook.result.current.candidates).toEqual([]);
  });
});

describe('target searches', () => {
  it('Given a target provider, Then each candidate searches by its canonical title', async () => {
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);

    expect(hook.result.current.targetSearches['m1']?.results).toMatchObject([
      { providerMangaId: 'remote-1', title: 'Title One' },
    ]);
    expect(hook.result.current.targetSearches['m2']?.results).toMatchObject([
      { providerMangaId: 'remote-2', title: 'Title Two' },
    ]);
    expect(mocks.providerSearch).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'target' }),
      expect.objectContaining({ query: 'Title One', limit: 12 }),
    );
  });

  it('Given the target is the source provider, Then no target search runs', async () => {
    const hook = setup();
    await chooseSource(hook);

    await act(async () => {
      hook.result.current.onTargetProviderChange('source');
    });
    await act(async () => undefined);

    expect(mocks.providerSearch).not.toHaveBeenCalled();
    expect(hook.result.current.targetSearches['m1']?.results).toEqual([]);
  });

  it('Given no target chosen yet, Then no target search runs', async () => {
    const hook = setup();
    await chooseSource(hook);

    expect(mocks.providerSearch).not.toHaveBeenCalled();
    expect(hook.result.current.targetSearches['m1']?.results).toEqual([]);
  });

  it('Given the target provider is not installed, Then its row shows the error and retry recovers it', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });
    await waitFor(() =>
      expect(hook.result.current.targetSearches['m1']?.error).toContain('not installed'),
    );

    mocks.resolveInstalledProvider.mockImplementation(
      async () =>
        ({
          manifest: { id: 'target', name: 'Target' },
          search: mocks.providerSearch,
        }) satisfies FakeProvider,
    );
    await act(async () => {
      hook.result.current.onRetryTargetSearch('m1');
    });
    await waitFor(() => expect(hook.result.current.targetSearches['m1']?.results).toHaveLength(1));
    expect(hook.result.current.targetSearches['m1']?.error).toBeNull();
  });

  it('Given a target provider without search, Then its row shows the no-search error', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue({
      manifest: { id: 'target' },
      search: undefined,
    });
    const hook = setup();
    await chooseSource(hook);

    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });

    await waitFor(() =>
      expect(hook.result.current.targetSearches['m1']?.error).toContain('does not support search'),
    );
  });

  it('Given an unknown manga id, When retrying its search, Then nothing happens', async () => {
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);
    const calls = mocks.providerSearch.mock.calls.length;

    await act(async () => {
      hook.result.current.onRetryTargetSearch('unknown-manga');
    });

    expect(mocks.providerSearch.mock.calls.length).toBe(calls);
  });

  it('Given search edits, When typing stops, Then the committed query debounces once and drives the search', async () => {
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);
    mocks.providerSearch.mockClear();

    await act(async () => {
      hook.result.current.onSearchQueryChange('m1', 'First');
    });
    expect(hook.result.current.searchQueries).toEqual({ m1: 'First' });
    expect(hook.result.current.committedSearchQueries).toEqual({});

    await act(async () => {
      hook.result.current.onSearchQueryChange('m1', 'Title One Alt');
    });
    await waitFor(
      () => expect(hook.result.current.committedSearchQueries).toEqual({ m1: 'Title One Alt' }),
      {
        timeout: 2_000,
      },
    );
    await waitFor(() =>
      expect(mocks.providerSearch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ query: 'Title One Alt' }),
      ),
    );
    await waitFor(() =>
      expect(hook.result.current.targetSearches['m1']?.results).toMatchObject([
        { title: 'Title One Alt' },
      ]),
    );
    expect(mocks.providerSearch).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ query: 'First' }),
    );
  });
});

describe('selections and preview', () => {
  it('Given no target provider, When previewing, Then the guard error shows and nothing is previewed', async () => {
    const hook = setup();
    await chooseSource(hook);

    await act(async () => {
      hook.result.current.onPreview();
    });

    await waitFor(() => expect(hook.result.current.applyError).not.toBeNull());
    expect(mocks.previewMigration).not.toHaveBeenCalled();
    expect(hook.result.current.preview).toBeNull();
  });

  it('Given selections with blanks, When previewing, Then only trimmed non-empty drafts with known titles go out', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
      ]),
    );
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);

    await act(async () => {
      hook.result.current.onTargetMangaIdChange('m1', ' remote-1 ');
      hook.result.current.onTargetMangaIdChange('m2', '   ');
    });
    await act(async () => {
      hook.result.current.onPreview();
    });

    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());
    expect(mocks.previewMigration).toHaveBeenCalledWith(
      { id: 'fake-db' },
      {
        sourceProviderId: 'source',
        targetProviderId: 'target',
        selections: [
          { mangaId: 'm1', targetProviderMangaId: 'remote-1', targetProviderTitle: 'Title One' },
        ],
      },
    );
    expect(hook.result.current.applyError).toBeNull();
  });

  it('Given a preview failure with a user-facing message, When previewing, Then that message is shown', async () => {
    mocks.previewMigration.mockRejectedValue(new UserFacingError('Preview exploded.'));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });

    await act(async () => {
      hook.result.current.onPreview();
    });

    await waitFor(() => expect(hook.result.current.applyError).toBe('Preview exploded.'));
    expect(hook.result.current.preview).toBeNull();
  });

  it('Given a failed preview then a fixed one, When previewing again, Then the error clears', async () => {
    mocks.previewMigration
      .mockRejectedValueOnce(new UserFacingError('Preview exploded.'))
      .mockResolvedValue(previewReport([]));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });

    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.applyError).toBe('Preview exploded.'));

    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.applyError).toBeNull());
    expect(hook.result.current.preview).not.toBeNull();
  });

  it('select-all fills every unselected candidate with its first match and respects manual picks', async () => {
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);

    await act(async () => {
      hook.result.current.onTargetMangaIdChange('m1', 'manual-1');
    });
    await act(async () => {
      hook.result.current.onSelectAllMatched();
    });

    expect(hook.result.current.selections).toEqual({ m1: 'manual-1', m2: 'remote-2' });
  });

  it('select-all skips candidates blocked by the current preview', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
        { mangaId: toMangaId('m2'), targetProviderMangaId: 'remote-2', blocked: true },
      ]),
    );
    const hook = setup();
    await chooseSource(hook);
    await chooseTarget(hook);
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());

    await act(async () => {
      hook.result.current.onSelectAllMatched();
    });

    expect(hook.result.current.selections).toEqual({ m1: 'remote-1' });
    expect(hook.result.current.preview).toBeNull();
  });

  it('deselect-all and clear-preview drop selections, preview and errors', async () => {
    mocks.previewMigration.mockResolvedValue(previewReport([]));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
      hook.result.current.onTargetMangaIdChange('m1', 'remote-1');
    });
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());

    await act(async () => {
      hook.result.current.onClearPreview();
    });
    expect(hook.result.current.preview).toBeNull();
    expect(hook.result.current.selections).toEqual({ m1: 'remote-1' });

    await act(async () => {
      hook.result.current.onDeselectAll();
    });
    expect(hook.result.current.selections).toEqual({});
  });
});

describe('provider and selection change resets', () => {
  it('changing the target clears selections, preview and rollback state', async () => {
    mocks.previewMigration.mockResolvedValue(previewReport([]));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
      hook.result.current.onTargetMangaIdChange('m1', 'remote-1');
    });
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());

    await act(async () => {
      hook.result.current.onTargetProviderChange('other-target');
    });

    expect(hook.result.current.targetProviderId).toBe('other-target');
    expect(hook.result.current.selections).toEqual({});
    expect(hook.result.current.preview).toBeNull();
    expect(hook.result.current.applyError).toBeNull();
  });

  it('changing the source clears the target, selections and preview', async () => {
    mocks.previewMigration.mockResolvedValue(previewReport([]));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
      hook.result.current.onTargetMangaIdChange('m1', 'remote-1');
    });
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());

    await act(async () => {
      hook.result.current.onSourceProviderChange('target');
    });

    expect(hook.result.current.sourceProviderId).toBe('target');
    expect(hook.result.current.targetProviderId).toBeNull();
    expect(hook.result.current.selections).toEqual({});
    expect(hook.result.current.preview).toBeNull();
  });

  it('picking a target manga clears the preview and any apply error', async () => {
    mocks.previewMigration.mockRejectedValue(new UserFacingError('Preview exploded.'));
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.applyError).toBe('Preview exploded.'));

    await act(async () => {
      hook.result.current.onTargetMangaIdChange('m1', 'remote-1');
    });

    expect(hook.result.current.applyError).toBeNull();
    expect(hook.result.current.selections).toEqual({ m1: 'remote-1' });
  });

  it('opening backup uses a new tab so the draft survives', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const hook = setup();

    act(() => {
      hook.result.current.onOpenBackup();
    });

    expect(open).toHaveBeenCalledWith('/backup', '_blank', 'noopener,noreferrer');
  });
});

describe('apply and rollback', () => {
  const applyReport = {
    batchId: 'batch-1',
    applied: [{ mangaId: toMangaId('m1'), ok: true }],
    skipped: [{ mangaId: toMangaId('m2'), ok: false, error: 'Blocked' }],
  };

  async function previewedHook(hook: ReturnType<typeof setup>) {
    await chooseSource(hook);
    await chooseTarget(hook);
    await act(async () => {
      hook.result.current.onSelectAllMatched();
    });
    await act(async () => {
      hook.result.current.onPreview();
    });
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());
  }

  it('Given no preview, When applying, Then the guard error shows and nothing is applied', async () => {
    const hook = setup();
    await chooseSource(hook);
    await act(async () => {
      hook.result.current.onTargetProviderChange('target');
    });

    await act(async () => {
      hook.result.current.onApply();
    });

    await waitFor(() => expect(hook.result.current.applyError).not.toBeNull());
    expect(mocks.applyMigration).not.toHaveBeenCalled();
  });

  it('applies only unblocked preview items, reports by title, and becomes rollbackable', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        {
          mangaId: toMangaId('m1'),
          targetProviderMangaId: 'remote-1',
          targetProviderTitle: 'Title One',
          blocked: false,
        },
        { mangaId: toMangaId('m2'), targetProviderMangaId: 'remote-2', blocked: true },
      ]),
    );
    mocks.applyMigration.mockResolvedValue(ok(applyReport));
    const hook = setup();
    await previewedHook(hook);

    await act(async () => {
      hook.result.current.onApply();
    });

    await waitFor(() => expect(hook.result.current.applyReport).not.toBeNull());
    expect(mocks.applyMigration).toHaveBeenCalledWith(
      { id: 'fake-db' },
      {
        sourceProviderId: 'source',
        targetProviderId: 'target',
        selections: [
          { mangaId: 'm1', targetProviderMangaId: 'remote-1', targetProviderTitle: 'Title One' },
        ],
      },
    );
    expect(hook.result.current.applyReport).toEqual({
      appliedCount: 1,
      skippedCount: 1,
      items: [
        { mangaId: 'm1', title: 'Title One', status: 'applied' },
        { mangaId: 'm2', title: 'Title Two', status: 'skipped', reason: 'Blocked' },
      ],
    });
    expect(hook.result.current.canRollback).toBe(true);
    expect(hook.result.current.preview).toBeNull();
    expect(hook.result.current.selections).toEqual({});
    expect(hook.result.current.applyError).toBeNull();
    expect(hook.invalidate).toHaveBeenCalledWith({ queryKey: ['migration'] });
    expect(hook.invalidate).toHaveBeenCalledWith({ queryKey: ['library'] });
  });

  it('a failed apply keeps the preview and shows the migration failure', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
      ]),
    );
    mocks.applyMigration.mockResolvedValue(
      err({ code: 'migration.apply', message: 'write failed' }),
    );
    const hook = setup();
    await previewedHook(hook);

    await act(async () => {
      hook.result.current.onApply();
    });

    await waitFor(() => expect(hook.result.current.applyError).toBe('Migration failed.'));
    expect(hook.result.current.preview).not.toBeNull();
    expect(hook.result.current.applyReport).toBeNull();
    expect(hook.result.current.canRollback).toBe(false);
  });

  it('rolls back the applied batch, summarizes by title, and cannot roll back twice', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
      ]),
    );
    mocks.applyMigration.mockResolvedValue(ok(applyReport));
    mocks.rollbackMigration.mockResolvedValue(
      ok({
        restored: [{ mangaId: toMangaId('m1'), ok: true }],
        alreadyRestored: [],
        skipped: [{ mangaId: toMangaId('m2'), ok: false, error: 'Mapping gone' }],
      }),
    );
    const hook = setup();
    await previewedHook(hook);
    await act(async () => {
      hook.result.current.onApply();
    });
    await waitFor(() => expect(hook.result.current.canRollback).toBe(true));

    await act(async () => {
      hook.result.current.onRollback();
    });

    await waitFor(() => expect(hook.result.current.rollbackSummary).not.toBeNull());
    expect(mocks.rollbackMigration).toHaveBeenCalledWith({ id: 'fake-db' }, { batchId: 'batch-1' });
    expect(hook.result.current.rollbackSummary).toEqual({
      restoredCount: 1,
      alreadyRestoredCount: 0,
      skippedCount: 1,
      skipped: [{ mangaId: 'm2', title: 'Title Two', reason: 'Mapping gone' }],
    });
    expect(hook.result.current.canRollback).toBe(false);
    expect(hook.result.current.rollbackError).toBeNull();
  });

  it('Given nothing applied, When rolling back, Then the guard error shows', async () => {
    const hook = setup();
    await chooseSource(hook);

    await act(async () => {
      hook.result.current.onRollback();
    });

    await waitFor(() => expect(hook.result.current.rollbackError).not.toBeNull());
    expect(mocks.rollbackMigration).not.toHaveBeenCalled();
  });

  it('a failed rollback result keeps the batch rollbackable and shows the undo failure', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
      ]),
    );
    mocks.applyMigration.mockResolvedValue(ok(applyReport));
    mocks.rollbackMigration.mockResolvedValue(
      err({ code: 'migration.rollback', message: 'undo refused' }),
    );
    const hook = setup();
    await previewedHook(hook);
    await act(async () => {
      hook.result.current.onApply();
    });
    await waitFor(() => expect(hook.result.current.canRollback).toBe(true));

    await act(async () => {
      hook.result.current.onRollback();
    });

    await waitFor(() =>
      expect(hook.result.current.rollbackError).toBe('Could not undo migration.'),
    );
    expect(hook.result.current.rollbackSummary).toBeNull();
    expect(hook.result.current.canRollback).toBe(true);
  });

  it('dismissing the apply status drops the report, rollbackability and errors', async () => {
    mocks.previewMigration.mockResolvedValue(
      previewReport([
        { mangaId: toMangaId('m1'), targetProviderMangaId: 'remote-1', blocked: false },
      ]),
    );
    mocks.applyMigration.mockResolvedValue(ok(applyReport));
    const hook = setup();
    await previewedHook(hook);
    await act(async () => {
      hook.result.current.onApply();
    });
    await waitFor(() => expect(hook.result.current.canRollback).toBe(true));

    await act(async () => {
      hook.result.current.onDismissApplyStatus();
    });

    expect(hook.result.current.applyReport).toBeNull();
    expect(hook.result.current.canRollback).toBe(false);
    expect(hook.result.current.rollbackSummary).toBeNull();

    await act(async () => {
      hook.result.current.onRollback();
    });
    await waitFor(() => expect(hook.result.current.rollbackError).not.toBeNull());
    expect(mocks.rollbackMigration).not.toHaveBeenCalled();
  });
});
