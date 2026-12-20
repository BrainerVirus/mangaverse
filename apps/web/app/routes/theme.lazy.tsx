import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import {
  createCustomThemeId,
  deleteThemeDefinition,
  getBuiltInThemeDefinition,
  saveThemeDefinition,
  themeCopyName,
  themePresetName,
  themeQueryKeys,
} from '@/features/theme';
import { ThemeCustomizationPage } from '../features/theme/components/ThemeCustomizationPage.js';
import type { ThemeDefinition } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';

import { failureMessage } from '../lib/app-feedback.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';
import { useTheme } from '../providers/theme-provider.js';
import { themeSettingsAfterDelete } from '../components/theme/theme-selection.js';

export const Route = createLazyFileRoute('/theme')({
  component: ThemeRoute,
});

function ThemeRoute() {
  return (
    <LocaleScope>
      <LocalizedThemeRoute />
    </LocaleScope>
  );
}

function LocalizedThemeRoute() {
  const { i18n } = useLingui();
  const dbStatus = useLocalDbStatus();
  const db = useLocalDb();
  const retryLocalDb = useLocalDbRetry();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const {
    settings,
    setThemeSettings,
    isSaving,
    customThemes,
    isLoadingCustomThemes,
    isCustomThemesError,
    themeNotice,
    hydrateThemeDefinitions,
  } = useTheme();

  const duplicateMutation = useMutation({
    mutationFn: async (presetId: string): Promise<ThemeDefinition> => {
      if (db === null) {
        throw new Error('The local database is unavailable.');
      }
      const base = getBuiltInThemeDefinition(presetId);
      const name = themePresetName(presetId, i18n, base.name);
      const result = await saveThemeDefinition(db, {
        ...base,
        id: createCustomThemeId(globalThis.crypto.randomUUID()),
        name: themeCopyName(name, i18n),
        basedOn: presetId,
      });
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.value;
    },
    onSuccess: async (saved) => {
      // Keep the applied definition in sync before the selection moves, so the new
      // custom theme never flashes the missing-theme fallback during the refetch.
      hydrateThemeDefinitions([...customThemes.filter((theme) => theme.id !== saved.id), saved]);
      setThemeSettings({ ...settings, themeId: saved.id });
      await queryClient.invalidateQueries({ queryKey: themeQueryKeys.definitions() });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (themeId: string): Promise<string> => {
      if (db === null) {
        throw new Error('The local database is unavailable.');
      }
      const result = await deleteThemeDefinition(db, themeId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return themeId;
    },
    onSuccess: async (themeId) => {
      setThemeSettings(themeSettingsAfterDelete(settings, themeId));
      await queryClient.invalidateQueries({ queryKey: themeQueryKeys.definitions() });
    },
  });

  const failedAction = duplicateMutation.error ?? deleteMutation.error;
  const actionError =
    failedAction === null ? null : failureMessage(failedAction, 'Could not update this theme.');

  return (
    <ThemeCustomizationPage
      settings={settings}
      isLoading={dbStatus === 'loading'}
      isError={dbStatus === 'error'}
      onRetryLoad={() => {
        if (dbStatus === 'error') retryLocalDb();
        else void queryClient.invalidateQueries({ queryKey: themeQueryKeys.settings() });
      }}
      isSaving={isSaving || duplicateMutation.isPending}
      customThemes={customThemes}
      areCustomThemesLoading={isLoadingCustomThemes}
      areCustomThemesError={isCustomThemesError}
      isDeletingCustomTheme={deleteMutation.isPending}
      themeNotice={themeNotice}
      actionError={actionError}
      onChange={setThemeSettings}
      onDuplicatePreset={(presetId) => duplicateMutation.mutate(presetId)}
      onEditCustomTheme={(themeId) => {
        if (settings.themeId !== themeId) {
          setThemeSettings({ ...settings, themeId });
        }
        void navigate({ to: '/advanced/theme' });
      }}
      onDeleteCustomTheme={(themeId) => deleteMutation.mutate(themeId)}
      onRetryCustomThemes={() => {
        void queryClient.invalidateQueries({ queryKey: themeQueryKeys.definitions() });
      }}
    />
  );
}
