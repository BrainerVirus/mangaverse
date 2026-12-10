import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  OnboardingPage,
  advanceOnboardingStep,
  completeOnboarding,
  fetchOnboardingState,
  onboardingQueryKeys,
  resolveOnboardingEntryState,
  retreatOnboardingStep,
  saveOnboardingState,
  skipOnboarding,
} from '@/features/onboarding/index.js';
import {
  fetchAppSettings,
  fetchReaderSettings,
  READER_SETTINGS_MUTATION_SCOPE,
  saveAppSettings,
  settingsQueryKeys,
  writeReaderSettings,
} from '@/features/settings';
import { getDefaultReaderSettings, type AppSettings, type ReaderSettings } from '@app/shared';
import { saveThemeSettings, themeQueryKeys } from '@/features/theme';

import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { useTheme } from '../providers/theme-provider.js';
import { flushLocalDb } from '../lib/local-db.js';

export const Route = createLazyFileRoute('/onboarding')({
  component: OnboardingRoute,
});

function OnboardingRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const { settings: themeSettings, setThemeSettings, setThemeSaving } = useTheme();

  const onboardingQuery = useQuery({
    queryKey: onboardingQueryKeys.state(),
    queryFn: async () => {
      const state = await fetchOnboardingState(db!);
      return resolveOnboardingEntryState(state);
    },
    enabled: dbStatus === 'ready' && db !== null,
    // Replay must start from the persisted state, not the cache left by the run
    // that just finished; a client-side visit within the 30s stale window used to
    // reopen at the last step.
    staleTime: 0,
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
      // the mutation, like persistTheme below, makes the refetch durable.
      await flushLocalDb();
      return nextState;
    },
    onMutate: async (nextState) => {
      await queryClient.cancelQueries({ queryKey: onboardingQueryKeys.state() });
      const previous = queryClient.getQueryData(onboardingQueryKeys.state());
      queryClient.setQueryData(onboardingQueryKeys.state(), nextState);
      return { previous };
    },
    onError: (_error, _state, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(onboardingQueryKeys.state(), context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: onboardingQueryKeys.state() });
    },
  });

  const persistTheme = useMutation({
    mutationFn: async (nextTheme: typeof themeSettings) => {
      setThemeSaving(true);
      const result = await saveThemeSettings(db!, nextTheme);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      // Durability checkpoint, like the finish path: the settings row only
      // reaches the snapshot on the coalesced flush, so a reload before it
      // rehydrates the stale row and reverts the theme.
      await flushLocalDb();
    },
    onSettled: () => {
      setThemeSaving(false);
      // The write lands in the theme settings row the bridge caches; without this the
      // bridge keeps serving the pre-onboarding settings after a reload.
      void queryClient.invalidateQueries({ queryKey: themeQueryKeys.settings() });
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

  const isSaving =
    persistOnboarding.isPending ||
    persistTheme.isPending ||
    persistAppSettings.isPending ||
    persistReaderSettings.isPending;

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

  const finishOnboarding = () => {
    const current = onboardingQuery.data;
    if (current === undefined) {
      return;
    }

    updateOnboarding(completeOnboarding(current), () => {
      void navigate({ to: '/library', replace: true });
    });
  };

  return (
    <OnboardingPage
      state={onboardingQuery.data}
      themeSettings={themeSettings}
      appSettings={appSettingsQuery.data?.settings}
      readerSettings={readerSettingsQuery.data?.settings}
      isLoading={isLoading}
      isError={isError}
      isSaving={isSaving}
      onThemeChange={(next) => {
        setThemeSettings(next);
        persistTheme.mutate(next);
      }}
      onAppSettingsChange={(next) => persistAppSettings.mutate(next)}
      onReaderSettingsChange={(next) => persistReaderSettings.mutate(next)}
      onSkip={() => {
        const current = onboardingQuery.data;
        if (current === undefined) {
          return;
        }
        updateOnboarding(skipOnboarding(current), () => {
          void navigate({ to: '/library', replace: true });
        });
      }}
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
      onInstallProvider={() => {
        const current = onboardingQuery.data;
        if (current === undefined) {
          return;
        }
        updateOnboarding(completeOnboarding(current), () => {
          void navigate({ to: '/extensions', search: { install: true } });
        });
      }}
      onFinish={finishOnboarding}
    />
  );
}
