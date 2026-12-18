import { createLazyFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import {
  declineUnverifiedProvider,
  extensionsQueryKeys,
  fetchProviderDetail,
  fetchProviderUiInfo,
  holdUnverifiedProvider,
  removeProvider,
  setProviderEnabled,
  updateProviderSettings,
  type ProviderDetailData,
} from '@app/extensions';
import type { ProviderSettingsValues } from '@app/shared';
import { getDefaultAppSettings, hasProviderCapability } from '@app/shared';
import { useState } from 'react';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  affectedTitlesForProvider,
  fetchProviderAffectedTitles,
  LocalizedProviderDetailPage,
} from '@/features/extensions';
import { chooseAnotherSourceSearch, providerHasAlternateSource } from '@/features/library';
import { libraryUpdateReportQueryOptions } from '../queries/library-query-options.js';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { searchQueryKeys } from '@/features/search';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { actionFailureMessage } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { flushLocalDb } from '../lib/local-db.js';
import { invalidateProviderContentQueries } from '../lib/provider-content-invalidation.js';
import {
  revokeProviderNetworkAccess,
  syncProviderNetworkAllowlist,
} from '../lib/provider-allowlist-sync.js';
import { getProviderBinding, refreshRecipeProviderBindings } from '../lib/provider-registry.js';
import { goBackIfMarked } from '../lib/navigation-history.js';
import {
  useProviderActivity,
  useProviderHealth,
  useProviderUpdate,
} from '../lib/provider-operations.js';
import { useProviderUnreachable } from '../lib/provider-reachability.js';

function canProbeNetwork(data: ProviderDetailData | null | undefined): boolean {
  if (data === null || data === undefined) return false;
  return (
    hasProviderCapability(data.provider.manifest, 'discovery.search') &&
    getProviderBinding(String(data.provider.id))?.createProvider().search !== undefined
  );
}

export const Route = createLazyFileRoute('/extensions/$providerId')({
  component: ProviderDetailRoute,
});

function ProviderDetailRoute() {
  return (
    <LocaleScope>
      <ProviderDetailRouteContent />
    </LocaleScope>
  );
}

