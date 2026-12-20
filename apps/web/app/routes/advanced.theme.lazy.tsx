import { useState } from 'react';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createCustomThemeId,
  deleteThemeDefinition,
  saveThemeDefinition,
  themeQueryKeys,
  validateThemeDefinition,
  type ThemeValidationIssue,
} from '@/features/theme';
import {
  ThemeEditorLoading,
  ThemeEditorPage,
  type ThemeEditorError,
} from '../features/theme/components/ThemeEditorPage.js';
import { PageContainer } from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ThemeDefinition, ThemeSettings } from '@app/shared';

import { getBuiltInThemeDefinition, themeCopyName, themePresetName } from '@/features/theme';
import { createThemeEditorDraft } from '../components/theme/theme-editor-draft.js';
import { themeSettingsAfterDelete } from '../components/theme/theme-selection.js';
import { failureMessage } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { useTheme } from '../providers/theme-provider.js';

export const Route = createLazyFileRoute('/advanced/theme')({
  component: ThemeEditorRoute,
});

function ThemeEditorRoute() {
  return (
    <LocaleScope>
      <LocalizedThemeEditorRoute />
    </LocaleScope>
  );
}

function LocalizedThemeEditorRoute() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const dbStatus = useLocalDbStatus();
  const db = useLocalDb();
  const { settings, customThemes, isLoadingCustomThemes } = useTheme();

  if (dbStatus === 'loading' || isLoadingCustomThemes) {
    return <ThemeEditorLoading onCancel={() => void navigate({ to: '/theme' })} />;
  }

  if (dbStatus === 'error' || db === null) {
    return (
      <PageContainer variant="read" className="max-w-5xl">
        <section aria-label={t({ id: 'theme.editor.title', message: 'Theme editor' })}>
          <ErrorState
            title={t({ id: 'theme.editor.openFailed', message: 'Could not open the theme editor' })}
            message={t({
              id: 'theme.editor.openFailed.description',
              message: 'Your local database may be unavailable. Try reloading the page.',
            })}
          />
        </section>
      </PageContainer>
    );
  }

  return <ThemeEditorForm db={db} settings={settings} customThemes={customThemes} />;
}

function ThemeEditorForm({
  db,
  settings,
  customThemes,
}: {
  db: LocalDataHandle;
  settings: ThemeSettings;
  customThemes: readonly ThemeDefinition[];
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { setThemeSettings, hydrateThemeDefinitions } = useTheme();
  const [draft, setDraft] = useState<ThemeDefinition>(
    () =>
      createThemeEditorDraft(settings, customThemes, {
        presetName: (presetId) =>
          themePresetName(presetId, i18n, getBuiltInThemeDefinition(presetId).name),
        copyName: (name) => themeCopyName(name, i18n),
      }).definition,
  );
  const [issues, setIssues] = useState<readonly ThemeValidationIssue[]>([]);
  const [error, setError] = useState<ThemeEditorError | null>(null);
  const isSaved = customThemes.some((definition) => definition.id === draft.id);

  const saveMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'theme.editor.saveError', message: 'Could not save this theme.' }),
      t({ id: 'theme.editor.saved', message: 'Theme saved' }),
    ),
    mutationFn: async (definition: ThemeDefinition): Promise<ThemeDefinition> => {
      const result = await saveThemeDefinition(db, definition);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.value;
    },
    onSuccess: async (saved) => {
      setIssues([]);
      setError(null);
      // Hydrate first: the refetch below is async and the new id must not flash the
      // missing-theme fallback while the themes table catches up.
      hydrateThemeDefinitions([
        ...customThemes.filter((definition) => definition.id !== saved.id),
        saved,
      ]);
      setThemeSettings({ ...settings, themeId: saved.id });
      await queryClient.invalidateQueries({ queryKey: themeQueryKeys.definitions() });
    },
    onError: (error) => {
      setError({
        action: 'save',
        message: failureMessage(
          error,
          t({ id: 'theme.editor.saveError', message: 'Could not save this theme.' }),
        ),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (themeId: string): Promise<string> => {
      const result = await deleteThemeDefinition(db, themeId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return themeId;
    },
    onSuccess: async (themeId) => {
      setError(null);
      setThemeSettings(themeSettingsAfterDelete(settings, themeId));
      await queryClient.invalidateQueries({ queryKey: themeQueryKeys.definitions() });
      void navigate({ to: '/theme' });
    },
    onError: (error) => {
      setError({
        action: 'delete',
        message: failureMessage(
          error,
          t({ id: 'theme.editor.deleteError', message: 'Could not delete this theme.' }),
        ),
      });
    },
  });

  const handleSave = () => {
    const validation = validateThemeDefinition(draft);
    if (!validation.ok) {
      setIssues(validation.issues);
      setError(null);
      return;
    }
    saveMutation.mutate(validation.value);
  };

  const handleDuplicate = () => {
    setIssues([]);
    setError(null);
    setDraft({
      ...draft,
      id: createCustomThemeId(globalThis.crypto.randomUUID()),
      // The suggested name is editable copy, not an identifier.
      name: themeCopyName(draft.name, i18n),
    });
  };

  return (
    <ThemeEditorPage
      draft={draft}
      isSaved={isSaved}
      isSaving={saveMutation.isPending}
      isDeleting={deleteMutation.isPending}
      issues={issues}
      error={error}
      onChange={setDraft}
      onSave={handleSave}
      onDuplicate={handleDuplicate}
      onDelete={() => deleteMutation.mutate(draft.id)}
      onCancel={() => {
        void navigate({ to: '/theme' });
      }}
    />
  );
}
