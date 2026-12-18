import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { useMemo } from 'react';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import {
  dismissReleaseEvent,
  libraryQueryKeys,
  markReleaseEventsRead,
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

function LocalizedUpdatesRoute() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const dbReady = dbStatus === 'ready' && db !== null;

  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const providerInfo = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });
  const sourceLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const provider of providerInfo.data ?? []) labels[provider.id] = provider.name;
    return labels;
  }, [providerInfo.data]);
  const savedReport = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: dbReady,
  });
  const eventsQuery = useQuery({
    ...activeReleaseEventsQueryOptions(db!),
    enabled: dbReady,
  });
  const updateCheck = useLibraryUpdateCheck({
    db: dbReady ? db : null,
    queryClient,
    explicitContent: appSettings.data?.settings.explicitContent ?? false,
  });

  const markSeen = useMutation({
    meta: saveFeedback(
      t({ id: 'releaseRadar.markReadError', message: 'Could not mark updates as read.' }),
    ),
    mutationFn: async (input: { readonly eventIds?: readonly string[] }) => {
      if (db === null) throw new Error('Local database is not ready.');
      await markReleaseEventsRead(db, input);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: libraryQueryKeys.releaseEventsAll() }),
  });
  const dismiss = useMutation({
    meta: saveFeedback(
      t({ id: 'releaseRadar.dismissError', message: 'Could not dismiss this update.' }),
    ),
    mutationFn: async (eventId: string) => {
      if (db === null) throw new Error('Local database is not ready.');
      await dismissReleaseEvent(db, eventId);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: libraryQueryKeys.releaseEventsAll() }),
  });

  const openChapter = (event: ReleaseEventListItem) => {
    if (event.seenAt === undefined) markSeen.mutate({ eventIds: [event.id] });
    void navigate({
      to: '/reader/$chapterId',
      params: { chapterId: event.chapterId },
      state: (previous) => ({ ...previous, ...readerSessionState }),
    });
  };

  const retry = () => {
    if (dbStatus === 'error') retryDb();
    else {
      void eventsQuery.refetch();
      void savedReport.refetch();
    }
  };

  const loading =
    dbStatus === 'loading' ||
    (dbReady && eventsQuery.isPending && !eventsQuery.isError && !savedReport.isError);
  const error = dbStatus === 'error' || eventsQuery.isError || savedReport.isError;
  const status = loading ? 'loading' : error ? 'error' : 'ready';
  const events = eventsQuery.data ?? [];
  const unseenCount = events.filter((event) => event.seenAt === undefined).length;

  return (
    <UpdatesPage
      status={status}
      events={events}
      unseenCount={unseenCount}
      providerLabels={sourceLabels}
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
    />
  );
}
