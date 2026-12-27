import { createLazyFileRoute, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import {
  declineUnverifiedProvider,
  extensionsQueryKeys,
  fetchProviderDetail,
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
import { LocalizedProviderDetailPage } from '@/features/extensions';
import { chooseAnotherSourceSearch } from '@/features/library';
import { useProviderAffectedTitlesState } from '../queries/provider-affected-titles.js';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { actionFailureMessage } from '../lib/app-feedback.js';
import { recordDefaultShopUninstalled } from '../lib/default-catalog-shops.js';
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

function invalidateProviderLists(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
  void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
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
  const { install, recipe, key, reinstall } = useSearch({ from: '/extensions' });
  const embedded = Boolean(install || recipe || key || reinstall !== undefined);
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
  const affectedTitles = useProviderAffectedTitlesState({
    db,
    providerId,
    enabled: dbReady,
    errorFallback: t({
      id: 'extensions.detail.affectedTitlesLoadErrorTitle',
      message: 'Could not load affected titles',
    }),
    onChooseAnotherSource: ({ mangaId, providerId: sourceProviderId }) => {
      void navigate({
        to: '/migration',
        search: chooseAnotherSourceSearch({ mangaId, providerId: sourceProviderId }),
      });
    },
    onManageProviders: () => {
      void navigate({ to: '/extensions' });
    },
  });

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
  const update = useProviderUpdate(
    db,
    providerId,
    dbStatus === 'ready',
    data?.provider.installedVersion,
  );
  const unreachable = useProviderUnreachable(providerId);

  const toggleEnabledMutation = useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.error.updateProvider',
          message: 'Could not update the shop.',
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
      invalidateProviderLists(queryClient);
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
          message: 'Could not save your choice for this shop.',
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
          message: 'Could not put this shop on hold.',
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
      invalidateProviderLists(queryClient);
    },
  });

  const saveSettingsMutation = useMutation({
    meta: saveFeedback(
      t({
        id: 'extensions.error.saveSettings',
        message: 'Could not save shop settings.',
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
            message: 'Could not save shop settings.',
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
          message: 'Could not remove the shop.',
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
        await recordDefaultShopUninstalled(db, providerId);
        await flushLocalDb();
        await refreshRecipeProviderBindings(db);
      });
    },
    onSuccess: () => {
      invalidateProviderLists(queryClient);
      void navigate({ to: '/extensions' });
    },
  });

  return (
    <LocalizedProviderDetailPage
      embedded={embedded}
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
      affectedTitles={affectedTitles}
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
