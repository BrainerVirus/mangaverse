import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  applyThemeToRoot,
  DEFAULT_THEME_ID,
  getDefaultThemeSettings,
  isCustomThemeId,
  resolveThemeAppearance,
  resolveThemeDisplayFont,
  validateThemeSettings,
} from '@/features/theme';
import { loadDisplayFont } from '@app/design-system/fonts';
import type { ThemeDefinition, ThemeSettings } from '@app/shared';

type Theme = 'light' | 'dark';

export interface ThemeSettingsPatch {
  themeId?: string;
  dark?: boolean;
  appearance?: ThemeSettings['appearance'];
  pet?: ThemeSettings['pet'];
  statusStyle?: ThemeSettings['statusStyle'];
  statusAnimation?: ThemeSettings['statusAnimation'];
}

type ThemeSettingsPersistence = (settings: ThemeSettings, patch: ThemeSettingsPatch) => void;

function areThemeSettingsEqual(a: ThemeSettings, b: ThemeSettings): boolean {
  return (
    a.themeId === b.themeId &&
    a.dark === b.dark &&
    a.appearance === b.appearance &&
    a.pet === b.pet &&
    a.statusStyle === b.statusStyle &&
    a.statusAnimation === b.statusAnimation
  );
}

function diffThemeSettings(previous: ThemeSettings, next: ThemeSettings): ThemeSettingsPatch {
  const patch: ThemeSettingsPatch = {};
  if (next.themeId !== previous.themeId) patch.themeId = next.themeId;
  if (next.dark !== previous.dark) patch.dark = next.dark;
  if (next.appearance !== previous.appearance) patch.appearance = next.appearance;
  if (next.pet !== previous.pet) patch.pet = next.pet;
  if (next.statusStyle !== previous.statusStyle) patch.statusStyle = next.statusStyle;
  if (next.statusAnimation !== previous.statusAnimation) {
    patch.statusAnimation = next.statusAnimation;
  }
  return patch;
}

export function mergeThemeSettingsPatch(
  existing: ThemeSettingsPatch | null,
  incoming: ThemeSettingsPatch,
): ThemeSettingsPatch {
  if (existing === null) return { ...incoming };
  return { ...existing, ...incoming };
}

