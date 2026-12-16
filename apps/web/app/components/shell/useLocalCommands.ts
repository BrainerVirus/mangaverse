import { msg } from '@lingui/core/macro';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  extensionsQueryKeys,
  fetchExtensionsPage,
  type InstalledProviderSummary,
} from '@app/extensions';
import { RECENT_LIBRARY_LIMIT, type LibraryItem, type RecentLibraryItem } from '@/features/library';
import type { ChapterId, MangaId } from '@app/shared';
import {
  libraryTitleSearchQueryOptions,
  libraryTitleTargetsQueryOptions,
  recentLibraryQueryOptions,
} from '../../queries/library-query-options.js';
import { useLocalDb, useLocalDbStatus } from '../../providers/local-db-provider.js';
import type { Command } from './CommandRegistry.js';
import { readerSessionState } from '../../lib/navigation-history.js';
import { i18n } from '@/i18n/runtime';
import { LIBRARY_TITLE_TARGET_PREFIX } from './palette-recent-targets.js';

/** A palette group longer than the palette itself stops being a shortcut. */
const PROVIDER_COMMAND_LIMIT = 5;

/** Local title search stays a short list in the palette. */
const LIBRARY_TITLE_COMMAND_LIMIT = 8;

export function buildRecentCommands(
  items: readonly RecentLibraryItem[],
  openManga: (mangaId: MangaId) => void,
  openChapter: (chapterId: ChapterId) => void,
): Command[] {
  const latest = items[0];
  const latestChapterId = latest?.entry.lastReadChapterId;
  const continueReading: Command[] =
    latest === undefined || latestChapterId === undefined
      ? []
      : [
          {
            id: 'recent-continue',
            label: i18n._(
              msg({
                id: 'command.continueReading',
                message: `Continue reading ${latest.manga.canonicalTitle}`,
              }),
            ),
            section: 'Resume',
            keywords: ['continue', 'reading', 'resume', 'last', 'recent'],
            ...(latest.lastReadChapter === undefined
              ? {}
              : { description: latest.lastReadChapter.title }),
            handler: () => openChapter(latestChapterId),
          },
        ];

  const capped = items.slice(0, RECENT_LIBRARY_LIMIT);
  return [
    ...continueReading,
    ...capped.flatMap((item): Command[] => {
      const chapterId = item.entry.lastReadChapterId;
      const resume: Command[] =
        item === latest || chapterId === undefined
          ? []
          : [
              {
                id: `recent-resume:${item.manga.id}`,
                label: i18n._(
                  msg({
                    id: 'palette.resumeTitle',
                    message: `Continue reading ${item.manga.canonicalTitle}`,
                  }),
                ),
                section: 'Resume',
                keywords: ['continue', 'reading', 'resume', 'last', 'recent'],
                ...(item.lastReadChapter === undefined
                  ? {}
                  : { description: item.lastReadChapter.title }),
                handler: () => openChapter(chapterId),
              },
            ];
      return [
        ...resume,
        {
          id: `recent-manga:${item.manga.id}`,
          label: i18n._(msg({ id: 'command.open', message: `Open ${item.manga.canonicalTitle}` })),
          section: 'Resume',
          keywords: ['recent', 'read', 'library', 'manga', 'open'],
          handler: () => openManga(item.manga.id),
        },
      ];
    }),
  ];
}

export function buildLibraryTitleCommands(
  items: readonly LibraryItem[],
  openManga: (mangaId: MangaId) => void,
): Command[] {
  return items.slice(0, LIBRARY_TITLE_COMMAND_LIMIT).map((item): Command => ({
    id: `${LIBRARY_TITLE_TARGET_PREFIX}${item.manga.id}`,
    label: i18n._(msg({ id: 'palette.openTitle', message: `Open ${item.manga.canonicalTitle}` })),
    section: 'Titles',
    keywords: [
      'open',
      'title',
      'library',
      'search',
      item.manga.canonicalTitle,
      ...item.manga.alternativeTitles.map((title) => title.value),
      ...item.manga.authors.map((author) => author.name),
    ],
    handler: () => openManga(item.manga.id),
  }));
}

/**
 * Live commands for stored library title target ids: library-title and
 * recent-manga open the detail page, recent-resume opens the title's current
 * last-read chapter. Labels use the active catalog and are rebuilt each render;
 * items missing from the library are simply absent from `items`.
 */
