import { createFileRoute, Link, useRouter } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useSyncExternalStore } from 'react';
import { buttonSizes, buttonVariants, cn } from '@app/design-system';
import {
  fetchReaderSettings,
  READER_SETTINGS_MUTATION_SCOPE,
  ReaderSettingsPage,
  saveReaderSettings,
  saveTitleReaderSettings,
  settingsQueryKeys,
} from '@/features/settings';
import {
  getChapter,
  getReaderSettings,
  getTitleReaderSettingsLayers,
  listMangaTagLabels,
  resetTitleReaderSettings,
} from '@app/db';
import { mapChapterToReaderChapter, type ReaderViewport } from '@app/reader/core';
import {
  getDefaultReaderSettings,
  toChapterId,
  type ReaderSettings,
  type ReaderSettingsOverride,
} from '@app/shared';
import { saveFeedback } from '../lib/feedback.js';
import { goBackIfMarked } from '../lib/navigation-history.js';
import { QUERY_GC_TIMES, QUERY_STALE_TIMES } from '../queries/query-timing.js';
import { useCoalescedSettingsWrite } from '../lib/use-coalesced-settings-write.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createFileRoute('/settings/reader')({
  component: SettingsReaderRoute,
  validateSearch: (search: Record<string, unknown>): { title?: string; chapter?: string } => {
    const title = typeof search.title === 'string' ? search.title.trim() : '';
    const chapter = typeof search.chapter === 'string' ? search.chapter.trim() : '';
    return title ? (chapter ? { title, chapter } : { title }) : {};
  },
});

/** The page's data: a title page also keeps the title's own choices. */
interface ReaderSettingsPageState {
  readonly settings: ReaderSettings;
  readonly global?: ReaderSettings;
  readonly overrides?: ReaderSettingsOverride;
}

type ReaderSettingsSaveVars = {
  readonly revision: number;
  readonly patch: Partial<ReaderSettings>;
};

function subscribeToViewport(callback: () => void) {
  window.addEventListener('resize', callback);
  return () => window.removeEventListener('resize', callback);
}

function viewportOrientation(): ReaderViewport['orientation'] {
  return window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait';
}

function BackToChapterLink({ chapter, flush }: { chapter: string; flush: () => void }) {
  const { history } = useRouter();
  return (
    <Link
      to="/reader/$chapterId"
      params={{ chapterId: chapter }}
      replace
      className={cn(buttonVariants.outline, buttonSizes.sm)}
      onClick={(event) => {
        flush();
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
          return;
        if (goBackIfMarked(history, 'reader-settings')) event.preventDefault();
      }}
    >
      Back to chapter
    </Link>
  );
}

