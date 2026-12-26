/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, ok } from '@app/shared';
import type * as OnboardingModule from '@/features/onboarding/index.js';
import type * as SettingsModule from '@/features/settings';
import type * as ThemeModule from '@/features/theme';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  themeSettings: { themeId: 'hanko-pop', dark: false },
  setThemeSettings: vi.fn<(...args: any[]) => any>(),
  captured: null as Record<string, unknown> | null,
  onboardingState: {
    status: 'not_started',
    currentStep: 'welcome',
    completedSteps: [],
  } as unknown,
  appSettings: { settings: { explicitContent: false } } as unknown,
  readerSettings: { settings: { readingMode: 'rtl' } } as unknown,
  installedSources: [
    { id: 'mangadex', name: 'MangaDex', languages: ['en'], enabled: true },
  ] as unknown,
  fetchOnboardingState: vi.fn<() => Promise<unknown>>(),
  saveOnboardingState: vi.fn<(...args: never[]) => Promise<unknown>>(),
  fetchAppSettings: vi.fn<() => Promise<unknown>>(),
  fetchReaderSettings: vi.fn<() => Promise<unknown>>(),
  saveAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  writeReaderSettings: vi.fn<(...args: never[]) => Promise<void>>(),
  fetchProviderUiInfo: vi.fn<() => Promise<unknown>>(),
  seedContentLanguages: vi.fn<(db: unknown, tags: readonly string[]) => Promise<void>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  invalidateProviderContentQueries: vi.fn<(...args: any[]) => any>(),
  hasDesktopBridge: vi.fn<() => boolean>(),
  recipe: {
    review: null as unknown,
    ready: true,
    isLoading: false,
    error: null as string | null,
    trustedKey: null as unknown,
    prepareText: vi.fn<() => void>(),
    prepareUrl: vi.fn<() => void>(),
    prepareFile: vi.fn<() => void>(),
    trustKey: vi.fn<() => void>(),
    confirm: vi.fn<() => void>(),
    reset: vi.fn<() => void>(),
  },
  recipeClose: null as (() => void) | null,
  dialogProps: null as Record<string, unknown> | null,
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Navigate: (props: { to: string; replace?: boolean }) => (
      <div
        data-testid="navigate"
        data-to={props.to}
        data-replace={String(props.replace === true)}
      />
    ),
  };
});

vi.mock('@/features/onboarding/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof OnboardingModule>();
  return {
    ...actual,
    fetchOnboardingState: mocks.fetchOnboardingState,
    saveOnboardingState: mocks.saveOnboardingState,
    OnboardingPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="onboarding-page" />;
    },
  };
});

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    fetchAppSettings: mocks.fetchAppSettings,
    fetchReaderSettings: mocks.fetchReaderSettings,
    saveAppSettings: mocks.saveAppSettings,
    writeReaderSettings: mocks.writeReaderSettings,
  };
});

vi.mock('@/data/settings-repository', () => ({
  getAppSettings: () => Promise.resolve({ locale: 'system' }),
  seedContentLanguages: mocks.seedContentLanguages,
}));

vi.mock('@/features/theme', async (importOriginal) => {
  const actual = await importOriginal<typeof ThemeModule>();
  return { ...actual };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, fetchProviderUiInfo: mocks.fetchProviderUiInfo };
});

vi.mock('@/features/extensions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    LocalizedRecipeInstallDialog: (props: Record<string, unknown>) => {
      mocks.dialogProps = props;
      return <div data-testid="recipe-dialog" data-open={String(props.open)} />;
    },
  };
});

vi.mock('../../lib/use-recipe-install.js', () => ({
  useRecipeInstall: (_db: unknown, _client: unknown, close: () => void) => {
    mocks.recipeClose = close;
    return mocks.recipe;
  },
}));

vi.mock('../../features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: mocks.hasDesktopBridge,
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../providers/theme-provider.js', () => ({
  useTheme: () => ({
    settings: mocks.themeSettings,
    setThemeSettings: mocks.setThemeSettings,
    setThemeSaving: vi.fn<() => void>(),
  }),
}));

vi.mock('../../lib/local-db.js', () => ({ flushLocalDb: mocks.flushLocalDb }));
vi.mock('../../lib/provider-content-invalidation.js', () => ({
  invalidateProviderContentQueries: mocks.invalidateProviderContentQueries,
}));

import { onboardingQueryKeys } from '@/features/onboarding/index.js';
import { Route } from '../onboarding.lazy.js';

const OnboardingRoute = (Route.options as { component: () => JSX.Element }).component;

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } },
  });
}