export function applyThemeSettingsPatch(
  base: ThemeSettings,
  patch: ThemeSettingsPatch,
): ThemeSettings {
  const nextThemeId =
    'themeId' in patch && patch.themeId !== undefined ? patch.themeId : base.themeId;
  const clearingAppearance = 'appearance' in patch && patch.appearance === undefined;
  const resolvedThemeId =
    clearingAppearance && 'dark' in patch && nextThemeId === 'system'
      ? DEFAULT_THEME_ID
      : nextThemeId;
  const nextAppearance = 'appearance' in patch ? patch.appearance : base.appearance;
  const nextPet = 'pet' in patch ? patch.pet : base.pet;
  const nextStatusStyle = 'statusStyle' in patch ? patch.statusStyle : base.statusStyle;
  const nextStatusAnimation =
    'statusAnimation' in patch ? patch.statusAnimation : base.statusAnimation;
  return {
    themeId: resolvedThemeId,
    dark: 'dark' in patch && patch.dark !== undefined ? patch.dark : base.dark,
    ...(nextAppearance !== undefined ? { appearance: nextAppearance } : {}),
    ...(nextPet !== undefined ? { pet: nextPet } : {}),
    ...(nextStatusStyle !== undefined ? { statusStyle: nextStatusStyle } : {}),
    ...(nextStatusAnimation !== undefined ? { statusAnimation: nextStatusAnimation } : {}),
  };
}

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  settings: ThemeSettings;
  setThemeSettings: (settings: ThemeSettings) => void;
  hydrateThemeSettings: (settings: ThemeSettings) => void;
  registerThemeSettingsPersistence: (persist: ThemeSettingsPersistence | null) => void;
  isSaving: boolean;
  setThemeSaving: (isSaving: boolean) => void;
  /** Custom definitions loaded from the themes table; undefined until the first load settles. */
  hydrateThemeDefinitions: (definitions: readonly ThemeDefinition[] | null | undefined) => void;
  customThemes: readonly ThemeDefinition[];
  isLoadingCustomThemes: boolean;
  /** The definition applied for the selected themeId; built-ins resolve from code. */
  themeDefinition: ThemeDefinition | undefined;
  /** True when the definitions query failed, so custom themes cannot be listed. */
  isCustomThemesError: boolean;
  /** Visible fallback message when the selected custom theme cannot be applied. */
  themeNotice: string | null;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme() {
  const ctx = use(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}

const THEME_ID_KEY = 'themeId';
const THEME_DARK_KEY = 'dark';
const THEME_APPEARANCE_KEY = 'theme';
// Pre-#131 keys; read once so existing installs keep their choice.
const LEGACY_THEME_ID_KEY = 'theme-preset-id';
const LEGACY_THEME_DARK_KEY = 'theme-dark';

function parseStoredSettings(themeId: string | null, dark: string | null): ThemeSettings | null {
  if (themeId === null || (dark !== 'true' && dark !== 'false')) {
    return null;
  }
  const result = validateThemeSettings({ themeId, dark: dark === 'true' });
  return result.ok ? result.value : null;
}

function parseStoredOptionalFields(
  rawAppearance: string | null,
  rawPet: string | null,
  rawStatusStyle: string | null,
  rawStatusAnimation: string | null,
) {
  const parsed = validateThemeSettings({
    themeId: DEFAULT_THEME_ID,
    dark: false,
    ...(rawAppearance !== null ? { appearance: rawAppearance } : {}),
    ...(rawPet !== null ? { pet: rawPet } : {}),
    ...(rawStatusStyle !== null ? { statusStyle: rawStatusStyle } : {}),
    ...(rawStatusAnimation !== null ? { statusAnimation: rawStatusAnimation } : {}),
  });
  if (!parsed.ok) return {};
  return {
    ...(parsed.value.appearance !== undefined ? { appearance: parsed.value.appearance } : {}),
    ...(parsed.value.pet !== undefined ? { pet: parsed.value.pet } : {}),
    ...(parsed.value.statusStyle !== undefined ? { statusStyle: parsed.value.statusStyle } : {}),
    ...(parsed.value.statusAnimation !== undefined
      ? { statusAnimation: parsed.value.statusAnimation }
      : {}),
  };
}

function readStoredThemeSettings(): ThemeSettings | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const extra = parseStoredOptionalFields(
      localStorage.getItem('theme-appearance'),
      localStorage.getItem('theme-pet'),
      localStorage.getItem('theme-status-style'),
      localStorage.getItem('theme-status-animation'),
    );
    const stored = parseStoredSettings(
      localStorage.getItem(THEME_ID_KEY),
      localStorage.getItem(THEME_DARK_KEY),
    );
    if (stored !== null) {
      return { ...stored, ...extra };
    }

    const migrated = parseStoredSettings(
      localStorage.getItem(LEGACY_THEME_ID_KEY),
      localStorage.getItem(LEGACY_THEME_DARK_KEY),
    );
    if (migrated === null) {
      return null;
    }
    persistThemeLocally({ ...migrated, ...extra });
    return { ...migrated, ...extra };
  } catch {
    // Ignore storage failures in private browsing.
  }

  return null;
}