function ProviderDetailRouteContent() {
  const { t } = useLingui();
  const { providerId } = Route.useParams();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const dbReady = dbStatus === 'ready' && db !== null;
  const { data, isLoading, isError } = useQuery({
    queryKey: extensionsQueryKeys.detail(providerId),
    queryFn: () => fetchProviderDetail(db!, providerId),
    enabled: dbReady,
  });
  const reportQuery = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: dbReady,
  });
  const providerInfoQuery = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });
  const affectedTitlesQuery = useQuery({
    queryKey: [...extensionsQueryKeys.all, 'affected-titles', providerId] as const,
    queryFn: () => fetchProviderAffectedTitles(db!, providerId),
    enabled: dbReady,
  });
  const affectedSummary = affectedTitlesForProvider(
    affectedTitlesQuery.data ?? [],
    reportQuery.data,
    providerId,
  );

  function retryDetail() {
    void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.detail(providerId) });
  }

  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });
  const activity = useProviderActivity(db, providerId, dbStatus === 'ready');
  const health = useProviderHealth(db, providerId, {
    enabled: dbStatus === 'ready',
    manifest: data?.provider.manifest,
    canRunNetworkCheck: canProbeNetwork(data),
    lastCheckedAt: activity.lastHealthCheckAt,
    explicitContent: appSettings.data?.settings.explicitContent ?? false,
  });
  const update = useProviderUpdate(db, providerId, dbStatus === 'ready');
  const unreachable = useProviderUnreachable(providerId);

  const toggleEnabledMutation = useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.error.updateProvider',
          message: 'Could not update the provider.',
        }),
      },
    },
    mutationFn: async (enabled: boolean) => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const commit = async () => {
        const result = await setProviderEnabled(db, providerId, enabled);
        if (!result.ok) {
          throw result.error;
        }
        // Durability point, mirroring the list route: a lost disable silently
        // resumes remote provider calls after a quick reload.
        await flushLocalDb();
      };
      if (enabled) {
        await commit();
        // Main grants access only from a snapshot; a failed one fails the enable.
        await syncProviderNetworkAllowlist(db);
      } else {
        // Main loses access before the disable commits, or the disable fails.
        await revokeProviderNetworkAccess(providerId, commit);
      }
      // The id lookups gate on the recipe binding's enabled state; refresh it now.
      await refreshRecipeProviderBindings(db);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    },
  });

  // S15 cutover: keep an unverified provider as it is (an explicit recorded
  // choice, not a delete). It trusts nothing and changes no network access.
  const declineMutation = useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.trust.declineFailed',
          message: 'Could not save your choice for this provider.',
        }),
      },
    },
    mutationFn: async () => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await declineUnverifiedProvider(db, providerId);
      if (!result.ok) {
        throw result.error;
      }
      await flushLocalDb();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
  });

  // S15 cutover hold: main loses access before the hold commits (as a disable
  // does), so no call can start in between; the S14b partition is cleared.
  const holdMutation = useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.trust.holdFailed',
          message: 'Could not put this provider on hold.',
        }),
      },
    },
    mutationFn: async () => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      await revokeProviderNetworkAccess(providerId, async () => {
        const result = await holdUnverifiedProvider(db, providerId);
        if (!result.ok) {
          throw result.error;
        }
        await flushLocalDb();
      });
      await refreshRecipeProviderBindings(db);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    },
  });

  const saveSettingsMutation = useMutation({
    meta: saveFeedback(
      t({
        id: 'extensions.error.saveSettings',
        message: 'Could not save provider settings.',
      }),
      t({ id: 'extensions.settings.saved', message: 'Settings saved' }),
    ),
    mutationFn: async (settings: ProviderSettingsValues) => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await updateProviderSettings(db, providerId, settings);
      if (!result.ok) {
        throw result.error;
      }
      // Durability point: settings must survive a reload and apply to the next
      // provider call instead of waiting for the coalesced flush window.
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      setSettingsError(null);
      // Provider settings feed provider call scopes, search, discover, detail
      // related/hydration and migration target search; invalidate those while
      // leaving unrelated local queries and stored downloads untouched.
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      invalidateProviderContentQueries(queryClient);
    },
    onError: (error) => {
      setSettingsError(
        actionFailureMessage(
          error,
          t({
            id: 'extensions.error.saveSettings',
            message: 'Could not save provider settings.',
          }),
        ),
      );
    },
  });

  const removeMutation = useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.error.removeProvider',
          message: 'Could not remove the provider.',
        }),
      },
    },
    mutationFn: async () => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      await revokeProviderNetworkAccess(providerId, async () => {
        const result = await removeProvider(db, providerId);
        if (!result.ok) {
          throw result.error;
        }
        await flushLocalDb();
        await refreshRecipeProviderBindings(db);
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void navigate({ to: '/extensions' });
    },
  });

  return (
    <LocalizedProviderDetailPage
      embedded
      providerId={providerId}
      data={data}
      isLoading={dbStatus === 'loading' || isLoading}
      isError={dbStatus === 'error' || isError}
      onRetryLoad={retryDetail}
      isUpdating={toggleEnabledMutation.isPending || removeMutation.isPending}
      isSavingSettings={saveSettingsMutation.isPending}
      settingsSaved={saveSettingsMutation.isSuccess && settingsError === null}
      settingsError={settingsError}
      appContentSelection={
        appSettings.data?.settings.contentLanguages ?? getDefaultAppSettings().contentLanguages
      }
      renderContentNoMatch={({ label, available, onUseAvailable }) => (
        <ContentSelectionNoMatchAlert
          testId="provider-content-no-match"
          context="provider"
          sources={[{ label, available }]}
          onUseAvailable={onUseAvailable}
        />
      )}
      activity={activity.state}
      health={health.state}
      update={update.state}
      affectedTitles={{
        titles: affectedSummary.titles,
        isLoading: affectedTitlesQuery.isLoading,
        error: affectedTitlesQuery.isError
          ? actionFailureMessage(
              affectedTitlesQuery.error,
              t({
                id: 'extensions.detail.affectedTitlesLoadErrorTitle',
                message: 'Could not load affected titles',
              }),
            )
          : null,
        hasRecentFailures: affectedSummary.hasRecentFailures,
        canChooseAnotherSource: providerHasAlternateSource(
          providerInfoQuery.data ?? [],
          providerId,
        ),
        onChooseAnotherSource: (title) => {
          void navigate({
            to: '/migration',
            search: chooseAnotherSourceSearch({ mangaId: title.mangaId, providerId }),
          });
        },
        onManageProviders: () => {
          void navigate({ to: '/extensions' });
        },
        onRetry: () => {
          void affectedTitlesQuery.refetch();
        },
      }}
      unreachableCause={unreachable?.cause}
      onBack={() => {
        if (!goBackIfMarked(router.history, 'extensions'))
          void navigate({ to: '/extensions', replace: true });
      }}
      onToggleEnabled={(enabled) => {
        toggleEnabledMutation.mutate(enabled);
      }}
      onSaveSettings={(settings) => {
        saveSettingsMutation.mutate(settings);
      }}
      onRemove={() => {
        removeMutation.mutate();
      }}
      trustActions={{
        isBusy: declineMutation.isPending || holdMutation.isPending,
        onReinstall: () => {
          void navigate({
            to: '/extensions/$providerId',
            params: { providerId },
            search: { recipe: true, reinstall: providerId },
          });
        },
        onDecline: () => {
          declineMutation.mutate();
        },
        onHold: () => {
          holdMutation.mutate();
        },
      }}
    />
  );
}
