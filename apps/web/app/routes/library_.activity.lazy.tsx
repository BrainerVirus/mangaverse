import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import {
  resolveReadingRecapTimeZone,
  type AppSettings,
  type ReadingRecapPeriod,
} from '@app/shared';
import { ActivityPage, fetchReadingRecap, libraryQueryKeys } from '@/features/library';
import { saveAppSettings, settingsQueryKeys, type AppSettingsPageData } from '@/features/settings';
import { LocaleScope } from '@/i18n/LocaleScope';
import { saveFeedback } from '../lib/feedback.js';
import { recapPeriodFromSearch, recapSearchFromPeriod } from '../lib/recap-route-search.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';

export const Route = createLazyFileRoute('/library_/activity')({
  component: ActivityRoute,
});

function ActivityRoute() {
  return (
    <LocaleScope>
      <LocalizedActivityRoute />
    </LocaleScope>
  );
}

function LocalizedActivityRoute() {
  const { t } = useLingui();
  const search = Route.useSearch();
  const period = recapPeriodFromSearch(search);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const dbReady = dbStatus === 'ready' && db !== null;

  const appSettingsQuery = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const settings = appSettingsQuery.data?.settings;
  const enabled = settings?.readingRecapEnabled === true;
  const timeZone = resolveReadingRecapTimeZone();

  const recapQuery = useQuery({
    queryKey: libraryQueryKeys.recap(period, timeZone),
    queryFn: () => fetchReadingRecap(db!, { period, timeZone }),
    // No stats read runs until the opt-in setting is on.
    enabled: dbReady && enabled,
    staleTime: 0,
    // The last period's numbers stay until the new ones are read, so they roll to them.
    placeholderData: keepPreviousData,
  });

  const saveMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'activity.saveError', message: 'Could not save the recap setting.' }),
    ),
    mutationFn: async (next: boolean) => {
      if (db === null || settings === undefined) {
        throw new Error('Local settings are not ready.');
      }
      const result = await saveAppSettings(db, { ...settings, readingRecapEnabled: next });
      if (!result.ok) throw result.error;
      return next;
    },
    onMutate: (next: boolean) => {
      const previous = queryClient.getQueryData<AppSettingsPageData>(settingsQueryKeys.app());
      if (previous !== undefined) {
        const optimistic: AppSettings = { ...previous.settings, readingRecapEnabled: next };
        queryClient.setQueryData<AppSettingsPageData>(settingsQueryKeys.app(), {
          settings: optimistic,
        });
      }
      return { previous };
    },
    onError: (_error, _next, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(settingsQueryKeys.app(), context.previous);
      }
    },
    onSettled: (_data, _error, next) => {
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      if (!next) {
        queryClient.removeQueries({ queryKey: libraryQueryKeys.recapAll() });
      }
    },
  });

  const setEnabled = (next: boolean) => {
    if (saveMutation.isPending) return;
    saveMutation.mutate(next);
  };

  const settingsLoading =
    dbStatus === 'loading' || (dbReady && appSettingsQuery.isPending && !appSettingsQuery.isError);
  const settingsError = dbStatus === 'error' || appSettingsQuery.isError;
  const recapStatus = !enabled
    ? 'idle'
    : recapQuery.isError
      ? 'error'
      : recapQuery.data === undefined
        ? 'loading'
        : 'ready';

  const retrySettings = () => {
    if (dbStatus === 'error') retryDb();
    else void appSettingsQuery.refetch();
  };

  const changePeriod = (next: ReadingRecapPeriod) => {
    void navigate({
      to: '/library/activity',
      search: recapSearchFromPeriod(next),
      replace: true,
      resetScroll: false,
    });
  };

  return (
    <ActivityPage
      enabled={enabled}
      settingsLoading={settingsLoading}
      settingsError={settingsError}
      onRetrySettings={retrySettings}
      onSetEnabled={setEnabled}
      toggling={saveMutation.isPending}
      period={period}
      onPeriodChange={changePeriod}
      recap={recapQuery.data}
      recapStatus={recapStatus}
      onRetryRecap={() => void recapQuery.refetch()}
      onOpenHistory={() => void navigate({ to: '/library/history' })}
      onBack={() => void navigate({ to: '/library' })}
    />
  );
}