function persistThemeLocally(settings: ThemeSettings): void {
  try {
    localStorage.setItem(THEME_ID_KEY, settings.themeId);
    localStorage.setItem(THEME_DARK_KEY, String(settings.dark));
    localStorage.setItem(THEME_APPEARANCE_KEY, resolveThemeAppearance(settings));
    if (settings.appearance !== undefined)
      localStorage.setItem('theme-appearance', settings.appearance);
    else localStorage.removeItem('theme-appearance');
    if (settings.pet !== undefined) localStorage.setItem('theme-pet', settings.pet);
    else localStorage.removeItem('theme-pet');
    if (settings.statusStyle !== undefined)
      localStorage.setItem('theme-status-style', settings.statusStyle);
    else localStorage.removeItem('theme-status-style');
    if (settings.statusAnimation !== undefined)
      localStorage.setItem('theme-status-animation', settings.statusAnimation);
    else localStorage.removeItem('theme-status-animation');
    localStorage.removeItem(LEGACY_THEME_ID_KEY);
    localStorage.removeItem(LEGACY_THEME_DARK_KEY);
  } catch {
    // Ignore storage failures.
  }
}

// The saved theme's display face starts loading when this module evaluates, not after the
// hydration effect below: a face that arrives after the first heading paints swaps in under it
// and moves the text. No React state is read, so the server markup cannot mismatch.
if (typeof window !== 'undefined') {
  void loadDisplayFont(
    resolveThemeDisplayFont((readStoredThemeSettings() ?? getDefaultThemeSettings()).themeId).id,
  );
}

