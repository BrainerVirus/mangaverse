import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchThemeDefinitions,
  fetchThemeSettings,
  saveThemeSettings,
  themeQueryKeys,
} from '@/features/theme';
import type { ThemeSettings } from '@app/shared';

import { useLocalDb, useLocalDbStatus } from './local-db-provider.js';
import { flushLocalDb } from '../lib/local-db.js';
import { useTheme } from './theme-provider.js';

const THEME_SETTINGS_MUTATION_SCOPE = 'theme-settings-bridge';

export function ThemeSettingsBridge() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  // A settings change made while the database opens cannot be saved yet. Queue
  // the latest one instead of dropping it: the in-memory choice is already
  // applied and stored locally, so without this the first database snapshot
  // (still holding the old settings) would silently overwrite the user's pick.
  const pendingSettingsRef = useRef<ThemeSettings | null>(null);
  const {
    hydrateThemeSettings,
    hydrateThemeDefinitions,
    registerThemeSettingsPersistence,
    setThemeSaving,
  } = useTheme();

  const { data } = useQuery({
    queryKey: themeQueryKeys.settings(),
    queryFn: () => fetchThemeSettings(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const definitionsQuery = useQuery({
    queryKey: themeQueryKeys.definitions(),
    queryFn: () => fetchThemeDefinitions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-cache-to-context-sync: the definitions arrive asynchronously and ThemeProvider owns the resolved definition; pushing the query result into that state is the same cache-to-context sync as the settings query above.
  useEffect(() => {
    // A database that failed to open never runs the query, so `data` stays undefined
    // forever; report that as unavailable (null) rather than still loading (undefined).
    hydrateThemeDefinitions(
      definitionsQuery.isError || dbStatus === 'error' ? null : definitionsQuery.data,
    );
  }, [dbStatus, definitionsQuery.data, definitionsQuery.isError, hydrateThemeDefinitions]);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-cache-to-context-sync: the query result arrives asynchronously and must be pushed into ThemeProvider's context, which owns the state. Calling it during render would set a parent component's state from a child render.
  useEffect(() => {
    // A queued change is newer than the snapshot the database still holds;
    // hydrating from it would revert the user's pick before the save lands.
    if (data?.settings && pendingSettingsRef.current === null) {
      hydrateThemeSettings(data.settings);
    }
  }, [data?.settings, hydrateThemeSettings]);

  const saveMutation = useMutation({
    // Serialize writes so rapid toggles commit in call order (latest wins).
    scope: { id: THEME_SETTINGS_MUTATION_SCOPE },
    mutationFn: async (nextSettings: ThemeSettings) => {
      if (db === null) {
        return nextSettings;
      }
      const result = await saveThemeSettings(db, nextSettings);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      // Durability checkpoint: a reload right after a theme change must not
      // rehydrate the pre-change snapshot and revert the theme.
      await flushLocalDb();
      return nextSettings;
    },
    onMutate: async (nextSettings) => {
      setThemeSaving(true);
      await queryClient.cancelQueries({ queryKey: themeQueryKeys.settings() });
      const previous = queryClient.getQueryData<{ settings: ThemeSettings }>(
        themeQueryKeys.settings(),
      );
      queryClient.setQueryData(themeQueryKeys.settings(), { settings: nextSettings });
      return { previous };
    },
    onError: (_error, _settings, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(themeQueryKeys.settings(), context.previous);
      }
    },
    onSettled: () => {
      setThemeSaving(false);
      if (db !== null) {
        void queryClient.invalidateQueries({ queryKey: themeQueryKeys.settings() });
      }
    },
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-sink-registration: pushes the persist callback into ThemeProvider's ref and clears it on unmount — subscription bookkeeping against a ref that lives in another component.
  useEffect(() => {
    registerThemeSettingsPersistence((nextSettings) => {
      if (db === null || dbStatus !== 'ready') {
        pendingSettingsRef.current = nextSettings;
        return;
      }
      pendingSettingsRef.current = null;
      saveMutation.mutate(nextSettings);
    });

    if (db !== null && dbStatus === 'ready' && pendingSettingsRef.current !== null) {
      const pending = pendingSettingsRef.current;
      pendingSettingsRef.current = null;
      saveMutation.mutate(pending);
    }

    return () => registerThemeSettingsPersistence(null);
  }, [db, dbStatus, registerThemeSettingsPersistence, saveMutation]);

  return null;
}
