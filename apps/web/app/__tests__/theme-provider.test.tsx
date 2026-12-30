import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { hashKey, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type * as ThemeModule from '@/features/theme';
import {
  buildThemeCssVariables,
  getBuiltInThemeDefinition,
  themeQueryKeys,
} from '@/features/theme';
import type { ThemeDefinition, ThemeSettings } from '@app/shared';
import {
  THEME_PAINT_SNAPSHOT_KEY,
  serializeThemePaintSnapshot,
} from '../features/theme/paint-snapshot.js';
import { ThemeProvider, useTheme } from '../providers/theme-provider.js';
import { ThemeSettingsBridge } from '../providers/theme-settings-bridge.js';

const mocks = vi.hoisted(() => ({
  fetchThemeDefinitions: vi.fn<() => Promise<readonly ThemeDefinition[]>>(),
  fetchThemeSettings: vi.fn<() => Promise<{ settings: ThemeSettings }>>(),
  saveThemeSettings:
    vi.fn<(db: unknown, settings: ThemeSettings) => Promise<{ ok: true; value: undefined }>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  applyThemeToRoot:
    vi.fn<(element: HTMLElement, settings: unknown, definition?: unknown) => void>(),
  fakeDb: { id: 'fake-db' },
  dbState: { status: 'ready' as 'loading' | 'ready' | 'error' },
}));

vi.mock('@/features/theme', async (importOriginal) => {
  const actual = await importOriginal<typeof ThemeModule>();
  return {
    ...actual,
    applyThemeToRoot: (
      element: HTMLElement,
      settings: Parameters<typeof actual.applyThemeToRoot>[1],
      definition?: Parameters<typeof actual.applyThemeToRoot>[2],
    ) => {
      mocks.applyThemeToRoot(element, settings, definition);
      actual.applyThemeToRoot(element, settings, definition);
    },
    fetchThemeDefinitions: mocks.fetchThemeDefinitions,
    fetchThemeSettings: mocks.fetchThemeSettings,
    saveThemeSettings: mocks.saveThemeSettings,
  };
});

vi.mock('../providers/local-db-provider.js', () => ({
  useLocalDb: () => (mocks.dbState.status === 'ready' ? mocks.fakeDb : null),
  useLocalDbStatus: () => mocks.dbState.status,
}));

vi.mock('../lib/local-db.js', () => ({
  flushLocalDb: mocks.flushLocalDb,
}));

const customDefinition: ThemeDefinition = {
  ...getBuiltInThemeDefinition('default'),
  id: 'custom:demo',
  name: 'Custom Demo',
  basedOn: 'default',
  light: {
    seeds: {
      ...getBuiltInThemeDefinition('default').light.seeds,
      background: '#fdf6ec',
      foreground: '#2b2118',
    },
  },
};

function customSettings() {
  return { themeId: customDefinition.id, dark: false };
}

function createTestQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('ThemeProvider custom definitions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.dbState.status = 'ready';
    mocks.fetchThemeDefinitions.mockReset().mockResolvedValue([customDefinition]);
    mocks.fetchThemeSettings.mockReset().mockResolvedValue({ settings: customSettings() });
    mocks.saveThemeSettings.mockReset().mockResolvedValue({ ok: true, value: undefined });
    mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
    document.documentElement.removeAttribute('style');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute('style');
  });

  it('Given a custom themeId, When the definitions load, Then the definition is applied and exposed', async () => {
    function Probe() {
      const { themeDefinition, customThemes } = useTheme();
      return (
        <output data-testid="probe">
          {themeDefinition?.id ?? 'none'}|{customThemes.length}
        </output>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <Probe />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        customDefinition.light.seeds.background,
      );
    });

    expect(mocks.fetchThemeDefinitions).toHaveBeenCalledWith(mocks.fakeDb);
    const probe = container.querySelector('[data-testid="probe"]');
    expect(probe?.textContent).toBe('custom:demo|1');
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('Given a custom themeId with no stored definition, Then the default applies and a notice is visible', async () => {
    mocks.fetchThemeDefinitions.mockResolvedValue([]);

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    const fallback = getBuiltInThemeDefinition('hanko-pop');
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        fallback.light.seeds.background,
      );
      expect(document.querySelector('[data-theme-notice]')).not.toBeNull();
    });

    const notice = document.querySelector('[data-theme-notice]');
    expect(notice?.textContent).toContain('could not be found');
    expect(notice?.textContent).toContain('default theme');
  });

  it('Given a failed definitions load, Then the default applies with a load notice instead of crashing', async () => {
    mocks.fetchThemeDefinitions.mockRejectedValue(new Error('db closed'));

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    const fallback = getBuiltInThemeDefinition('hanko-pop');
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        fallback.light.seeds.background,
      );
      expect(document.querySelector('[data-theme-notice]')).not.toBeNull();
    });

    expect(document.querySelector('[data-theme-notice]')?.textContent).toContain(
      'Custom themes could not be loaded',
    );
  });

  it('Given a saved custom theme and a database that failed to open, Then the default palette applies with a load notice', async () => {
    mocks.dbState.status = 'error';
    localStorage.setItem('themeId', customDefinition.id);
    localStorage.setItem('dark', 'false');

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    const fallback = getBuiltInThemeDefinition('hanko-pop');
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        fallback.light.seeds.background,
      );
      expect(document.querySelector('[data-theme-notice]')).not.toBeNull();
    });

    expect(document.querySelector('[data-theme-notice]')?.textContent).toContain(
      'Custom themes could not be loaded',
    );
    expect(mocks.fetchThemeDefinitions).not.toHaveBeenCalled();
    localStorage.clear();
  });

  it('Given a saved custom theme and a database that is still opening, Then no palette is painted yet', async () => {
    mocks.dbState.status = 'loading';
    localStorage.setItem('themeId', customDefinition.id);
    localStorage.setItem('dark', 'false');

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    expect(document.querySelector('[data-theme-notice]')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--background')).toBe('');
    localStorage.clear();
  });

  it('applies the definition in dark when the settings ask for dark', async () => {
    mocks.fetchThemeSettings.mockResolvedValue({
      settings: { themeId: customDefinition.id, dark: true },
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    const expected = buildThemeCssVariables(
      { themeId: customDefinition.id, dark: true },
      customDefinition,
    );
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        expected['--background'],
      );
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('ThemeProvider stored settings', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.dbState.status = 'ready';
    localStorage.clear();
    mocks.fetchThemeDefinitions.mockReset().mockResolvedValue([]);
    // Keep the settings query pending so the stored value is what lands.
    mocks.fetchThemeSettings.mockReset().mockReturnValue(new Promise(() => {}));
    mocks.saveThemeSettings.mockReset().mockResolvedValue({ ok: true, value: undefined });
    mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
    document.documentElement.removeAttribute('style');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute('style');
    localStorage.clear();
  });

  function renderStoredProvider() {
    act(() => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });
  }

  it('Given legacy keys, Then they migrate to themeId/dark and still apply after a reload', async () => {
    localStorage.setItem('theme-preset-id', 'sakura');
    localStorage.setItem('theme-dark', 'true');

    renderStoredProvider();

    const expected = buildThemeCssVariables({ themeId: 'sakura', dark: true });
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        expected['--background'],
      );
      expect(localStorage.getItem('themeId')).toBe('sakura');
    });
    expect(localStorage.getItem('dark')).toBe('true');
    expect(localStorage.getItem('theme-preset-id')).toBeNull();
    expect(localStorage.getItem('theme-dark')).toBeNull();

    act(() => {
      root.unmount();
    });
    document.documentElement.removeAttribute('style');
    root = createRoot(container);
    renderStoredProvider();

    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        expected['--background'],
      );
    });
  });

  it('Given a theme change while the database is still opening, When it becomes ready, Then the queued change is saved and wins over the stored snapshot', async () => {
    let savedDark = false;
    mocks.dbState.status = 'loading';
    mocks.fetchThemeSettings.mockImplementation(async () => ({
      settings: { themeId: 'default', dark: savedDark },
    }));
    mocks.saveThemeSettings.mockImplementation(async () => {
      savedDark = true;
      return { ok: true, value: undefined };
    });
    const queryClient = createTestQueryClient();

    function ToggleProbe() {
      const { settings, setThemeSettings } = useTheme();
      return (
        <>
          <output data-testid="theme-probe">{String(settings.dark)}</output>
          <button
            type="button"
            data-testid="toggle-dark"
            onClick={() => setThemeSettings({ themeId: 'default', dark: true })}
          >
            Dark
          </button>
        </>
      );
    }
    const renderTree = () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <ToggleProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );

    await act(async () => {
      renderTree();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="toggle-dark"]')?.click();
    });
    // Nothing can be saved yet, but the choice is applied and held, not dropped.
    expect(mocks.saveThemeSettings).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="theme-probe"]')?.textContent).toBe('true');

    mocks.dbState.status = 'ready';
    await act(async () => {
      renderTree();
    });

    await vi.waitFor(() => {
      expect(mocks.saveThemeSettings).toHaveBeenCalledTimes(1);
    });
    expect(mocks.saveThemeSettings).toHaveBeenCalledWith(mocks.fakeDb, {
      themeId: 'default',
      dark: true,
    });
    // Let the post-save invalidation settle: the saved value, not the older
    // snapshot, is what the provider ends on.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.querySelector('[data-testid="theme-probe"]')?.textContent).toBe('true');
  });

  it('Given a theme change just as the stored settings arrive, When they hydrate, Then the choice stays applied', async () => {
    let stored = { themeId: 'default', dark: false };
    let resolveSettings!: (value: { settings: typeof stored }) => void;
    mocks.fetchThemeSettings
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSettings = resolve;
        }),
      )
      .mockImplementation(async () => ({ settings: stored }));
    mocks.saveThemeSettings.mockImplementation(async (_db, next) => {
      stored = next;
      return { ok: true, value: undefined };
    });

    function PickDark() {
      const { settings, setThemeSettings } = useTheme();
      return (
        <button
          type="button"
          data-testid="pick-dark"
          onClick={() => setThemeSettings({ themeId: 'default', dark: true })}
        >
          {settings.dark ? 'dark' : 'light'}
        </button>
      );
    }

    const queryClient = createTestQueryClient();
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <PickDark />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    // The cache announces the row before React commits it, so this pick always lands after the
    // old settings were read and before the bridge hydrates them (#833).
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.query.queryHash !== hashKey(themeQueryKeys.settings())) return;
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      unsubscribe();
      container.querySelector<HTMLButtonElement>('[data-testid="pick-dark"]')?.click();
    });
    await act(async () => {
      resolveSettings({ settings: stored });
    });

    await vi.waitFor(() => {
      expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    });
    expect(stored).toEqual({ themeId: 'default', dark: true });
    expect(container.querySelector('[data-testid="pick-dark"]')?.textContent).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('dark')).toBe('true');
  });

  it('Given a theme change, When saved, Then it flushes the local snapshot before settling and rapid toggles still commit the last choice', async () => {
    const events: string[] = [];
    mocks.fetchThemeSettings.mockResolvedValue({
      settings: { themeId: 'hanko-pop', dark: false },
    });
    mocks.saveThemeSettings.mockImplementation(async (_db, next) => {
      events.push(`save:${String(next.dark)}`);
      return { ok: true, value: undefined };
    });
    mocks.flushLocalDb.mockImplementation(async () => {
      events.push('flush');
    });
    const queryClient = createTestQueryClient();

    function ToggleProbe() {
      const { settings, setThemeSettings } = useTheme();
      return (
        <>
          <output data-testid="theme-probe">{String(settings.dark)}</output>
          <button
            type="button"
            data-testid="dark-on"
            onClick={() => setThemeSettings({ themeId: 'hanko-pop', dark: true })}
          >
            Dark on
          </button>
          <button
            type="button"
            data-testid="dark-off"
            onClick={() => setThemeSettings({ themeId: 'hanko-pop', dark: false })}
          >
            Dark off
          </button>
        </>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <ToggleProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="dark-on"]')?.click();
      container.querySelector<HTMLButtonElement>('[data-testid="dark-off"]')?.click();
    });

    await vi.waitFor(() => {
      expect(mocks.saveThemeSettings).toHaveBeenCalledTimes(2);
      expect(mocks.flushLocalDb).toHaveBeenCalledTimes(2);
    });
    expect(events).toEqual(['save:true', 'flush', 'save:false', 'flush']);
    expect(mocks.saveThemeSettings).toHaveBeenLastCalledWith(mocks.fakeDb, {
      themeId: 'hanko-pop',
      dark: false,
    });
    expect(container.querySelector('[data-testid="theme-probe"]')?.textContent).toBe('false');
  });

  it('Given missing or stale browser storage, When an early pick happens before DB hydration, Then only changed fields merge into the stored row (#835)', async () => {
    let stored: ThemeSettings = {
      themeId: 'sakura',
      dark: false,
      appearance: 'system',
      pet: 'momo',
      statusStyle: 'broken-koma',
      statusAnimation: 'still-blink',
    };
    localStorage.setItem('themeId', 'sumi-tone');
    localStorage.setItem('dark', 'false');
    localStorage.setItem('theme-pet', 'sumi');
    mocks.dbState.status = 'loading';
    mocks.fetchThemeSettings.mockImplementation(async () => ({ settings: stored }));
    mocks.saveThemeSettings.mockImplementation(async (_db, next) => {
      stored = next;
      return { ok: true, value: undefined };
    });

    const queryClient = createTestQueryClient();
    function EarlyPickProbe() {
      const { settings, setTheme } = useTheme();
      return (
        <>
          <output data-testid="early-probe">
            {`${settings.themeId}|${String(settings.dark)}|${settings.appearance ?? 'none'}|${settings.pet ?? 'auto'}|${settings.statusStyle ?? 'default'}`}
          </output>
          <button type="button" data-testid="early-dark" onClick={() => setTheme('dark')}>
            Dark
          </button>
        </>
      );
    }

    const renderTree = () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <EarlyPickProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );

    await act(async () => {
      renderTree();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="early-dark"]')?.click();
    });
    expect(mocks.saveThemeSettings).not.toHaveBeenCalled();

    mocks.dbState.status = 'ready';
    await act(async () => {
      renderTree();
    });

    await vi.waitFor(() => {
      expect(mocks.saveThemeSettings).toHaveBeenCalledTimes(1);
    });
    // Stored themeId, pet, statusStyle and statusAnimation are preserved; only dark (and
    // clearing appearance: 'system') is applied from the early toggle.
    expect(stored).toEqual({
      themeId: 'sakura',
      dark: true,
      pet: 'momo',
      statusStyle: 'broken-koma',
      statusAnimation: 'still-blink',
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="early-probe"]')?.textContent).toBe(
        'sakura|true|none|momo|broken-koma',
      );
    });
  });

  it('Given a ready DB whose settings query is still in flight, When an early pet pick happens with empty browser storage, Then stored themeId is preserved (#835)', async () => {
    let stored: ThemeSettings = {
      themeId: 'neon-yatai',
      dark: true,
      pet: 'kiko',
    };
    let resolveInitialFetch!: (value: { settings: ThemeSettings }) => void;
    mocks.fetchThemeSettings
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveInitialFetch = resolve;
        }),
      )
      .mockImplementation(async () => ({ settings: stored }));
    mocks.saveThemeSettings.mockImplementation(async (_db, next) => {
      stored = next;
      return { ok: true, value: undefined };
    });

    function PetPickProbe() {
      const { settings, setThemeSettings } = useTheme();
      return (
        <>
          <output data-testid="pet-probe">
            {`${settings.themeId}|${String(settings.dark)}|${settings.pet ?? 'auto'}`}
          </output>
          <button
            type="button"
            data-testid="pick-pet"
            onClick={() => setThemeSettings({ ...settings, pet: 'kiri' })}
          >
            Kiri
          </button>
        </>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <PetPickProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pick-pet"]')?.click();
    });

    await vi.waitFor(() => {
      expect(mocks.saveThemeSettings).toHaveBeenCalledTimes(1);
    });
    resolveInitialFetch({ settings: { themeId: 'neon-yatai', dark: true, pet: 'kiko' } });
    expect(stored).toEqual({
      themeId: 'neon-yatai',
      dark: true,
      pet: 'kiri',
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="pet-probe"]')?.textContent).toBe(
        'neon-yatai|true|kiri',
      );
    });
  });

  it('Given an already hydrated theme, When a synced or restored row arrives with no local save pending, Then it applies live and subsequent picks build on it (#835)', async () => {
    let stored: ThemeSettings = { themeId: 'hanko-pop', dark: false, pet: 'pon' };
    mocks.fetchThemeSettings.mockImplementation(async () => ({ settings: stored }));
    mocks.saveThemeSettings.mockImplementation(async (_db, next) => {
      stored = next;
      return { ok: true, value: undefined };
    });
    const queryClient = createTestQueryClient();

    function SyncProbe() {
      const { settings, setTheme } = useTheme();
      return (
        <>
          <output data-testid="sync-probe">
            {`${settings.themeId}|${String(settings.dark)}|${settings.pet ?? 'auto'}`}
          </output>
          <button type="button" data-testid="toggle-dark" onClick={() => setTheme('dark')}>
            Dark
          </button>
        </>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <SyncProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="sync-probe"]')?.textContent).toBe(
        'hanko-pop|false|pon',
      );
    });

    // A sync pull or backup restore writes a newer theme row and invalidates settings.
    stored = { themeId: 'gekiga', dark: false, pet: 'onimaru' };
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: themeQueryKeys.settings() });
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="sync-probe"]')?.textContent).toBe(
        'gekiga|false|onimaru',
      );
    });
    expect(document.documentElement.dataset.pet).toBe('onimaru');

    // A follow-up pick builds on the synced theme instead of reverting to the pre-sync state.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="toggle-dark"]')?.click();
    });
    await vi.waitFor(() => {
      expect(mocks.saveThemeSettings).toHaveBeenCalledTimes(1);
    });
    expect(stored).toEqual({ themeId: 'gekiga', dark: true, pet: 'onimaru' });
  });

  it('Given an unknown stored id, Then the default settings apply and storage is normalised', async () => {
    localStorage.setItem('theme-preset-id', 'not-a-theme');
    localStorage.setItem('theme-dark', 'true');

    renderStoredProvider();

    const fallback = buildThemeCssVariables({ themeId: 'hanko-pop', dark: false });
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        fallback['--background'],
      );
      expect(localStorage.getItem('themeId')).toBe('hanko-pop');
    });
    expect(localStorage.getItem('dark')).toBe('false');
  });

  it('Given the themes table repeats the stored settings, Then the theme is not applied twice', async () => {
    localStorage.setItem('themeId', 'sakura');
    localStorage.setItem('dark', 'true');
    let resolveSettings!: (value: { settings: { themeId: string; dark: boolean } }) => void;
    mocks.fetchThemeSettings.mockReturnValue(
      new Promise((resolve) => {
        resolveSettings = resolve;
      }),
    );
    mocks.applyThemeToRoot.mockClear();

    // Shares the bridge's query cache and renders once the themes table has
    // answered, so the assertions run after hydration instead of on a guess.
    function SettingsArrivedProbe() {
      const { data } = useQuery({
        queryKey: themeQueryKeys.settings(),
        queryFn: () => mocks.fetchThemeSettings(),
      });
      return <output data-testid="settings-arrived">{data ? 'loaded' : 'pending'}</output>;
    }

    act(() => {
      root.render(
        <QueryClientProvider client={createTestQueryClient()}>
          <ThemeProvider>
            <ThemeSettingsBridge />
            <SettingsArrivedProbe />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    const expected = buildThemeCssVariables({ themeId: 'sakura', dark: true });
    // Only the stored value read after hydration: the default pass is skipped so it
    // cannot repaint the boot snapshot with default colours.
    await vi.waitFor(() => {
      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        expected['--background'],
      );
    });

    await act(async () => {
      resolveSettings({ settings: { themeId: 'sakura', dark: true } });
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="settings-arrived"]')?.textContent).toBe(
        'loaded',
      );
    });
    // Let the bridge's cache-to-context effect and any re-apply commit.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Same values from the database: no second set of style writes.
    expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
  });

  describe('paint snapshot while custom definitions load', () => {
    const savedSnapshot = serializeThemePaintSnapshot({
      appearance: 'light',
      background: customDefinition.light.seeds.background,
      foreground: customDefinition.light.seeds.foreground,
      edgeWidth: '1px',
    });

    function renderWithPendingDefinitions() {
      let resolveDefinitions!: (definitions: readonly ThemeDefinition[]) => void;
      mocks.fetchThemeDefinitions.mockReturnValue(
        new Promise((resolve) => {
          resolveDefinitions = resolve;
        }),
      );
      mocks.applyThemeToRoot.mockClear();
      renderStoredProvider();
      return resolveDefinitions;
    }

    // The snapshot write is a microtask; let it land before reading storage.
    async function settleSnapshotWrites() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    it('Given a saved custom theme, When the definition has not loaded, Then no default is applied and the snapshot is kept', async () => {
      localStorage.setItem('themeId', customDefinition.id);
      localStorage.setItem('dark', 'false');
      localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, savedSnapshot);
      const resolveDefinitions = renderWithPendingDefinitions();

      await vi.waitFor(() => {
        // Stored settings were read and persisted locally, so the provider has settled.
        expect(localStorage.getItem('themeId')).toBe(customDefinition.id);
      });
      await settleSnapshotWrites();

      expect(mocks.applyThemeToRoot).not.toHaveBeenCalled();
      expect(document.documentElement.style.getPropertyValue('--background')).toBe('');
      expect(localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY)).toBe(savedSnapshot);

      await act(async () => {
        resolveDefinitions([customDefinition]);
      });

      await vi.waitFor(() => {
        expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
      });
      expect(mocks.applyThemeToRoot).toHaveBeenCalledWith(
        document.documentElement,
        { themeId: customDefinition.id, dark: false },
        customDefinition,
      );
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        customDefinition.light.seeds.background,
      );
      await settleSnapshotWrites();
      expect(localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY)).toBe(savedSnapshot);
      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
    });

    it('Given a saved custom theme whose definition is gone, When the load resolves, Then the fallback applies once and the snapshot follows it', async () => {
      localStorage.setItem('themeId', customDefinition.id);
      localStorage.setItem('dark', 'false');
      localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, savedSnapshot);
      const resolveDefinitions = renderWithPendingDefinitions();

      await vi.waitFor(() => {
        expect(localStorage.getItem('themeId')).toBe(customDefinition.id);
      });
      expect(mocks.applyThemeToRoot).not.toHaveBeenCalled();

      await act(async () => {
        resolveDefinitions([]);
      });

      await vi.waitFor(() => {
        expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
      });
      expect(mocks.applyThemeToRoot).toHaveBeenCalledWith(
        document.documentElement,
        { themeId: 'hanko-pop', dark: false },
        undefined,
      );
      const fallback = buildThemeCssVariables({ themeId: 'hanko-pop', dark: false });
      await vi.waitFor(() => {
        expect(localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY)).toBe(
          serializeThemePaintSnapshot({
            appearance: 'light',
            background: fallback['--background'],
            foreground: fallback['--foreground'],
            edgeWidth: '2px',
          }),
        );
      });
      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
    });

    it('Given a saved custom theme and a database that failed to open, When it recovers, Then the custom palette applies once and the notice and snapshot follow it', async () => {
      localStorage.setItem('themeId', customDefinition.id);
      localStorage.setItem('dark', 'false');
      localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, savedSnapshot);
      mocks.dbState.status = 'error';
      mocks.applyThemeToRoot.mockClear();
      const queryClient = createTestQueryClient();
      const renderTree = () =>
        root.render(
          <QueryClientProvider client={queryClient}>
            <ThemeProvider>
              <ThemeSettingsBridge />
            </ThemeProvider>
          </QueryClientProvider>,
        );

      await act(async () => {
        renderTree();
      });

      // Error state: the default palette applies exactly once, with the load notice.
      await vi.waitFor(() => {
        expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
      });
      expect(mocks.applyThemeToRoot).toHaveBeenCalledWith(
        document.documentElement,
        { themeId: 'hanko-pop', dark: false },
        undefined,
      );
      expect(document.querySelector('[data-theme-notice]')?.textContent).toContain(
        'Custom themes could not be loaded',
      );
      const fallback = buildThemeCssVariables({ themeId: 'hanko-pop', dark: false });
      await vi.waitFor(() => {
        expect(localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY)).toBe(
          serializeThemePaintSnapshot({
            appearance: 'light',
            background: fallback['--background'],
            foreground: fallback['--foreground'],
            edgeWidth: '2px',
          }),
        );
      });
      expect(mocks.fetchThemeDefinitions).not.toHaveBeenCalled();
      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);

      // Retry succeeds: the database is ready and the definitions load.
      mocks.dbState.status = 'ready';
      mocks.fetchThemeDefinitions.mockResolvedValue([customDefinition]);
      mocks.fetchThemeSettings.mockResolvedValue({ settings: customSettings() });
      await act(async () => {
        renderTree();
      });

      await vi.waitFor(() => {
        expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(2);
      });
      expect(mocks.applyThemeToRoot).toHaveBeenLastCalledWith(
        document.documentElement,
        { themeId: customDefinition.id, dark: false },
        customDefinition,
      );
      expect(document.documentElement.style.getPropertyValue('--background')).toBe(
        customDefinition.light.seeds.background,
      );
      expect(document.querySelector('[data-theme-notice]')).toBeNull();
      await settleSnapshotWrites();
      expect(localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY)).toBe(savedSnapshot);
      // One fallback apply and one custom apply; the recovery never repaints twice.
      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(2);
    });

    it('Given no saved theme (a fresh install), When the definitions are still loading, Then Hanko Pop in light applies exactly once with the calm reader stage', async () => {
      const resolveDefinitions = renderWithPendingDefinitions();

      await vi.waitFor(() => {
        expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
      });
      expect(mocks.applyThemeToRoot).toHaveBeenCalledWith(
        document.documentElement,
        { themeId: 'hanko-pop', dark: false },
        undefined,
      );
      const html = document.documentElement;
      expect(html.classList.contains('light')).toBe(true);
      expect(html.dataset.texture).toBe('burst');
      expect(html.style.getPropertyValue('--background')).toBe('#f7f4ed');
      // DESIGN.md §7.6: the stage keeps the shell's calm canvas and no stage token is themed.
      expect(html.style.getPropertyValue('--reader-background')).toBe('#faf8f5');
      expect(html.style.getPropertyValue('--glass-stage')).toBe('');

      await act(async () => {
        resolveDefinitions([]);
      });
      await settleSnapshotWrites();

      expect(mocks.applyThemeToRoot).toHaveBeenCalledTimes(1);
    });
  });

  describe('OS light/dark switch reactivity', () => {
    it('Given appearance is system, When the device switches between light and dark, Then theme consumers and root styles redraw immediately', async () => {
      let darkMatches = false;
      const listeners = new Set<() => void>();
      const originalMatchMedia = window.matchMedia;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn<(query: string) => MediaQueryList>(
          (query: string) =>
            ({
              matches: query === '(prefers-color-scheme: dark)' ? darkMatches : false,
              media: query,
              onchange: null,
              addEventListener: (_event: string, listener: () => void) => {
                listeners.add(listener);
              },
              removeEventListener: (_event: string, listener: () => void) => {
                listeners.delete(listener);
              },
              addListener: () => undefined,
              removeListener: () => undefined,
              dispatchEvent: () => true,
            }) as unknown as MediaQueryList,
        ),
      });

      const localContainer = document.createElement('div');
      document.body.appendChild(localContainer);
      const localRoot = createRoot(localContainer);

      try {
        function Probe() {
          const { theme, settings, setThemeSettings } = useTheme();
          return (
            <div>
              <output data-testid="mode">{theme}</output>
              <button
                type="button"
                data-testid="set-system"
                onClick={() =>
                  setThemeSettings({ ...settings, themeId: 'hanko-pop', appearance: 'system' })
                }
              >
                System
              </button>
              <button
                type="button"
                data-testid="set-light"
                onClick={() =>
                  setThemeSettings({
                    ...settings,
                    themeId: 'hanko-pop',
                    appearance: 'light',
                    dark: false,
                  })
                }
              >
                Light
              </button>
            </div>
          );
        }

        await act(async () => {
          localRoot.render(
            <ThemeProvider>
              <Probe />
            </ThemeProvider>,
          );
        });
        await act(async () => {
          localContainer.querySelector<HTMLButtonElement>('[data-testid="set-system"]')?.click();
        });
        expect(localContainer.querySelector('[data-testid="mode"]')?.textContent).toBe('light');
        expect(document.documentElement.classList.contains('light')).toBe(true);

        // Device switches to dark mode.
        await act(async () => {
          darkMatches = true;
          for (const listener of listeners) listener();
        });
        expect(localContainer.querySelector('[data-testid="mode"]')?.textContent).toBe('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);

        // Device switches back to light mode.
        await act(async () => {
          darkMatches = false;
          for (const listener of listeners) listener();
        });
        expect(localContainer.querySelector('[data-testid="mode"]')?.textContent).toBe('light');
        expect(document.documentElement.classList.contains('light')).toBe(true);

        // With an explicit light appearance, an OS switch does not flip the consumer.
        await act(async () => {
          localContainer.querySelector<HTMLButtonElement>('[data-testid="set-light"]')?.click();
        });
        await act(async () => {
          darkMatches = true;
          for (const listener of listeners) listener();
        });
        expect(localContainer.querySelector('[data-testid="mode"]')?.textContent).toBe('light');
      } finally {
        act(() => {
          localRoot.unmount();
        });
        localContainer.remove();
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          writable: true,
          value: originalMatchMedia,
        });
      }
    });
  });
});