export function buildLibraryTargetCommands(
  items: readonly LibraryItem[],
  openManga: (mangaId: MangaId) => void,
  openChapter: (chapterId: ChapterId) => void,
): Command[] {
  return [
    ...buildLibraryTitleCommands(items, openManga),
    ...items.flatMap((item): Command[] => {
      const chapterId = item.entry.lastReadChapterId;
      const resume: Command[] =
        chapterId === undefined
          ? []
          : [
              {
                id: `recent-resume:${item.manga.id}`,
                label: i18n._(
                  msg({
                    id: 'palette.resumeTitle',
                    message: `Continue reading ${item.manga.canonicalTitle}`,
                  }),
                ),
                section: 'Resume',
                keywords: ['continue', 'reading', 'resume', 'last', 'recent'],
                handler: () => openChapter(chapterId),
              },
            ];
      return [
        ...resume,
        {
          id: `recent-manga:${item.manga.id}`,
          label: i18n._(msg({ id: 'command.open', message: `Open ${item.manga.canonicalTitle}` })),
          section: 'Resume',
          keywords: ['recent', 'read', 'library', 'manga', 'open'],
          handler: () => openManga(item.manga.id),
        },
      ];
    }),
  ];
}

export function buildProviderCommands(
  providers: readonly InstalledProviderSummary[],
  openProvider: (providerId: string) => void,
): Command[] {
  return providers.slice(0, PROVIDER_COMMAND_LIMIT).map((provider): Command => ({
    id: `provider:${provider.id}`,
    label: i18n._(msg({ id: 'command.open', message: `Open ${provider.name}` })),
    section: 'Extensions',
    keywords: ['provider', 'extension', 'source', 'open'],
    handler: () => openProvider(provider.id),
  }));
}

/**
 * Commands derived from local data: recently read library titles and installed
 * providers. Both read the local database through TanStack Query, so opening
 * the palette never calls a provider. `enabled` keeps mobile sessions and the
 * closed palette from reading at all.
 */
export function useLocalCommands(enabled: boolean, query = ''): Command[] {
  const navigate = useNavigate();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const canQuery = enabled && dbStatus === 'ready' && db !== null;
  const trimmedQuery = query.trim();

  const recentQuery = useQuery({ ...recentLibraryQueryOptions(db!), enabled: canQuery });
  const providersQuery = useQuery({
    queryKey: extensionsQueryKeys.page(),
    queryFn: () => fetchExtensionsPage(db!),
    enabled: canQuery,
  });
  const titleQuery = useQuery({
    ...libraryTitleSearchQueryOptions(db!, trimmedQuery, LIBRARY_TITLE_COMMAND_LIMIT),
    enabled: canQuery && trimmedQuery.length > 0,
  });

  return [
    ...buildRecentCommands(
      recentQuery.data ?? [],
      (mangaId) => void navigate({ to: '/manga/$id', params: { id: mangaId } }),
      (chapterId) =>
        void navigate({
          to: '/reader/$chapterId',
          params: { chapterId },
          state: (previous) => ({ ...previous, ...readerSessionState }),
        }),
    ),
    ...(trimmedQuery.length > 0
      ? buildLibraryTitleCommands(
          titleQuery.data ?? [],
          (mangaId) => void navigate({ to: '/manga/$id', params: { id: mangaId } }),
        )
      : []),
    ...buildProviderCommands(providersQuery.data?.providers ?? [], (providerId) => {
      void navigate({ to: '/extensions/$providerId', params: { providerId } });
    }),
  ];
}

/** Resolves stored recent title targets from current library data in the active locale. */
export function useLibraryTargetCommands(
  enabled: boolean,
  mangaIds: readonly MangaId[],
): Command[] {
  const navigate = useNavigate();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const canQuery = enabled && dbStatus === 'ready' && db !== null && mangaIds.length > 0;
  const targetsQuery = useQuery({
    ...libraryTitleTargetsQueryOptions(db!, mangaIds),
    enabled: canQuery,
  });
  return buildLibraryTargetCommands(
    targetsQuery.data ?? [],
    (mangaId) => void navigate({ to: '/manga/$id', params: { id: mangaId } }),
    (chapterId) =>
      void navigate({
        to: '/reader/$chapterId',
        params: { chapterId },
        state: (previous) => ({ ...previous, ...readerSessionState }),
      }),
  );
}