function renderRoute(client = makeClient()) {
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <OnboardingRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.themeSettings = { themeId: 'hanko-pop', dark: false };
  mocks.onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };
  mocks.appSettings = { settings: { explicitContent: false } };
  mocks.readerSettings = { settings: { readingMode: 'rtl' } };
  mocks.installedSources = [{ id: 'mangadex', name: 'MangaDex', languages: ['en'], enabled: true }];
  mocks.captured = null;
  mocks.recipeClose = null;
  mocks.dialogProps = null;
  mocks.hasDesktopBridge.mockReturnValue(false);
  mocks.fetchOnboardingState.mockImplementation(async () => mocks.onboardingState);
  mocks.fetchAppSettings.mockImplementation(async () => mocks.appSettings);
  mocks.fetchReaderSettings.mockImplementation(async () => mocks.readerSettings);
  mocks.fetchProviderUiInfo.mockImplementation(async () => mocks.installedSources);
  mocks.saveOnboardingState.mockResolvedValue(ok(undefined));
  mocks.saveAppSettings.mockResolvedValue(ok(undefined));
  mocks.writeReaderSettings.mockResolvedValue(undefined);
  mocks.flushLocalDb.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('/onboarding route', () => {
  it('Given a new profile, When setup opens, Then it starts with the device language alone', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    expect(mocks.seedContentLanguages).toHaveBeenCalledWith(mocks.db, ['en']);
  });

  it('Given a finished profile, When setup opens, Then its chapter languages are left alone', async () => {
    mocks.fetchOnboardingState.mockResolvedValue({
      status: 'completed',
      currentStep: 'ready',
      completedSteps: ['welcome', 'appearance', 'reading', 'languages', 'sources', 'ready'],
      completedAt: '2026-05-23T00:00:00.000Z',
    });
    renderRoute();
    await waitFor(() => expect(screen.getByTestId('navigate')).toBeInTheDocument());
    expect(mocks.seedContentLanguages).not.toHaveBeenCalled();
  });

  it('passes resolved state and settings to the page with entry started', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    expect(mocks.captured).toMatchObject({
      themeSettings: mocks.themeSettings,
      appSettings: mocks.appSettings.settings,
      readerSettings: mocks.readerSettings.settings,
      installedSources: mocks.installedSources,
      isLoading: false,
      isError: false,
      isSaving: false,
      isDesktop: false,
    });
    expect(mocks.captured?.state).toMatchObject({
      status: 'in_progress',
      currentStep: 'welcome',
    });
  });

  it('reports loading and error states from db and queries', async () => {
    mocks.dbStatus = 'loading';
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.isLoading).toBe(true));
    expect(mocks.captured?.isError).toBe(false);
    unmount();

    mocks.dbStatus = 'error';
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    expect(mocks.captured?.isLoading).toBe(false);
  });

  it('reports onboarding and settings query failures and defaults sources to empty', async () => {
    mocks.fetchOnboardingState.mockRejectedValue(new Error('onboarding failed'));
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    unmount();

    vi.clearAllMocks();
    mocks.fetchOnboardingState.mockResolvedValue(mocks.onboardingState);
    mocks.fetchAppSettings.mockRejectedValue(new Error('app failed'));
    mocks.fetchReaderSettings.mockRejectedValue(new Error('reader failed'));
    mocks.fetchProviderUiInfo.mockResolvedValue(undefined);
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    expect(mocks.captured?.installedSources).toEqual([]);
  });

  it('applies theme changes live through setThemeSettings only (no duplicate write, no page lock)', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    const nextTheme = { themeId: 'mecha-draft', dark: false, appearance: 'light' };
    await act(async () => {
      (mocks.captured!.onThemeChange as (next: unknown) => void)(nextTheme);
    });
    expect(mocks.setThemeSettings).toHaveBeenCalledWith(nextTheme);
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(mocks.captured?.isSaving).toBe(false);
  });

  it('optimistically writes app settings and rolls back on failure', async () => {
    let resolveSave!: (value: unknown) => void;
    mocks.saveAppSettings.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSave = resolve)),
    );
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.appSettings).toBeDefined());
    const next = { explicitContent: true };
    await act(async () => {
      (mocks.captured!.onAppSettingsChange as (next: unknown) => void)(next);
    });
    await waitFor(() => expect(mocks.captured?.appSettings).toEqual(next));
    // Only the onboarding row save gates the wizard; an app-settings write does not.
    expect(mocks.captured?.isSaving).toBe(false);
    resolveSave(ok(undefined));
    await waitFor(() => expect(mocks.invalidateProviderContentQueries).toHaveBeenCalled());
    expect(invalidate).toHaveBeenCalled();

    mocks.saveAppSettings.mockResolvedValueOnce(err({ message: 'app failed' }));
    await act(async () => {
      (mocks.captured!.onAppSettingsChange as (next: unknown) => void)({ explicitContent: false });
    });
    await waitFor(() => expect(mocks.invalidateProviderContentQueries).toHaveBeenCalled());
  });

  it('optimistically writes reader settings with default fallback and rollback', async () => {
    mocks.readerSettings = undefined as never;
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    await act(async () => {
      (mocks.captured!.onReaderSettingsChange as (patch: unknown) => void)({ readingMode: 'ltr' });
    });
    await waitFor(() => expect(mocks.writeReaderSettings).toHaveBeenCalled());
    expect(mocks.captured?.readerSettings).toMatchObject({ readingMode: 'ltr' });
    unmount();

    vi.clearAllMocks();
    mocks.fetchOnboardingState.mockResolvedValue(mocks.onboardingState);
    mocks.fetchAppSettings.mockResolvedValue(mocks.appSettings);
    mocks.fetchReaderSettings.mockResolvedValue({ settings: { readingMode: 'rtl' } });
    mocks.fetchProviderUiInfo.mockResolvedValue(mocks.installedSources);
    mocks.writeReaderSettings.mockRejectedValueOnce(new Error('write failed'));
    renderRoute();
    await waitFor(() => expect(mocks.captured?.readerSettings).toBeDefined());
    await act(async () => {
      (mocks.captured!.onReaderSettingsChange as (patch: unknown) => void)({ readingMode: 'ltr' });
    });
    await waitFor(() => expect(mocks.writeReaderSettings).toHaveBeenCalled());
  });

  it('persists advance, back, edit and finish targets with replace and never navigates to extensions', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    await act(async () => {
      (mocks.captured!.onNext as () => void)();
    });
    await waitFor(() => expect(mocks.saveOnboardingState).toHaveBeenCalled());
    expect(mocks.flushLocalDb).toHaveBeenCalled();

    await act(async () => {
      (mocks.captured!.onBack as () => void)();
    });
    await waitFor(() => expect(mocks.saveOnboardingState).toHaveBeenCalledTimes(2));

    await act(async () => {
      (mocks.captured!.onEditStep as (step: string) => void)('reading');
    });
    await waitFor(() => expect(mocks.saveOnboardingState).toHaveBeenCalledTimes(3));

    await act(async () => {
      (mocks.captured!.onFinish as (target: string) => void)('/discover');
    });
    await waitFor(() =>
      expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/discover'),
    );
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-replace', 'true');
  });

  it('redirects a finished profile from /onboarding to /library once with no replay', async () => {
    mocks.onboardingState = {
      status: 'completed',
      currentStep: 'ready',
      completedSteps: ['welcome', 'appearance', 'reading', 'languages', 'sources', 'ready'],
      completedAt: '2026-05-23T00:00:00.000Z',
    };
    renderRoute();
    await waitFor(() =>
      expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/library'),
    );
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-replace', 'true');
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(screen.queryByTestId('onboarding-page')).toBeNull();
  });

  it('opens the recipe dialog over the wizard on desktop and cancel keeps the step', async () => {
    mocks.hasDesktopBridge.mockReturnValue(true);
    mocks.onboardingState = {
      status: 'in_progress',
      currentStep: 'sources',
      completedSteps: ['welcome', 'appearance', 'reading', 'languages'],
      startedAt: '2026-05-23T00:00:00.000Z',
    };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    expect(mocks.captured?.isDesktop).toBe(true);
    await waitFor(() => expect(mocks.dialogProps?.open).toBe(false));

    await act(async () => {
      (mocks.captured!.onAddSource as () => void)();
    });
    expect(mocks.dialogProps?.open).toBe(true);
    expect(mocks.captured?.state).toMatchObject({ currentStep: 'sources' });

    await act(async () => {
      (mocks.dialogProps!.onCancel as () => void)();
    });
    expect(mocks.recipe.reset).toHaveBeenCalled();
    expect(mocks.dialogProps?.open).toBe(false);
    expect(mocks.captured?.state).toMatchObject({ currentStep: 'sources' });
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(screen.queryByTestId('navigate')).toBeNull();

    await act(async () => {
      (mocks.dialogProps!.onConfirm as () => void)();
    });
    expect(mocks.recipe.confirm).toHaveBeenCalled();
  });

  it('rolls back onboarding persistence failures and invalidates', async () => {
    mocks.saveOnboardingState.mockResolvedValue(err({ message: 'save failed' }));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    await act(async () => {
      (mocks.captured!.onNext as () => void)();
    });
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(false));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: onboardingQueryKeys.all });
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('ignores callbacks when onboarding state is not loaded yet', async () => {
    mocks.fetchOnboardingState.mockImplementation(() => new Promise(() => {}));
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.state).toBeUndefined();
    expect(mocks.captured?.isLoading).toBe(true);
    await act(async () => {
      (mocks.captured!.onNext as () => void)();
      (mocks.captured!.onBack as () => void)();
      (mocks.captured!.onFinish as (target: string) => void)('/library');
    });
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(screen.queryByTestId('navigate')).toBeNull();
  });
});
