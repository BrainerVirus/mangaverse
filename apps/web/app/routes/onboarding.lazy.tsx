import { createLazyFileRoute, Navigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStateReducer } from '@app/design-system';
import {
  OnboardingPage,
  advanceOnboardingStep,
  completeOnboarding,
  fetchOnboardingState,
  goToOnboardingStep,
  isOnboardingFinished,
  onboardingQueryKeys,
  resolveOnboardingEntryState,
  retreatOnboardingStep,
  saveOnboardingState,
  type OnboardingState,
  type OnboardingStepId,
} from '@/features/onboarding/index.js';
import {
  fetchAppSettings,
  fetchReaderSettings,
  READER_SETTINGS_MUTATION_SCOPE,
  saveAppSettings,
  settingsQueryKeys,
  writeReaderSettings,
} from '@/features/settings';
import { getAppSettings, seedContentLanguages } from '@/data/settings-repository';
import { defaultContentLanguage } from '@/i18n/locale.js';
import { getDefaultReaderSettings, type AppSettings, type ReaderSettings } from '@app/shared';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import { LocalizedRecipeInstallDialog } from '@/features/extensions';
import { LocaleScope } from '@/i18n/LocaleScope';

import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { useTheme } from '../providers/theme-provider.js';
import { flushLocalDb } from '../lib/local-db.js';
import { readSyncConfig } from '../features/sync/config.js';
import { runSyncNow } from '../features/sync/actions.js';
import { invalidateProviderContentQueries } from '../lib/provider-content-invalidation.js';
import { useRecipeInstall } from '../lib/use-recipe-install.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';

export const Route = createLazyFileRoute('/onboarding')({
  component: OnboardingRoute,
});

