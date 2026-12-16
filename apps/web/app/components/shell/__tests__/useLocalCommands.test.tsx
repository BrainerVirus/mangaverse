/**
 * @vitest-environment jsdom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: { id: 'fake-db' } as unknown,
  dbStatus: 'ready' as string,
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  fetchExtensionsPage: vi.fn<(...args: never[]) => Promise<unknown>>(),
  recentFetch: vi.fn<() => Promise<unknown>>(),
  titleSearchFetch: vi.fn<() => Promise<unknown>>(),
  titleTargetsFetch: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('@app/extensions', () => ({
  extensionsQueryKeys: { page: () => ['extensions', 'page'] },
  fetchExtensionsPage: mocks.fetchExtensionsPage,
}));

vi.mock('../../../queries/library-query-options.js', () => ({
  recentLibraryQueryOptions: () => ({ queryKey: ['recent'], queryFn: mocks.recentFetch }),
  libraryTitleSearchQueryOptions: (_db: unknown, query: string, limit: number) => ({
    queryKey: ['title-search', query, limit],
    queryFn: mocks.titleSearchFetch,
  }),
  libraryTitleTargetsQueryOptions: (_db: unknown, mangaIds: readonly string[]) => ({
    queryKey: ['title-targets', ...mangaIds],
    queryFn: mocks.titleTargetsFetch,
  }),
}));

import {
  buildLibraryTargetCommands,
  buildProviderCommands,
  buildRecentCommands,
  useLibraryTargetCommands,
  useLocalCommands,
} from '../useLocalCommands.js';
import { activateLocale } from '@/i18n/runtime';
import { readerSessionState } from '../../../lib/navigation-history.js';
import { toChapterId, toMangaId } from '@app/shared';

function item(id: string, title: string, lastReadChapterId?: string) {
  return {
    manga: {
      id: toMangaId(id),
      canonicalTitle: title,
      alternativeTitles: [],
      authors: [],
    },
    entry:
      lastReadChapterId === undefined ? {} : { lastReadChapterId: toChapterId(lastReadChapterId) },
  } as never;
}

function setup(enabled: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useLocalCommands(enabled), { wrapper });
}

beforeEach(() => {
  mocks.db = { id: 'fake-db' };
  mocks.dbStatus = 'ready';
  mocks.navigate.mockReset().mockResolvedValue(undefined);
  mocks.fetchExtensionsPage.mockReset().mockResolvedValue({ providers: [] });
  mocks.recentFetch.mockReset().mockResolvedValue([]);
  mocks.titleSearchFetch.mockReset().mockResolvedValue([]);
  mocks.titleTargetsFetch.mockReset().mockResolvedValue([]);
});

afterEach(async () => {
  await activateLocale('en');
});

describe('buildRecentCommands', () => {
  it('empty history yields no commands', () => {
    expect(buildRecentCommands([], vi.fn(), vi.fn())).toEqual([]);
  });

  it('a latest title without a read chapter yields open commands only', () => {
    const openManga = vi.fn<(...args: never[]) => unknown>();
    const commands = buildRecentCommands([item('m1', 'Solo', undefined)], openManga, vi.fn());

    expect(commands.map((c) => c.id)).toEqual(['recent-manga:m1']);
    commands[0]?.handler();
    expect(openManga).toHaveBeenCalledWith(toMangaId('m1'));
  });
});

describe('buildProviderCommands', () => {
  it('caps the group at five providers', () => {
    const providers = Array.from({ length: 7 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
    })) as never;

    const commands = buildProviderCommands(providers, vi.fn());

    expect(commands).toHaveLength(5);
    expect(commands.map((c) => c.id)).toEqual([
      'provider:p0',
      'provider:p1',
      'provider:p2',
      'provider:p3',
      'provider:p4',
    ]);
  });
});

describe('useLocalCommands', () => {
  it('Given the palette is closed, Then no local query runs and no commands are offered', async () => {
    const { result } = setup(false);
    await waitFor(() => expect(result.current).toEqual([]));

    expect(mocks.recentFetch).not.toHaveBeenCalled();
    expect(mocks.titleTargetsFetch).not.toHaveBeenCalled();
    expect(mocks.fetchExtensionsPage).not.toHaveBeenCalled();
  });

  it('Given the db is not ready or absent, Then no local query runs', async () => {
    mocks.dbStatus = 'loading';
    const loading = setup(true);
    expect(loading.result.current).toEqual([]);

    mocks.dbStatus = 'ready';
    mocks.db = null;
    const noDb = setup(true);
    expect(noDb.result.current).toEqual([]);
    expect(mocks.recentFetch).not.toHaveBeenCalled();
    expect(mocks.titleTargetsFetch).not.toHaveBeenCalled();
    expect(mocks.fetchExtensionsPage).not.toHaveBeenCalled();
  });

  it('builds continue-reading, recent and provider commands whose handlers navigate', async () => {
    mocks.recentFetch.mockResolvedValue([
      item('m1', 'Solo Leveling', 'ch-9'),
      item('m2', 'Frieren', undefined),
    ]);
    mocks.fetchExtensionsPage.mockResolvedValue({
      providers: [
        { id: 'mangadex', name: 'MangaDex' },
        { id: 'other', name: 'Other' },
      ],
    });
    const { result } = setup(true);

    await waitFor(() => expect(result.current).toHaveLength(5));
    const commands = result.current;
    expect(commands.map((c) => [c.id, c.label, c.section])).toEqual([
      ['recent-continue', 'Continue reading Solo Leveling', 'Resume'],
      ['recent-manga:m1', 'Open Solo Leveling', 'Resume'],
      ['recent-manga:m2', 'Open Frieren', 'Resume'],
      ['provider:mangadex', 'Open MangaDex', 'Extensions'],
      ['provider:other', 'Open Other', 'Extensions'],
    ]);

    commands[0]?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: '/reader/$chapterId',
        params: { chapterId: toChapterId('ch-9') },
      }),
    );
    const readerCall = mocks.navigate.mock.calls.at(-1)?.[0] as {
      state: (previous: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(readerCall.state({ tab: 'keep-me' })).toEqual({ tab: 'keep-me', ...readerSessionState });

    commands[1]?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/manga/$id',
      params: { id: toMangaId('m1') },
    });

    commands[3]?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/extensions/$providerId',
      params: { providerId: 'mangadex' },
    });
  });

  it('Given no providers loaded yet, Then only recent commands show', async () => {
    mocks.recentFetch.mockResolvedValue([item('m1', 'Solo', 'ch-1')]);
    let release!: (value: unknown) => void;
    mocks.fetchExtensionsPage.mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    const { result } = setup(true);

    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    expect(result.current.every((c) => c.section === 'Resume')).toBe(true);

    release({ providers: [{ id: 'p1', name: 'P1' }] });
    await waitFor(() => expect(result.current.some((c) => c.section === 'Extensions')).toBe(true));
  });

  it('Given a typed query, Then it searches local library titles and opens the detail route', async () => {
    mocks.titleSearchFetch.mockResolvedValue([item('m1', 'Kuro no Shoukanshi', 'ch-1')]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useLocalCommands(true, 'kuro'), { wrapper });

    await waitFor(() => expect(result.current.some((c) => c.section === 'Titles')).toBe(true));
    const titleCommand = result.current.find((c) => c.section === 'Titles');
    expect(titleCommand).toMatchObject({
      id: 'library-title:m1',
      label: 'Open Kuro no Shoukanshi',
    });
    expect(mocks.titleSearchFetch).toHaveBeenCalledTimes(1);
    titleCommand?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/manga/$id',
      params: { id: toMangaId('m1') },
    });
  });
});

describe('buildLibraryTargetCommands and live locale labels', () => {
  function libraryItem(title: string, chapterId?: string) {
    return {
      manga: {
        id: toMangaId(`m-${title}`),
        canonicalTitle: title,
        alternativeTitles: [],
        authors: [],
      },
      entry: chapterId === undefined ? {} : { lastReadChapterId: toChapterId(chapterId) },
    } as never;
  }

  it('builds open-title, recent-open and recent-resume commands with active-locale labels', async () => {
    const openManga = vi.fn<(id: string) => void>();
    const openChapter = vi.fn<(id: string) => void>();
    const item = libraryItem('Solo Leveling', 'ch-7');

    await activateLocale('en');
    const english = buildLibraryTargetCommands([item], openManga, openChapter);
    expect(english.map((c) => [c.id, c.label, c.section])).toEqual([
      ['library-title:m-Solo Leveling', 'Open Solo Leveling', 'Titles'],
      ['recent-resume:m-Solo Leveling', 'Continue reading Solo Leveling', 'Resume'],
      ['recent-manga:m-Solo Leveling', 'Open Solo Leveling', 'Resume'],
    ]);
    english[0]?.handler();
    expect(openManga).toHaveBeenCalledWith(toMangaId('m-Solo Leveling'));
    english[1]?.handler();
    expect(openChapter).toHaveBeenCalledWith(toChapterId('ch-7'));

    await activateLocale('es');
    const spanish = buildLibraryTargetCommands([item], openManga, openChapter);
    expect(spanish.map((c) => [c.id, c.label])).toEqual([
      ['library-title:m-Solo Leveling', 'Abrir Solo Leveling'],
      ['recent-resume:m-Solo Leveling', 'Seguir leyendo Solo Leveling'],
      ['recent-manga:m-Solo Leveling', 'Abrir Solo Leveling'],
    ]);

    const withoutChapter = buildLibraryTargetCommands(
      [libraryItem('No Resume')],
      openManga,
      openChapter,
    );
    expect(withoutChapter.map((c) => c.id)).not.toContain('recent-resume:m-No Resume');
  });

  it('Given stored title ids, Then useLibraryTargetCommands resolves them from current library items', async () => {
    mocks.titleTargetsFetch.mockResolvedValue([item('m1', 'Kuro no Shoukanshi', 'ch-9')]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useLibraryTargetCommands(true, [toMangaId('m1'), toMangaId('removed')]),
      { wrapper },
    );

    await waitFor(() => expect(result.current.some((c) => c.id === 'library-title:m1')).toBe(true));
    expect(mocks.titleTargetsFetch).toHaveBeenCalledTimes(1);
    expect(result.current.map((c) => c.id)).not.toContain('library-title:removed');
    expect(result.current.map((c) => c.label)).toEqual([
      'Open Kuro no Shoukanshi',
      'Continue reading Kuro no Shoukanshi',
      'Open Kuro no Shoukanshi',
    ]);

    result.current.find((c) => c.id === 'recent-resume:m1')?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: '/reader/$chapterId',
        params: { chapterId: toChapterId('ch-9') },
      }),
    );
    result.current.find((c) => c.id === 'recent-manga:m1')?.handler();
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/manga/$id',
      params: { id: toMangaId('m1') },
    });
  });
});
