import { createLazyFileRoute, Link, useRouter } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useSyncExternalStore } from 'react';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { buttonSizes, buttonVariants, cn } from '@app/design-system';
import {
  fetchReaderSettings,
  READER_SETTINGS_MUTATION_SCOPE,
  settingsQueryKeys,
  writeReaderSettings,
} from '@/features/settings';
import { ReaderSettingsPage } from '@/features/settings/components/ReaderSettingsPage.js';
import { getChapter, listMangaTagLabels } from '@/data/reader-repository';
import {
  getTitleReaderSettingsLayers,
  type ChangeReaderSettingsInput,
} from '@/data/settings-repository';
import {
  mapChapterToReaderChapter,
  type ReaderResolutionContext,
  type ReaderViewport,
} from '@app/reader/core';
import { toChapterId, type ReaderSettings, type ReaderSettingsOverride } from '@app/shared';
import { saveFeedback } from '../lib/feedback.js';
import { goBackIfMarked } from '../lib/navigation-history.js';
import { QUERY_GC_TIMES } from '../queries/query-timing.js';
import { useCoalescedSettingsWrite } from '../lib/use-coalesced-settings-write.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/settings/reader')({
  component: SettingsReaderRoute,
});

/** The page's data: a title page also keeps the title's own choices. */
interface ReaderSettingsPageState {
  readonly settings: ReaderSettings;
  readonly global?: ReaderSettings;
  readonly overrides?: ReaderSettingsOverride;
}

type ReaderSettingsWrite = {
  readonly revision: number;
  readonly input: ChangeReaderSettingsInput;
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
  const { t } = useLingui();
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
      {t({ id: 'readerSettings.backToChapter', message: `Back to chapter` })}
    </Link>
  );
}

function SettingsReaderRoute() {
  const { title, chapter } = Route.useSearch();
  return (
    <LocaleScope>
      <SettingsReaderSession
        key={title === undefined ? 'global' : `title:${title}`}
        title={title}
        chapter={chapter}
      />
    </LocaleScope>
  );
}

function SettingsReaderSession({
  title,
  chapter,
}: {
  readonly title: string | undefined;
  readonly chapter: string | undefined;
}) {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryLocalDb = useLocalDbRetry();
  const { t } = useLingui();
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
      if (db === null) {
        throw new Error(
          t({ id: 'readerSettings.dbNotReady', message: `Local database is not ready.` }),
        );
      }
      if (title === undefined) return fetchReaderSettings(db);
      return getTitleReaderSettingsLayers(db, title);
    },
    enabled: dbStatus === 'ready' && db !== null,
    // Another desktop window may edit these rows. Re-open/focus/reconnect
    // reads the host even when TanStack Query still has a saved copy.
    staleTime: 0,
    gcTime: QUERY_GC_TIMES.settings,
  });

  const { data: chapterData } = useQuery({
    queryKey: settingsQueryKeys.readerChapter(title, chapter),
    queryFn: async (): Promise<ReaderResolutionContext | null> => {
      if (db === null || title === undefined || chapter === undefined) return null;
      const stored = await getChapter(db, toChapterId(chapter));
      if (stored?.mangaId !== title) return null;
      const tags = await listMangaTagLabels(db, stored.mangaId);
      return { pages: mapChapterToReaderChapter(stored).pages, tags };
    },
    enabled: dbStatus === 'ready' && db !== null && chapter !== undefined && title !== undefined,
    // The reader seeds the context on navigation; do not immediately replace a
    // session's first-decode decision with older dimensions from disk.
    staleTime: 30_000,
    gcTime: 0,
    meta: { feedback: { surface: 'inline' } },
  });

  const writeMutation = useMutation({
    meta: saveFeedback(t({ id: 'settings.saveFailed', message: `Could not save settings.` })),
    scope: { id: READER_SETTINGS_MUTATION_SCOPE },
    mutationFn: async ({ input }: ReaderSettingsWrite) => {
      if (db === null) {
        throw new Error(
          t({ id: 'readerSettings.dbNotReady', message: `Local database is not ready.` }),
        );
      }
      await writeReaderSettings(db, input);
    },
    onSettled: (_data, _error, { revision, input }) => {
      // A newer edit owns the cache; its own write will invalidate.
      if (revision !== writeRevision.current) return;
      void queryClient.invalidateQueries({
        queryKey: input.scope === 'global' ? settingsQueryKeys.reader() : queryKey,
      });
    },
  });

  const scopedInput = (patch: ReaderSettingsOverride | null): ChangeReaderSettingsInput =>
    title === undefined ? { scope: 'global', patch } : { scope: 'title', mangaId: title, patch };
  const settingsWriter = useCoalescedSettingsWrite(writeMutation.mutate);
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
    settingsWriter.schedule(
      { revision: ++writeRevision.current, input: scopedInput(patch) },
      (previous, incoming) => ({
        ...incoming,
        input: { ...incoming.input, patch: { ...previous.input.patch, ...incoming.input.patch } },
      }),
    );
  };
  const handleReset = () => {
    // Drop unsubmitted edits for this settings page. The mutation scope orders
    // the reset after writes that have already been submitted.
    settingsWriter.cancel();
    void queryClient.cancelQueries({ queryKey });
    writeMutation.mutate({ revision: ++writeRevision.current, input: scopedInput(null) });
  };
  const isResetting = writeMutation.isPending && writeMutation.variables.input.patch === null;

  return (
    <ReaderSettingsPage
      settings={data?.settings}
      globalSettings={data?.global}
      isLoading={dbStatus === 'loading' || isLoading}
      isError={dbStatus === 'error' || isError}
      onRetryLoad={() => {
        if (dbStatus === 'error') retryLocalDb();
        else void queryClient.invalidateQueries({ queryKey });
      }}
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
              isResetting,
            },
          }
        : { onResetGlobal: handleReset, isResettingGlobal: isResetting })}
    />
  );
}