function SettingsReaderRoute() {
  const { title, chapter } = Route.useSearch();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const isTitleScoped = title !== undefined;
  const orientation = useSyncExternalStore(
    subscribeToViewport,
    viewportOrientation,
    () => 'portrait' as const,
  );
  const writeRevision = useRef(0);
  const queryKey = isTitleScoped
    ? ([...settingsQueryKeys.reader(), 'title', title] as const)
    : settingsQueryKeys.reader();

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: async (): Promise<ReaderSettingsPageState> => {
      if (db === null) throw new Error('Local database is not ready.');
      if (title === undefined) return fetchReaderSettings(db);
      return getTitleReaderSettingsLayers(db, title);
    },
    enabled: dbStatus === 'ready' && db !== null,
    staleTime: QUERY_STALE_TIMES.settings,
    gcTime: QUERY_GC_TIMES.settings,
  });

  const { data: chapterData } = useQuery({
    queryKey: ['reader-settings-chapter', title, chapter],
    queryFn: async () => {
      if (db === null || title === undefined || chapter === undefined) return null;
      const stored = await getChapter(db, toChapterId(chapter));
      if (stored?.mangaId !== title) return null;
      const tags = await listMangaTagLabels(db, stored.mangaId);
      return { pages: mapChapterToReaderChapter(stored).pages, tags };
    },
    enabled: dbStatus === 'ready' && db !== null && chapter !== undefined && title !== undefined,
    staleTime: 0,
    gcTime: 0,
    meta: { feedback: { surface: 'inline' } },
  });

  const saveMutation = useMutation({
    meta: saveFeedback('Could not save settings.'),
    // One write at a time across reader surfaces, so a burst of coalesced edits
    // cannot resolve out of order and the last snapshot to land is the newest.
    scope: { id: READER_SETTINGS_MUTATION_SCOPE },
    // `?title=` edits that title's choices; the plain page edits the global row.
    // The patch is merged into the latest durable row, never a stale page snapshot,
    // so a concurrent edit to another field is preserved.
    mutationFn: async ({ patch }: ReaderSettingsSaveVars) => {
      if (db === null) throw new Error('Local database is not ready.');
      if (title !== undefined) {
        const layers = await getTitleReaderSettingsLayers(db, title);
        await saveTitleReaderSettings(db, title, { ...layers.overrides, ...patch });
        return;
      }
      const result = await saveReaderSettings(db, { ...(await getReaderSettings(db)), ...patch });
      if (!result.ok) throw new Error(result.error.message);
    },
    onSettled: (_data, _error, { revision }) => {
      // A newer edit owns the cache; its own write will invalidate.
      if (revision !== writeRevision.current) return;
      // `reader()` also matches the title key.
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.reader() });
    },
  });

  const resetMutation = useMutation({
    meta: saveFeedback('Could not reset settings.'),
    // Same shared mutation scope as every save: a reset queues behind a write
    // already in flight and runs last, so a delayed save cannot recreate the
    // row the reset just deleted.
    scope: { id: READER_SETTINGS_MUTATION_SCOPE },
    mutationFn: async (_revision: number) => {
      if (db === null) throw new Error('Local database is not ready.');
      if (title !== undefined) {
        await resetTitleReaderSettings(db, title);
        return;
      }
      const result = await saveReaderSettings(db, getDefaultReaderSettings());
      if (!result.ok) throw new Error(result.error.message);
    },
    onSettled: (_data, _error, revision) => {
      if (revision === writeRevision.current) {
        void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.reader() });
      }
    },
  });

  const settingsWriter = useCoalescedSettingsWrite(saveMutation.mutate);
  const handleChange = (patch: Partial<ReaderSettings>) => {
    // Merge over the cache, not over the last render: a control can change
    // before React has re-rendered with the previous edit's new settings.
    const current = queryClient.getQueryData<ReaderSettingsPageState>(queryKey);
    if (current === undefined) return;
    const next: ReaderSettingsPageState = {
      ...current,
      settings: { ...current.settings, ...patch },
      ...(isTitleScoped ? { overrides: { ...current.overrides, ...patch } } : {}),
    };
    // Every edit paints immediately; a slider gesture writes once at rest.
    void queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, next);
    settingsWriter.schedule({ revision: ++writeRevision.current, patch }, (previous, incoming) => ({
      revision: incoming.revision,
      patch: { ...previous.patch, ...incoming.patch },
    }));
  };
  const handleReset = () => {
    // Drop unsubmitted edits for this settings page. The mutation scope orders
    // the reset after writes that have already been submitted.
    settingsWriter.cancel();
    void queryClient.cancelQueries({ queryKey });
    resetMutation.mutate(++writeRevision.current);
  };

  return (
    <ReaderSettingsPage
      settings={data?.settings}
      globalSettings={data?.global}
      isLoading={dbStatus === 'loading' || isLoading}
      isError={dbStatus === 'error' || isError}
      onChange={handleChange}
      onInteractionEnd={() => settingsWriter.flush()}
      {...(chapterData && chapter !== undefined
        ? {
            chapterContext: { ...chapterData, viewport: { orientation } },
            returnLink: (
              <BackToChapterLink chapter={chapter} flush={() => settingsWriter.flush()} />
            ),
          }
        : {})}
      {...(isTitleScoped
        ? {
            titleScope: {
              ...(data?.overrides !== undefined ? { overrides: data.overrides } : {}),
              onReset: handleReset,
              isResetting: resetMutation.isPending,
            },
          }
        : { onResetGlobal: handleReset, isResettingGlobal: resetMutation.isPending })}
    />
  );
}
