import { createLazyFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  createReaderDataPorts,
  LocalizedReaderScreen,
  ReaderChapterPicker,
  readerTapHintMemory,
} from '@/features/reader';
import {
  READER_SETTINGS_MUTATION_SCOPE,
  settingsQueryKeys,
  writeReaderSettings,
} from '@/features/settings';
import { markPreviousChaptersCompleted, setChapterCompleted } from '@/data/reader-repository';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ChangeReaderSettingsInput } from '@/data/settings-repository';
import { libraryQueryKeys } from '@/features/library';
import type { ReaderSettings } from '@app/shared';
import {
  applyReaderSettingsChange,
  readerQueryKeys,
  resetReaderTitleSettings,
  type ReaderPageData,
  type ReaderProgressEvent,
  type ReaderSettingsScope,
} from '@app/reader/core';
import { PageLocatorRefreshProvider, prefetchChapterPages, useCoverCacheContext } from '@app/cache';
import { cn } from '@app/design-system';
import { READER_STAGE_OUTLINE_BUTTON_CLASS } from '@app/reader/ui';
import { toChapterId, type ChapterId } from '@app/shared';
import {
  useLocalDb,
  useLocalDbRetry,
  useLocalDbStatus,
  useReportPersistenceError,
} from '../providers/local-db-provider.js';
import { failureMessage, feedback } from '../lib/app-feedback.js';
import { useOnlineStatus } from '../lib/use-online-status.js';
import { useScopedCoalescedSettingsWrite } from '../lib/use-coalesced-settings-write.js';
import { useReaderPageShape } from '../lib/use-reader-page-shape.js';
import { getBindingForChapterId, getRefusalForChapterId } from '../lib/provider-registry.js';
import { useLayoutStore } from '../stores/useLayoutStore.js';
import { useIncognitoStore } from '../stores/useIncognitoStore.js';
import { ensureProviderChapterPages } from '../queries/provider-query-options.js';
import { createReaderPageLocatorRefresh } from '../lib/page-locator-refresh.js';
import { goBackIfMarked } from '../lib/navigation-history.js';

export const Route = createLazyFileRoute('/reader/$chapterId')({
  component: ReaderRoute,
});

type ReaderSettingsSave = {
  readonly input: ChangeReaderSettingsInput;
  readonly revision: number;
};

/** Pages of the next chapter that load early: enough for a fast scroll past its start. */
const NEXT_CHAPTER_FIRST_PAGES = 6;
/** Fewer at a time than the open chapter takes, whose pages may still be loading. */
const NEXT_CHAPTER_CONCURRENCY = 2;

function ReaderRoute() {
  const { chapterId: chapterIdParam } = Route.useParams();
  return (
    <LocaleScope>
      <ReaderRouteSession key={chapterIdParam} chapterIdParam={chapterIdParam} />
    </LocaleScope>
  );
}

