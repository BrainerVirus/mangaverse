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
import {
  applyThemeSettingsPatch,
  mergeThemeSettingsPatch,
  type ThemeSettingsPatch,
} from './theme-settings-patch.js';

const THEME_SETTINGS_MUTATION_SCOPE = 'theme-settings-bridge';

interface PendingThemeSave {
  readonly fallback: ThemeSettings;
  readonly patch: ThemeSettingsPatch;
}

export function ThemeSettingsBridge() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  // A settings change made while the database opens cannot be saved yet. Queue
  // only the changed fields instead of dropping the pick or overwriting stored
  // settings with defaults/stale browser values once the database is ready (#835).
  const pendingPatchRef = useRef<ThemeSettingsPatch | null>(null);
  const pendingFallbackRef = useRef<ThemeSettings | null>(null);
  const pendingSaveCountRef = useRef(0);
  const latestDbSettingsRef = useRef<ThemeSettings | null>(null);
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
    // A queued or in-flight local save is newer than the snapshot the database
    // still holds; hydrating from it would revert the user's pick before the save
    // lands. Otherwise apply newer stored/synced/restored rows live (#835).
    if (data?.settings && pendingPatchRef.current === null && pendingSaveCountRef.current === 0) {
      latestDbSettingsRef.current = data.settings;
      hydrateThemeSettings(data.settings);
    }
  }, [data?.settings, hydrateThemeSettings]);

  const saveMutation = useMutation({
    // Serialize writes so rapid toggles commit in call order (latest wins).
    scope: { id: THEME_SETTINGS_MUTATION_SCOPE },
    mutationFn: async ({ fallback, patch }: PendingThemeSave) => {
      if (db === null) {
        return fallback;
      }
      // If an early pick arrives before the stored row has been loaded from SQLite,
      // read the stored row first and merge only the changed fields so defaults or
      // stale browser storage never overwrite stored theme/pet settings (#835).
      const base = latestDbSettingsRef.current ?? (await fetchThemeSettings(db)).settings;
      const merged = applyThemeSettingsPatch(base, patch);
      const result = await saveThemeSettings(db, merged);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      // Durability checkpoint: a reload right after a theme change must not
      // rehydrate the pre-change snapshot and revert the theme.
      await flushLocalDb();
      latestDbSettingsRef.current = merged;
      return merged;
    },
    onMutate: async ({ fallback, patch }) => {
      setThemeSaving(true);
      await queryClient.cancelQueries({ queryKey: themeQueryKeys.settings() });
      const previous = queryClient.getQueryData<{ settings: ThemeSettings }>(
        themeQueryKeys.settings(),
      );
      const optimistic = previous ? applyThemeSettingsPatch(previous.settings, patch) : fallback;
      queryClient.setQueryData(themeQueryKeys.settings(), { settings: optimistic });
      return { previous };
    },
    onSuccess: (merged) => {
      queryClient.setQueryData(themeQueryKeys.settings(), { settings: merged });
    },
    onError: (_error, _variables, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(themeQueryKeys.settings(), context.previous);
      }
    },
    onSettled: (merged) => {
      pendingSaveCountRef.current = Math.max(0, pendingSaveCountRef.current - 1);
      if (pendingSaveCountRef.current === 0) {
        setThemeSaving(false);
        if (merged !== undefined && pendingPatchRef.current === null) {
          hydrateThemeSettings(merged);
        }
        if (db !== null) {
          void queryClient.invalidateQueries({ queryKey: themeQueryKeys.settings() });
        }
      }
    },
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-sink-registration: pushes the persist callback into ThemeProvider's ref and clears it on unmount — subscription bookkeeping against a ref that lives in another component.
  useEffect(() => {
    registerThemeSettingsPersistence((nextSettings, patch) => {
      if (db === null || dbStatus !== 'ready') {
        pendingPatchRef.current = mergeThemeSettingsPatch(pendingPatchRef.current, patch);
        pendingFallbackRef.current = nextSettings;
        return;
      }
      const combinedPatch = mergeThemeSettingsPatch(pendingPatchRef.current, patch);
      pendingSaveCountRef.current += 1;
      pendingPatchRef.current = null;
      pendingFallbackRef.current = null;
      saveMutation.mutate({ fallback: nextSettings, patch: combinedPatch });
    });

    if (
      db !== null &&
      dbStatus === 'ready' &&
      pendingPatchRef.current !== null &&
      pendingFallbackRef.current !== null
    ) {
      const patch = pendingPatchRef.current;
      const fallback = pendingFallbackRef.current;
      pendingSaveCountRef.current += 1;
      pendingPatchRef.current = null;
      pendingFallbackRef.current = null;
      saveMutation.mutate({ fallback, patch });
    }

    return () => registerThemeSettingsPersistence(null);
  }, [db, dbStatus, registerThemeSettingsPersistence, saveMutation]);

  return null;
}