// react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- ruling: onboarding-route-controller (ledger mxttceiv-39344620f6bc): the route owns the onboarding row query, settings queries, recipe dialog hook, durable mutations and the render-time Navigate target.
function OnboardingRoute() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const { settings: themeSettings, setThemeSettings } = useTheme();
  const isDesktop = hasDesktopBridge();
  const [leaving, setLeaving] = useStateReducer((_previous: boolean, next: boolean) => next, false);
  const [finishTarget, setFinishTarget] = useStateReducer(
    (_previous: '/library' | '/discover' | null, next: '/library' | '/discover' | null) => next,
    null as '/library' | '/discover' | null,
  );
  const [recipeOpen, setRecipeOpen] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );

  const onboardingQuery = useQuery({
    queryKey: onboardingQueryKeys.state(),
    queryFn: async () => {
      const state = resolveOnboardingEntryState(await fetchOnboardingState(db!));
      if (!isOnboardingFinished(state)) {
        // A new profile reads in the app's language until it chooses otherwise (#896).
        const { locale } = await getAppSettings(db!);
        await seedContentLanguages(db!, [defaultContentLanguage(locale, navigator.languages)]);
        await queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      }
      return state;
    },
    enabled: dbStatus === 'ready' && db !== null,
    staleTime: Infinity,
    refetchOnMount: 'always',
  });

  const appSettingsQuery = useQuery({
    queryKey: settingsQueryKeys.app(),
    queryFn: () => fetchAppSettings(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const readerSettingsQuery = useQuery({
    queryKey: settingsQueryKeys.reader(),
    queryFn: () => fetchReaderSettings(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const installedSourcesQuery = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbStatus === 'ready' && db !== null,
    retry: false,
  });

  const recipe = useRecipeInstall(db, queryClient, () => setRecipeOpen(false));

  const persistOnboarding = useMutation({
    mutationFn: async (nextState: Parameters<typeof saveOnboardingState>[1]) => {
      const result = await saveOnboardingState(db!, nextState);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      // Durability checkpoint before settle: onSettled invalidates the state
      // query, and a refetch that reads before the snapshot lands sees the
      // pre-skip row — the gate then bounces a just-finished user back into
      // setup (observed on the WebKit fallback under load). Flushing inside
      // the mutation makes the refetch durable.
      await flushLocalDb();
      return nextState;
    },
    onMutate: async (nextState) => {
      await queryClient.cancelQueries({ queryKey: onboardingQueryKeys.all });
      const previous = queryClient.getQueryData<OnboardingState>(onboardingQueryKeys.state());
      queryClient.setQueryData(onboardingQueryKeys.state(), nextState);
      return { previous };
    },
    onSuccess: (savedState) => {
      // The row is durable (flushed above), so the gate's copy is set to it directly.
      queryClient.setQueryData(onboardingQueryKeys.state(), savedState);
      if (isOnboardingFinished(savedState)) {
        const syncConfig = readSyncConfig();
        // Push the completion field in the background; offline leaves it in the outbox.
        if (syncConfig !== null && db !== null) {
          void runSyncNow(db, syncConfig).catch(() => undefined);
        }
      }
    },
    onError: (_error, _state, context) => {
      setLeaving(false);
      setFinishTarget(null);
      if (context?.previous !== undefined) {
        queryClient.setQueryData(onboardingQueryKeys.state(), context.previous);
      }
      void queryClient.invalidateQueries({ queryKey: onboardingQueryKeys.all });
    },
  });

  const persistAppSettings = useMutation({
    mutationFn: async (nextSettings: AppSettings) => {
      const result = await saveAppSettings(db!, nextSettings);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onMutate: async (nextSettings) => {
      await queryClient.cancelQueries({ queryKey: settingsQueryKeys.app() });
      const previous = queryClient.getQueryData<{ settings: AppSettings }>(settingsQueryKeys.app());
      queryClient.setQueryData(settingsQueryKeys.app(), { settings: nextSettings });
      return { previous };
    },
    onError: (_error, _settings, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(settingsQueryKeys.app(), context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      invalidateProviderContentQueries(queryClient);
    },
  });

  const persistReaderSettings = useMutation({
    scope: { id: READER_SETTINGS_MUTATION_SCOPE },
    mutationFn: async (patch: Partial<ReaderSettings>) => {
      await writeReaderSettings(db!, { scope: 'global', patch });
    },
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: settingsQueryKeys.reader() });
      const previous = queryClient.getQueryData<{ settings: ReaderSettings }>(
        settingsQueryKeys.reader(),
      );
      queryClient.setQueryData(settingsQueryKeys.reader(), {
        settings: { ...(previous?.settings ?? getDefaultReaderSettings()), ...patch },
      });
      return { previous };
    },
    onError: (_error, _settings, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(settingsQueryKeys.reader(), context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.reader() });
    },
  });

  // Only the onboarding row's own save gates the wizard controls; theme edits apply
  // live through the settings bridge and never disable the page.
  const isSaving = persistOnboarding.isPending;

  const isLoading =
    dbStatus === 'loading' ||
    onboardingQuery.isLoading ||
    appSettingsQuery.isLoading ||
    readerSettingsQuery.isLoading;

  const isError =
    dbStatus === 'error' ||
    onboardingQuery.isError ||
    appSettingsQuery.isError ||
    readerSettingsQuery.isError;

  const finished = onboardingQuery.data !== undefined && isOnboardingFinished(onboardingQuery.data);

  const updateOnboarding = (
    nextState: Parameters<typeof saveOnboardingState>[1],
    onSaved?: () => void,
  ) => {
    // The mutation flushes before settling (see persistOnboarding), so by
    // onSuccess the row is durable and navigation cannot be undone by a
    // stale refetch reading the pre-save snapshot.
    persistOnboarding.mutate(nextState, {
      onSuccess: () => {
        onSaved?.();
      },
    });
  };

  const finishOnboarding = (target: '/library' | '/discover') => {
    const current = onboardingQuery.data;
    if (current === undefined) {
      return;
    }
    setFinishTarget(target);
    setLeaving(true);
    // Redirect happens render-time once the durable write settles (Navigate below).
    updateOnboarding(completeOnboarding(current), () => {
      setLeaving(false);
    });
  };

  // There is no replay: a finished profile visiting /onboarding goes straight to the
  // library with replace, and a finish/skip goes to the target it chose. While a
  // leave write is settling the optimistic finished row shows the neutral placeholder
  // instead of navigating before the flush is durable.
  if (finished) {
    if (leaving) {
      return <div data-onboarding-redirect="" className="min-h-full" />;
    }
    return <Navigate to={finishTarget ?? '/library'} replace />;
  }

  return (
    <LocaleScope>
      <OnboardingPage
        state={onboardingQuery.data}
        themeSettings={themeSettings}
        appSettings={appSettingsQuery.data?.settings}
        readerSettings={readerSettingsQuery.data?.settings}
        installedSources={installedSourcesQuery.data ?? []}
        isLoading={isLoading}
        isError={isError}
        isSaving={isSaving}
        isDesktop={isDesktop}
        onThemeChange={(next) => {
          // The theme settings bridge persists the change once; no second write here.
          setThemeSettings(next);
        }}
        onAppSettingsChange={(next) => persistAppSettings.mutate(next)}
        onReaderSettingsChange={(next) => persistReaderSettings.mutate(next)}
        onBack={() => {
          const current = onboardingQuery.data;
          if (current === undefined) {
            return;
          }
          updateOnboarding(retreatOnboardingStep(current));
        }}
        onNext={() => {
          const current = onboardingQuery.data;
          if (current === undefined) {
            return;
          }
          updateOnboarding(advanceOnboardingStep(current));
        }}
        onAddSource={() => {
          recipe.reset();
          setRecipeOpen(true);
        }}
        onEditStep={(step: OnboardingStepId) => {
          const current = onboardingQuery.data;
          if (current === undefined) {
            return;
          }
          updateOnboarding(goToOnboardingStep(current, step));
        }}
        onFinish={finishOnboarding}
      />
      {isDesktop ? (
        <LocalizedRecipeInstallDialog
          open={recipeOpen}
          onOpenChange={(open) => {
            setRecipeOpen(open);
            if (!open) recipe.reset();
          }}
          review={recipe.review}
          ready={recipe.ready}
          isLoading={recipe.isLoading}
          errorMessage={recipe.error}
          onTrustKey={(key) => {
            recipe.trustKey(key);
          }}
          trustedKey={recipe.trustedKey}
          onReviewText={recipe.prepareText}
          onReviewUrl={recipe.prepareUrl}
          onReviewFile={recipe.prepareFile}
          onConfirm={recipe.confirm}
          onCancel={() => {
            recipe.reset();
            setRecipeOpen(false);
          }}
        />
      ) : null}
    </LocaleScope>
  );
}