/** Fills a locally empty chapter from its provider, then refreshes the local read. */
function useChapterHydration({
  chapterId,
  data,
  isDbReady,
}: {
  readonly chapterId: ChapterId;
  readonly data: ReaderPageData | null | undefined;
  readonly isDbReady: boolean;
}) {
  const queryClient = useQueryClient();
  const db = useLocalDb();

  // A held or revoked owner (S15) still "owns" an empty chapter, so hydration
  // runs and reports the typed refusal with zero provider calls.
  const owned =
    getBindingForChapterId(chapterId) !== null || getRefusalForChapterId(chapterId) !== null;
  const hasLocalPages = (data?.chapter.pageCount ?? 0) > 0;
  // Hydrate only a locally empty chapter that a provider binding owns; the
  // command re-checks the same contracts before it reaches the network.
  const shouldHydrate = isDbReady && data != null && !hasLocalPages && owned;

  const hydration = useQuery({
    queryKey: readerQueryKeys.chapterHydration(chapterId),
    queryFn: async ({ signal }) => {
      await ensureProviderChapterPages(db!, chapterId, signal);
      // Pages are now in SQLite: refresh only the local chapter read. gcTime is
      // zero, so a remount never replays a stale hydration result.
      await queryClient.invalidateQueries({
        queryKey: readerQueryKeys.chapter(chapterId),
        exact: true,
      });
      return true;
    },
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
    enabled: shouldHydrate,
    // A provider page fetch is visible work with its own Retry, not a cache
    // warm: no global retry policy and no refetch-on-reconnect duplicate.
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const isHydrating = shouldHydrate && (hydration.isPending || hydration.isFetching);
  const isHydrationError = shouldHydrate && hydration.isError && !hydration.isFetching;
  const hydrationFailed = hydration.isError;
  const retryHydration = hydration.refetch;

  return { shouldHydrate, isHydrating, isHydrationError, hydrationFailed, retryHydration };
}

function ReaderRouteSession({ chapterIdParam }: { chapterIdParam: string }) {
  const { t } = useLingui();
  const chapterId = toChapterId(chapterIdParam);
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const ports = useMemo(
    () =>
      db === null
        ? null
        : createReaderDataPorts(db, { isIncognito: () => useIncognitoStore.getState().enabled }),
    [db],
  );
  const incognito = useIncognitoStore((s) => s.enabled);
  const toggleIncognito = useIncognitoStore((s) => s.toggle);
  const locatorRefresh = useMemo(
    () => (db === null ? null : createReaderPageLocatorRefresh(db)),
    [db],
  );
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const reportPersistenceError = useReportPersistenceError();
  const readerChromeVisible = useLayoutStore((s) => s.readerChromeVisible);
  const toggleReaderChrome = useLayoutStore((s) => s.toggleReaderChrome);

  const isOnline = useOnlineStatus();
  const { data, isLoading, isError } = useQuery({
    queryKey: readerQueryKeys.chapter(chapterId),
    // Local-first: the reader renders SQLite only. Provider pages arrive through
    // the hydration command below, never from the read that gates the surface.
    // A chapter that is not on this device is `null`, never undefined.
    queryFn: async () => (await ports!.pageSource(chapterId)) ?? null,
    enabled: dbStatus === 'ready' && ports !== null,
    // Progress and chapter data change behind the reader's back (checkpoint on
    // leave, another tab); a cached mount must never show a stale page.
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });

  const { shouldHydrate, isHydrating, isHydrationError, hydrationFailed, retryHydration } =
    useChapterHydration({ chapterId, data, isDbReady: dbStatus === 'ready' && db !== null });
  const isMissingChapter = data === null;

  // Every write carries its own revision. A write that settles after a newer
  // edit must not invalidate the query and pull the older durable row back over
  // the newer optimistic value; the newest write invalidates instead.
  const writeRevision = useRef(0);
  const writeFailed = t({
    id: 'reader.route.writeFailed',
    message: 'Your latest reading changes could not be saved.',
  });

  const { mutate: saveSettings } = useMutation({
    scope: { id: READER_SETTINGS_MUTATION_SCOPE },
    mutationFn: async (write: ReaderSettingsSave) => {
      if (!db) {
        throw new Error(
          t({ id: 'reader.route.dbNotReady', message: 'Local database is not ready.' }),
        );
      }
      await writeReaderSettings(db, write.input);
    },
    onError: (error) => {
      // The reader has no shell banner above it; report through the same sink.
      feedback.log(error, 'reader settings');
      reportPersistenceError(failureMessage(error, writeFailed));
    },
    onSettled: (_data, _error, write) => {
      // A newer edit owns the cache; its own write will invalidate.
      if (write.revision !== writeRevision.current) return;
      void queryClient.invalidateQueries({ queryKey: readerQueryKeys.chapter(chapterId) });
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.reader() });
    },
  });

  const settingsWriter = useScopedCoalescedSettingsWrite<ReaderSettingsScope, ReaderSettingsSave>(
    (_scope, write) => saveSettings(write),
  );
  const handleChangeSettings = useCallback(
    (patch: Partial<ReaderSettings>, scope: ReaderSettingsScope) => {
      // Merge over the cache, not over the last render: two changes can land
      // before React re-renders with the first one.
      const current = queryClient.getQueryData<ReaderPageData | null>(
        readerQueryKeys.chapter(chapterId),
      );
      if (db === null || current == null) return;
      const next = applyReaderSettingsChange(current, patch, scope);
      // Paint every change; the DB write waits for the gesture to rest.
      void queryClient.cancelQueries({ queryKey: readerQueryKeys.chapter(chapterId) });
      queryClient.setQueryData<ReaderPageData | null>(readerQueryKeys.chapter(chapterId), next);
      const input: ChangeReaderSettingsInput =
        scope === 'title' ? { scope, mangaId: current.mangaId, patch } : { scope, patch };
      settingsWriter.schedule(
        scope,
        { input, revision: ++writeRevision.current },
        (previous, incoming) => ({
          ...incoming,
          input: { ...incoming.input, patch: { ...previous.input.patch, ...incoming.input.patch } },
        }),
      );
    },
    [chapterId, db, queryClient, settingsWriter],
  );
  const handleResetTitleSettings = useCallback(() => {
    const current = queryClient.getQueryData<ReaderPageData | null>(
      readerQueryKeys.chapter(chapterId),
    );
    if (db === null || current == null) return;
    // As on the full settings page: drop this title's unsubmitted edits, keep a
    // queued global edit, and let the mutation scope order the reset after
    // writes already submitted. Flush the global edit first: the reset's
    // refetch may settle before a still-queued global write, which would leave
    // the screen showing the old default until another read.
    settingsWriter.flush('global');
    settingsWriter.cancel('title');
    void queryClient.cancelQueries({ queryKey: readerQueryKeys.chapter(chapterId) });
    queryClient.setQueryData<ReaderPageData | null>(
      readerQueryKeys.chapter(chapterId),
      resetReaderTitleSettings(current),
    );
    saveSettings({
      input: { scope: 'title', mangaId: current.mangaId, patch: null },
      revision: ++writeRevision.current,
    });
  }, [chapterId, db, queryClient, saveSettings, settingsWriter]);

  // The library keeps a five-minute staleTime, so reading must mark it stale or
  // the user returns to old progress. One mark per mount is enough: a stale
  // query stays stale, and page turns would otherwise re-walk the cache.
  const markedLibraryStale = useRef(false);
  const handlePersistProgress = useCallback(
    (event: ReaderProgressEvent) => {
      if (ports === null || useIncognitoStore.getState().enabled) return;
      void ports.progressStore(event).then(
        () => {
          // `refetchType: 'none'` marks stale without pulling the library back
          // into the reader; the library route refetches when it mounts again.
          if (markedLibraryStale.current) return;
          markedLibraryStale.current = true;
          void queryClient.invalidateQueries({
            queryKey: libraryQueryKeys.all,
            refetchType: 'none',
          });
        },
        // A rejected write must not be swallowed: it lands in the shell's
        // persistence-error sink, which the reader overlays with the banner.
        (error: unknown) => {
          feedback.log(error, 'reader progress');
          reportPersistenceError(failureMessage(error, writeFailed));
        },
      );
    },
    [ports, queryClient, reportPersistenceError, writeFailed],
  );

  const handleRetry = useCallback(() => {
    // While the DB is in error the reader query is disabled, so invalidating it
    // does nothing; rebuild the handle first.
    if (dbStatus === 'error') {
      retryDb();
      return;
    }
    // A provider failure is retried through the hydration command, not by
    // re-reading the unchanged local chapter.
    if (shouldHydrate && hydrationFailed) {
      void retryHydration();
      return;
    }
    void queryClient.invalidateQueries({ queryKey: readerQueryKeys.chapter(chapterId) });
  }, [chapterId, dbStatus, hydrationFailed, queryClient, retryDb, retryHydration, shouldHydrate]);
  const { onOpenChapter, ...chapterActions } = useReaderChapterActions(
    data ?? undefined,
    db,
    queryClient,
  );
  const coverCache = useCoverCacheContext();
  const handleWarmNextChapter = useCallback(
    (nextChapterId: ChapterId) => {
      if (!db || !ports) return;
      void (async () => {
        if (isOnline) {
          await ensureProviderChapterPages(db, nextChapterId);
        }
        // Read past the query cache: an entry under the reader's key would outlive
        // its `gcTime: 0` and reopen the chapter at a stale page.
        const nextData = await ports.pageSource(nextChapterId);
        if (nextData === undefined || coverCache === null || nextData.settings.dataSaver) return;
        const firstPages = nextData.chapter.pages
          .slice(0, NEXT_CHAPTER_FIRST_PAGES)
          .map((page) => ({
            pageIndex: page.index,
            remoteUrl: page.image.url,
            ...(page.image.referer !== undefined ? { referer: page.image.referer } : {}),
            ...(page.image.locatorExpiresAt !== undefined
              ? { locatorExpiresAt: page.image.locatorExpiresAt }
              : {}),
          }));
        if (firstPages.length === 0) return;
        await prefetchChapterPages({
          db: coverCache.db,
          adapter: coverCache.adapter,
          providerId: nextData.providerId,
          mangaId: nextData.mangaId,
          chapterId: nextData.chapterId,
          pages: firstPages,
          retention: 'read',
          budgetBytes: nextData.settings.prefetchBudgetBytes,
          concurrency: NEXT_CHAPTER_CONCURRENCY,
        });
      })().catch(() => {
        // Best-effort background warm-up: navigating to Chapter N+1 still runs
        // its full load and error UI if this fails.
      });
    },
    [coverCache, db, isOnline, ports],
  );
  // The first decode's Auto-to-strip decision survives chapter refetches: the
  // dimension write may not have landed, and stored ordinary pages must not
  // outvote what the reader already saw.
  const { data: readerData, onMeasured: handlePageMeasured } = useReaderPageShape({
    chapterId,
    db,
    queryClient,
    data,
  });

  return (
    <>
      <PageLocatorRefreshProvider refresh={locatorRefresh}>
        <LocalizedReaderScreen
          key={chapterId}
          data={readerData ?? undefined}
          isLoading={dbStatus === 'loading' || isLoading}
          isError={dbStatus === 'error' || isError}
          isChapterMissing={isMissingChapter}
          isHydrating={isHydrating}
          isHydrationError={isHydrationError}
          chromeVisible={readerChromeVisible}
          onToggleChrome={toggleReaderChrome}
          incognito={incognito}
          onToggleIncognito={toggleIncognito}
          onPersistProgress={handlePersistProgress}
          onChangeSettings={handleChangeSettings}
          onResetTitleSettings={handleResetTitleSettings}
          moreSettingsLink={
            data ? (
              <Link
                to="/settings/reader"
                search={{ title: data.mangaId, chapter: chapterId }}
                state={(previous) => ({ ...previous, navigationOpener: 'reader-settings' })}
                className={cn(READER_STAGE_OUTLINE_BUTTON_CLASS, 'self-start')}
                onClick={() => {
                  settingsWriter.flush();
                  // The first decode's decision can be ahead of the durable
                  // dimensions. Show the chapter the reader actually displayed.
                  if (readerData) {
                    queryClient.setQueryData(
                      settingsQueryKeys.readerChapter(data.mangaId, chapterId),
                      {
                        pages: readerData.chapter.pages,
                        tags: readerData.titleTags,
                        autoStripDecision: readerData.autoStripDecision,
                      },
                    );
                  }
                }}
              >
                {t({ id: 'reader.route.moreSettings', message: 'More settings' })}
              </Link>
            ) : undefined
          }
          onPageMeasured={handlePageMeasured}
          onWarmNextChapter={handleWarmNextChapter}
          isOffline={!isOnline}
          onRetry={handleRetry}
          tapHintMemory={readerTapHintMemory}
          renderChapterPicker={
            data
              ? (slot) => (
                  <ReaderChapterPicker
                    slot={slot}
                    data={data}
                    db={db}
                    online={isOnline}
                    onOpenChapter={onOpenChapter}
                  />
                )
              : undefined
          }
          {...chapterActions}
        />
      </PageLocatorRefreshProvider>
    </>
  );
}

