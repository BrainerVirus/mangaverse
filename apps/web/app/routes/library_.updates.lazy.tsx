import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { useMemo } from 'react';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import { contentSelectionLanguages } from '@app/shared';
import {
  chooseAnotherSourceSearch,
  dismissReleaseEvent,
  libraryQueryKeys,
  markReleaseEventsRead,
  providerHasAlternateSource,
  UpdatesPage,
  type ReleaseEventListItem,
} from '@/features/library';
import { LocaleScope } from '@/i18n/LocaleScope';
import { saveFeedback } from '../lib/feedback.js';
import { useLibraryUpdateCheck } from '../lib/library-update-check.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';
import { libraryUpdateReportQueryOptions } from '../queries/library-query-options.js';
import { activeReleaseEventsQueryOptions } from '../queries/release-events-query-options.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';

export const Route = createLazyFileRoute('/library_/updates')({
  component: UpdatesRoute,
});

function UpdatesRoute() {
  return (
    <LocaleScope>
      <LocalizedUpdatesRoute />
    </LocaleScope>
  );
}

function useUpdatesRouteQueries(db: LocalDatabase | null, dbReady: boolean) {
  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const providerInfo = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });
  const labels = useMemo(() => {
    const next: Record<string, string> = {};
    for (const provider of providerInfo.data ?? []) next[provider.id] = provider.name;
    return next;
  }, [providerInfo.data]);
  const savedReport = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: dbReady,
  });
  const eventsQuery = useQuery({
    ...activeReleaseEventsQueryOptions(db!),
    enabled: dbReady,
  });
  return {
    appSettings,
    labels,
    providers: providerInfo.data ?? [],
    savedReport,
    eventsQuery,
  };
}

type LocalDatabase = ReturnType<typeof useLocalDb>;

function updatesRouteStatus(input: {
  readonly dbStatus: ReturnType<typeof useLocalDbStatus>;
  readonly dbReady: boolean;
  readonly eventsQuery: ReturnType<typeof useUpdatesRouteQueries>['eventsQuery'];
  readonly savedReport: ReturnType<typeof useUpdatesRouteQueries>['savedReport'];
}): 'loading' | 'error' | 'ready' {
  const { dbStatus, dbReady, eventsQuery, savedReport } = input;
  if (dbStatus === 'loading') return 'loading';
  if (dbStatus === 'error' || eventsQuery.isError || savedReport.isError) return 'error';
  if (dbReady && eventsQuery.isPending) return 'loading';
  return 'ready';
}

function useUpdatesRouteMutations(
  db: LocalDatabase | null,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  const { t } = useLingui();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: libraryQueryKeys.releaseEventsAll() });
  const markSeen = useMutation({
    meta: saveFeedback(
      t({ id: 'releaseRadar.markReadError', message: 'Could not mark updates as read.' }),
    ),
    mutationFn: async (input: { readonly eventIds?: readonly string[] }) => {
      if (db === null) throw new Error('Local database is not ready.');
      await markReleaseEventsRead(db, input);
    },
    onSettled: invalidate,
  });
  const dismiss = useMutation({
    meta: saveFeedback(
      t({ id: 'releaseRadar.dismissError', message: 'Could not dismiss this update.' }),
    ),
    mutationFn: async (eventId: string) => {
      if (db === null) throw new Error('Local database is not ready.');
      await dismissReleaseEvent(db, eventId);
    },
    onSettled: invalidate,
  });
  return { markSeen, dismiss };
}

function LocalizedUpdatesRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const dbReady = dbStatus === 'ready' && db !== null;
  const { appSettings, labels, providers, savedReport, eventsQuery } = useUpdatesRouteQueries(
    db,
    dbReady,
  );
  const updateCheck = useLibraryUpdateCheck({
    db: dbReady ? db : null,
    queryClient,
    explicitContent: appSettings.data?.settings.explicitContent ?? false,
  });
  const { markSeen, dismiss } = useUpdatesRouteMutations(db, queryClient);

  const openChapter = (event: ReleaseEventListItem) => {
    if (event.seenAt === undefined) markSeen.mutate({ eventIds: [event.id] });
    void navigate({
      to: '/reader/$chapterId',
      params: { chapterId: event.chapterId },
      state: (previous) => ({ ...previous, ...readerSessionState }),
    });
  };

  const retry = () => {
    if (dbStatus === 'error') {
      retryDb();
      return;
    }
    void eventsQuery.refetch();
    void savedReport.refetch();
  };

  const events = eventsQuery.data ?? [];
  return (
    <UpdatesPage
      status={updatesRouteStatus({ dbStatus, dbReady, eventsQuery, savedReport })}
      events={events}
      unseenCount={events.filter((event) => event.seenAt === undefined).length}
      providerLabels={labels}
      preferredLanguages={
        appSettings.data === undefined
          ? undefined
          : contentSelectionLanguages(appSettings.data.settings.contentLanguages)
      }
      busy={markSeen.isPending || dismiss.isPending}
      updates={{
        status: updateCheck.running ? 'running' : 'idle',
        report: updateCheck.report ?? savedReport.data ?? undefined,
        onCheck: () => void updateCheck.check(),
        onCancel: updateCheck.cancel,
        onRetry: (entryIds) => void updateCheck.retry(entryIds),
        onClearReport: () => void updateCheck.clearReport(),
      }}
      onOpenChapter={openChapter}
      onDismiss={(event) => dismiss.mutateAsync(event.id)}
      onMarkAllRead={() => markSeen.mutateAsync({})}
      onBack={() => void navigate({ to: '/library' })}
      onRetry={retry}
      onChooseAnotherSource={(item) => {
        if (item.providerId === undefined) return;
        void navigate({
          to: '/migration',
          search: chooseAnotherSourceSearch({
            mangaId: String(item.mangaId),
            providerId: String(item.providerId),
          }),
        });
      }}
      canChooseAnotherSource={(providerId) =>
        providerHasAlternateSource(
          providers,
          providerId === undefined ? undefined : String(providerId),
        )
      }
      onManageProviders={() => void navigate({ to: '/extensions' })}
    />
  );
}