function subscribeSystemDark(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function getSystemDarkSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<ThemeSettings>(getDefaultThemeSettings);
  const [isSaving, setThemeSaving] = useState(false);
  const [definitions, setDefinitions] = useState<readonly ThemeDefinition[] | null | undefined>(
    undefined,
  );
  const systemDark = useSyncExternalStore(subscribeSystemDark, getSystemDarkSnapshot, () => false);
  const settingsRef = useRef<ThemeSettings>(settings);
  const hydratedRef = useRef(false);
  // The first effect pass still holds the default settings; when stored settings
  // exist it must not repaint the boot snapshot with default colours.
  const skipDefaultApplyRef = useRef(false);
  const persistRef = useRef<ThemeSettingsPersistence | null>(null);
  const appliedRef = useRef<{
    settings: ThemeSettings;
    definition: ThemeDefinition | undefined;
    theme: Theme;
  } | null>(null);

  const theme = resolveThemeAppearance(settings, systemDark);

  const hydrateThemeDefinitions = useCallback(
    (next: readonly ThemeDefinition[] | null | undefined) => {
      setDefinitions(next);
    },
    [],
  );

  const selectedDefinition = isCustomThemeId(settings.themeId)
    ? definitions?.find((definition) => definition.id === settings.themeId)
    : undefined;
  // `null` means the load failed; a loaded list without the id means the theme is gone.
  const definitionsUnavailable =
    isCustomThemeId(settings.themeId) &&
    definitions !== undefined &&
    selectedDefinition === undefined;

  const appliedTheme = useMemo(
    () =>
      definitionsUnavailable
        ? { settings: { ...settings, themeId: DEFAULT_THEME_ID }, definition: undefined }
        : { settings, definition: selectedDefinition },
    [definitionsUnavailable, selectedDefinition, settings],
  );

  // A selected custom theme cannot be painted until its definition arrives: applying
  // now would fall back to the default palette and overwrite the saved paint snapshot.
  const awaitingDefinition = isCustomThemeId(settings.themeId) && definitions === undefined;

  const themeNotice = definitionsUnavailable
    ? definitions === null
      ? 'Custom themes could not be loaded. Showing the default theme.'
      : 'The selected custom theme could not be found. Showing the default theme.'
    : null;

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-ssr-hydration: the stored theme is read after hydration on purpose: a useState initializer would run in the browser during the hydration render and mismatch the server's markup.
  useEffect(() => {
    const stored = readStoredThemeSettings();
    if (stored !== null && !hydratedRef.current) {
      skipDefaultApplyRef.current = true;
      settingsRef.current = stored;
      setSettings(stored);
    }
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-dom-write: writing the theme to <html> and localStorage is a DOM/storage side effect keyed on the resolved settings; it cannot run in render (double-invoked) and the resolved definition arrives asynchronously from the themes table.
  useEffect(() => {
    if (skipDefaultApplyRef.current) {
      skipDefaultApplyRef.current = false;
      return;
    }
    // Startup applies the default, then the stored settings, then the same
    // settings again from the themes table (a different object, equal values).
    // Skip the style writes when nothing changed; `system` still re-registers
    // its listener below.
    const previous = appliedRef.current;
    const alreadyApplied =
      previous !== null &&
      previous.theme === theme &&
      previous.definition === appliedTheme.definition &&
      previous.settings.themeId === appliedTheme.settings.themeId &&
      previous.settings.dark === appliedTheme.settings.dark &&
      previous.settings.appearance === appliedTheme.settings.appearance &&
      previous.settings.pet === appliedTheme.settings.pet &&
      previous.settings.statusStyle === appliedTheme.settings.statusStyle &&
      previous.settings.statusAnimation === appliedTheme.settings.statusAnimation;
    if (!alreadyApplied && !awaitingDefinition) {
      applyThemeToRoot(document.documentElement, appliedTheme.settings, appliedTheme.definition);
      appliedRef.current = { ...appliedTheme, theme };
      // Lazy-load only the active theme's display face CSS (local fontsource assets).
      void loadDisplayFont(resolveThemeDisplayFont(appliedTheme.settings.themeId).id);
    }
    persistThemeLocally(settings);
  }, [appliedTheme, awaitingDefinition, settings, theme]);

  const updateSettings = useCallback(
    (nextSettings: ThemeSettings, explicitPatch?: ThemeSettingsPatch) => {
      const patch = explicitPatch ?? diffThemeSettings(settingsRef.current, nextSettings);
      // Mark hydrated so the mount-only localStorage read does not overwrite this pick.
      hydratedRef.current = true;
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      persistRef.current?.(nextSettings, patch);
    },
    [],
  );

  const hydrateThemeSettings = useCallback((nextSettings: ThemeSettings) => {
    hydratedRef.current = true;
    if (areThemeSettingsEqual(settingsRef.current, nextSettings)) {
      return;
    }
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
  }, []);

  const registerThemeSettingsPersistence = useCallback(
    (persist: ThemeSettingsPersistence | null) => {
      persistRef.current = persist;
    },
    [],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme: (nextTheme) => {
        const current = settingsRef.current;
        const { appearance: _appearance, ...rest } = current;
        const nextDark = nextTheme === 'dark';
        const explicitPatch: ThemeSettingsPatch = {
          dark: nextDark,
          appearance: undefined,
          ...(current.themeId === 'system' ? { themeId: DEFAULT_THEME_ID } : {}),
        };
        updateSettings(
          {
            ...rest,
            themeId: current.themeId === 'system' ? DEFAULT_THEME_ID : current.themeId,
            dark: nextDark,
          },
          explicitPatch,
        );
      },
      settings,
      setThemeSettings: updateSettings,
      hydrateThemeSettings,
      registerThemeSettingsPersistence,
      isSaving,
      setThemeSaving,
      hydrateThemeDefinitions,
      customThemes: definitions ?? [],
      isLoadingCustomThemes: definitions === undefined,
      isCustomThemesError: definitions === null,
      themeDefinition: appliedTheme.definition,
      themeNotice,
    }),
    [
      appliedTheme.definition,
      definitions,
      hydrateThemeDefinitions,
      hydrateThemeSettings,
      isSaving,
      registerThemeSettingsPersistence,
      settings,
      theme,
      themeNotice,
      updateSettings,
    ],
  );

  return (
    <ThemeContext value={value}>
      {children}
      {themeNotice === null ? null : (
        <output
          data-theme-notice
          className="fixed inset-x-0 bottom-4 z-50 mx-auto w-fit max-w-lg rounded-control border border-border bg-card px-4 py-2 text-sm text-card-foreground shadow-lg"
        >
          {themeNotice}
        </output>
      )}
    </ThemeContext>
  );
}