function useReaderChapterActions(
  data: ReaderPageData | undefined,
  db: LocalDataHandle | null,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  const navigate = useNavigate();
  const router = useRouter();
  const previous = data?.previousChapterId;
  const next = data?.nextChapterId;
  const onOpenChapter = (target: ChapterId) => {
    void navigate({
      to: '/reader/$chapterId',
      params: { chapterId: target },
      replace: true,
      state: (state) => state,
    });
  };
  const handleClose = () => {
    if (goBackIfMarked(router.history, 'reader')) return;
    if (data) {
      void navigate({ to: '/manga/$id', params: { id: data.mangaId }, replace: true });
    } else {
      void navigate({ to: '/library', replace: true });
    }
  };
  // Read state and the library badge both derive from SQLite. The open reader
  // is deliberately not refetched: its page position is newer than the action,
  // and invalidating would re-run the progress effect with the old resume page.
  const afterWrite = async () => {
    await queryClient.invalidateQueries({
      queryKey: libraryQueryKeys.all,
      refetchType: 'none',
    });
  };
  return {
    onClose: handleClose,
    onMarkRead: async (completed: boolean) => {
      if (!db || !data) return;
      const result = await setChapterCompleted(db, data.chapterId, completed);
      if (!result.ok) throw new Error(result.error.message);
      await afterWrite();
    },
    onMarkPreviousRead: async () => {
      if (!db || !data) return;
      const result = await markPreviousChaptersCompleted(db, data.chapterId);
      if (!result.ok) throw new Error(result.error.message);
      await afterWrite();
    },
    onOpenChapter,
    onPreviousChapter: previous ? () => onOpenChapter(previous) : undefined,
    onNextChapter: next ? () => onOpenChapter(next) : undefined,
  };
}
