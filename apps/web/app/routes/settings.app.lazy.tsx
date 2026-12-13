import { useRef } from 'react';
import { createLazyFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCoverCacheUsage } from '@app/cache';
import type { PlatformDnsState } from '@app/platform';
import { validateAppSettings, type AppSettings } from '@app/shared';
import { searchQueryKeys } from '@/features/search';
import { SyncSettingsSection } from '@/features/sync';
import {
  AppSettingsPage,
  applyDesktopDns,
  APP_SETTINGS_MUTATION_SCOPE,
  desktopDns,
  DNS_STATE_KEY,
  fetchAppSettings,
  saveAppSettings,
  settingsQueryKeys,
} from '@/features/settings';
import { saveFeedback } from '../lib/feedback.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { useCoalescedSettingsWrite } from '../lib/use-coalesced-settings-write.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/settings/app')({
  component: SettingsAppRoute,
});

type AppSettingsEdit = {
  settings: AppSettings;
  field: 'cache' | 'dns' | undefined;
};

/** Toggle/select commits share one write; cache and DNS rows report their own field state. */
function toggleSaveState(mutation: {
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
  variables: AppSettingsEdit | undefined;
}): 'saving' | 'error' | 'saved' | 'idle' {
  const field = mutation.variables?.field;
  if (field === 'cache' || field === 'dns') return 'idle';
  if (mutation.isPending) return 'saving';
  if (mutation.isError) return 'error';
  return mutation.isSuccess ? 'saved' : 'idle';
}

function SettingsAppRoute() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryLocalDb = useLocalDbRetry();
  const latestEdit = useRef<AppSettingsEdit | null>(null);

  const { data, isLoading, isError } = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const cacheUsageQuery = useQuery({
    queryKey: ['cache', 'usage'],
    queryFn: () => getCoverCacheUsage(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });
  const { data: dnsState } = useQuery<PlatformDnsState>({
    queryKey: DNS_STATE_KEY,
    enabled: false,
  });

  const saveMutation = useMutation({
    meta: saveFeedback('Could not save settings.'),
    scope: APP_SETTINGS_MUTATION_SCOPE,
    mutationFn: async ({ settings, field }: AppSettingsEdit) => {
      const write = async () => {
        if (field === 'dns' || desktopDns() === undefined) return saveAppSettings(db!, settings);
        // A trial in Search or Discover can land while an ordinary App setting
        // write waits in the coalescer. That edit must not undo the DNS choice.
        const {
          settings: { dnsResolver, dnsCustomUrl },
        } = await fetchAppSettings(db!);
        return saveAppSettings(db!, { ...settings, dnsResolver, dnsCustomUrl });
      };
      const result = await write().catch((cause: unknown) => {
        const error = new Error('Local settings storage failed.', { cause });
        if (field === 'cache') error.name = 'CacheLimitSaveError';
        throw error;
      });
      if (!result.ok) {
        const error = new Error(result.error.message);
        if (field === 'cache') error.name = 'CacheLimitSaveError';
        throw error;
      }
      if (field === 'dns') await applyDesktopDns(settings);
    },
    onSettled: (_data, _error, nextSettings) => {
      // A newer edit is already queued and owns the cache; refetching now would
      // briefly clobber it with the value that just landed.
      if (latestEdit.current !== nextSettings) return;
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
    },
  });

  const settingsWriter = useCoalescedSettingsWrite(saveMutation.mutate);
  const handleChange = (next: AppSettings, field?: 'cache' | 'dns') => {
    if (!validateAppSettings(next).ok) return;
    const edit = { settings: next, field };
    latestEdit.current = edit;
    // Keep the controls responsive on every edit; only the write is coalesced.
    queryClient.setQueryData(settingsQueryKeys.app(), { settings: next });
    settingsWriter.schedule(edit);
  };

  return (
    <AppSettingsPage
      settings={data?.settings}
      isLoading={dbStatus === 'loading' || isLoading}
      isError={dbStatus === 'error' || isError}
      onRetryLoad={() => {
        if (dbStatus === 'error') retryLocalDb();
        else void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      }}
      {...(cacheUsageQuery.data !== undefined
        ? { cacheUsageBytes: cacheUsageQuery.data.totalBytes }
        : {})}
      onChange={handleChange}
      onInteractionEnd={() => settingsWriter.flush()}
      cacheSaveError={saveMutation.error?.name === 'CacheLimitSaveError'}
      saveState={toggleSaveState(saveMutation)}
      onRetrySave={() => {
        if (latestEdit.current !== null) saveMutation.mutate(latestEdit.current);
      }}
      dnsSaveError={saveMutation.isError && saveMutation.variables?.field === 'dns'}
      onRetryCacheSave={(settings) => {
        const edit = { settings, field: 'cache' as const };
        latestEdit.current = edit;
        saveMutation.mutate(edit);
      }}
      dnsEnabled={desktopDns() !== undefined}
      dnsState={dnsState}
      dnsSaving={saveMutation.isPending && saveMutation.variables.field === 'dns'}
      syncSection={<SyncSettingsSection db={db} dbReady={dbStatus === 'ready'} />}
    />
  );
}
