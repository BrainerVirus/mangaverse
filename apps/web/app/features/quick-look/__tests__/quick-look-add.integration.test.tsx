/**
 * @vitest-environment jsdom
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import {
  createSqlJsHarness,
  getLibraryEntryForManga,
  getMangaIdentity,
  type AppDrizzleDb,
} from '@/data/testing';
import { listLibraryEntries } from '@/data/library-repository';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import type { MangaDetailData } from '@/features/library/types.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { QuickLookHost } from '../components/QuickLookHost.js';

// jsdom makes `@app/db`'s module URL non-file, so point the harness at the migrations on disk.
process.env.MANGAVERSE_MIGRATIONS_FOLDER ??= join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../packages/db/migrations',
);

const dbState = vi.hoisted(() => ({ db: null as AppDrizzleDb | null }));

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => dbState.db,
  useLocalDbStatus: () => (dbState.db === null ? ('loading' as const) : ('ready' as const)),
}));

const originalMatchMedia = window.matchMedia;

function stubDocked(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query === '(min-width: 1280px)',
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    }),
  });
}

function providerOnlySearchResult(): MangaIdentity {
  const remoteId = '19999999-1111-4111-8111-111111111111';
  const mapping = {
    id: toProviderMappingId(`dev-md-map-${remoteId}`),
    providerId: toProviderId('mangadex'),
    providerMangaId: toProviderMangaId(remoteId),
    providerTitle: 'Unopened Result',
    providerUrl: `https://mangadex.org/title/${remoteId}`,
  };
  return {
    id: toMangaId(`dev-md-${remoteId}`),
    canonicalTitle: 'Unopened Result',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'unknown',
    contentRating: 'unknown',
    providerMappings: [mapping],
    defaultProviderMappingId: mapping.id,
    merged: false,
  };
}

describe('Quick Look Add to library with the real repositories', () => {
  let db: AppDrizzleDb;
  let client: QueryClient;

  beforeEach(async () => {
    const harness = await createSqlJsHarness();
    db = harness.db;
    dbState.db = db;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    stubDocked();
    useQuickLookStore.setState({ target: null });
  });

  afterEach(() => {
    dbState.db = null;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
    useQuickLookStore.setState({ target: null });
  });

  it('persists the provider-only identity then adds the entry, updating the DB list and detail cache', async () => {
    const manga = providerOnlySearchResult();
    expect(await getMangaIdentity(db, manga.id)).toBeUndefined();
    expect(await getLibraryEntryForManga(db, manga.id)).toBeUndefined();

    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <QuickLookHost onOpenManga={onOpenManga} sourceLabels={{ mangadex: 'MangaDex' }} />
      </QueryClientProvider>,
    );
    await act(async () => {
      useQuickLookStore.getState().open({ mangaId: manga.id, manga });
    });

    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByRole('heading', { name: 'Unopened Result', level: 2 });
    expect(
      within(dock).getByText(
        'Chapters, progress and offline availability appear after you add this title.',
      ),
    ).toBeInTheDocument();
    expect(within(dock).queryByText('Not offline')).toBeNull();
    expect(within(dock).queryByText('No chapters saved yet.')).toBeNull();

    await user.click(within(dock).getByRole('button', { name: 'Add to library' }));

    await waitFor(async () => {
      const entry = await getLibraryEntryForManga(db, manga.id);
      expect(entry?.mangaId).toBe(manga.id);
      expect(entry?.status).toBe('planned');
    });

    const persisted = await getMangaIdentity(db, manga.id);
    expect(persisted?.canonicalTitle).toBe('Unopened Result');
    expect(persisted?.providerMappings.map((mapping) => mapping.id)).toEqual([
      manga.defaultProviderMappingId,
    ]);
    const listed = await listLibraryEntries(db);
    expect(listed.some((entry) => entry.mangaId === manga.id)).toBe(true);

    await waitFor(() =>
      expect(within(dock).getByRole('combobox', { name: 'Reading status' })).toBeInTheDocument(),
    );
    await waitFor(() => {
      const cached = client.getQueryData<MangaDetailData | null>(libraryQueryKeys.detail(manga.id));
      expect(cached?.libraryEntry?.mangaId).toBe(manga.id);
      expect(cached?.manga.canonicalTitle).toBe('Unopened Result');
    });
    expect(within(dock).queryByRole('button', { name: 'Add to library' })).toBeNull();
    expect(within(dock).getByText('No chapters saved yet.')).toBeInTheDocument();
    expect(within(dock).queryByText('Not offline')).toBeNull();
    expect(onOpenManga).not.toHaveBeenCalled();
  });
});
