/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, ok } from '@app/shared';
import type * as OnboardingModule from '@/features/onboarding/index.js';
import type * as SettingsModule from '@/features/settings';
import type * as ThemeModule from '@/features/theme';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  themeSettings: { themeId: 'ink', dark: true },
  setThemeSettings: vi.fn<(...args: any[]) => any>(),
  setThemeSaving: vi.fn<(...args: any[]) => any>(),
  captured: null as Record<string, unknown> | null,
  onboardingState: {
    status: 'not_started',
    currentStep: 'welcome',
    completedSteps: [],
  } as unknown,
  appSettings: { settings: { explicitContent: false } } as unknown,
  readerSettings: { settings: { readingMode: 'rtl' } } as unknown,
  installedSources: [{ id: 'src', name: 'Source', languages: ['en'] }] as unknown,
  fetchStateError: null as Error | null,
  appError: null as Error | null,
  readerError: null as Error | null,
  fetchOnboardingState: vi.fn<() => Promise<unknown>>(),
  saveOnboardingState: vi.fn<(...args: never[]) => Promise<unknown>>(),
  fetchAppSettings: vi.fn<() => Promise<unknown>>(),
  fetchReaderSettings: vi.fn<() => Promise<unknown>>(),
  saveAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  writeReaderSettings: vi.fn<(...args: never[]) => Promise<void>>(),
  fetchProviderUiInfo: vi.fn<() => Promise<unknown>>(),
  saveThemeSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  invalidateProviderContentQueries: vi.fn<(...args: any[]) => any>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    useNavigate: () => mocks.navigate,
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

vi.mock('@/features/theme', async (importOriginal) => {
  const actual = await importOriginal<typeof ThemeModule>();
  return {
    ...actual,
    saveThemeSettings: mocks.saveThemeSettings,
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, fetchProviderUiInfo: mocks.fetchProviderUiInfo };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../providers/theme-provider.js', () => ({
  useTheme: () => ({
    settings: mocks.themeSettings,
    setThemeSettings: mocks.setThemeSettings,
    setThemeSaving: mocks.setThemeSaving,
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
  mocks.navigate.mockResolvedValue(undefined);
  mocks.themeSettings = { themeId: 'ink', dark: true };
  mocks.onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };
  mocks.appSettings = { settings: { explicitContent: false } };
  mocks.readerSettings = { settings: { readingMode: 'rtl' } };
  mocks.installedSources = [{ id: 'src', name: 'Source', languages: ['en'] }];
  mocks.captured = null;
  mocks.fetchOnboardingState.mockImplementation(async () => mocks.onboardingState);
  mocks.fetchAppSettings.mockImplementation(async () => mocks.appSettings);
  mocks.fetchReaderSettings.mockImplementation(async () => mocks.readerSettings);
  mocks.fetchProviderUiInfo.mockImplementation(async () => mocks.installedSources);
  mocks.saveOnboardingState.mockResolvedValue(ok(undefined));
  mocks.saveAppSettings.mockResolvedValue(ok(undefined));
  mocks.writeReaderSettings.mockResolvedValue(undefined);
  mocks.saveThemeSettings.mockResolvedValue(ok(undefined));
  mocks.flushLocalDb.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('/onboarding route', () => {
  it('passes resolved state and settings to the page', async () => {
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

  it('reports onboarding and settings query failures', async () => {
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

  it('persists theme changes, shows saving and settles the theme flag', async () => {
    let resolveSave!: (value: unknown) => void;
    mocks.saveThemeSettings.mockImplementation(
      () => new Promise((resolve) => (resolveSave = resolve)),
    );
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    const nextTheme = { themeId: 'paper', dark: false };
    await act(async () => {
      (mocks.captured!.onThemeChange as (next: unknown) => void)(nextTheme);
    });
    expect(mocks.setThemeSettings).toHaveBeenCalledWith(nextTheme);
    expect(mocks.setThemeSaving).toHaveBeenCalledWith(true);
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(true));
    resolveSave(ok(undefined));
    await waitFor(() => expect(mocks.setThemeSaving).toHaveBeenLastCalledWith(false));
    expect(mocks.flushLocalDb).toHaveBeenCalled();
  });

  it('does not flush theme on save failure', async () => {
    mocks.saveThemeSettings.mockResolvedValue(err({ message: 'theme failed' }));
    renderRoute();
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    await act(async () => {
      (mocks.captured!.onThemeChange as (next: unknown) => void)({ themeId: 'x', dark: false });
    });
    await waitFor(() => expect(mocks.setThemeSaving).toHaveBeenLastCalledWith(false));
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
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
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(true));
    resolveSave(ok(undefined));
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(false));
    expect(mocks.invalidateProviderContentQueries).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalled();

    mocks.saveAppSettings.mockResolvedValueOnce(err({ message: 'app failed' }));
    await act(async () => {
      (mocks.captured!.onAppSettingsChange as (next: unknown) => void)({ explicitContent: false });
    });
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(false));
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
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(false));
  });

  it('advances, retreats, skips, finishes and installs while persisting', async () => {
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
    await waitFor(() => expect(mocks.captured?.isSaving).toBe(false));

    await act(async () => {
      (mocks.captured!.onSkip as () => void)();
    });
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library', replace: true }),
    );

    await act(async () => {
      (mocks.captured!.onFinish as () => void)();
    });
    await waitFor(() => expect(mocks.saveOnboardingState).toHaveBeenCalledTimes(4));

    await act(async () => {
      (mocks.captured!.onInstallProvider as () => void)();
    });
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/extensions',
        search: { install: true },
      }),
    );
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

  it('walks a completed profile replay without saving its in-progress steps', async () => {
    const client = makeClient();
    client.setQueryData(onboardingQueryKeys.state(), {
      status: 'completed',
      currentStep: 'finish',
      completedSteps: ['welcome'],
    });
    renderRoute(client);
    await waitFor(() => expect(mocks.captured?.state).toBeDefined());
    expect(mocks.captured?.state).toMatchObject({ status: 'in_progress', currentStep: 'welcome' });
    await act(async () => {
      (mocks.captured!.onNext as () => void)();
    });
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(client.getQueryData(onboardingQueryKeys.entry())).toMatchObject({
      status: 'in_progress',
      currentStep: 'theme',
      completedSteps: ['welcome'],
    });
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
      (mocks.captured!.onSkip as () => void)();
      (mocks.captured!.onFinish as () => void)();
      (mocks.captured!.onInstallProvider as () => void)();
    });
    expect(mocks.saveOnboardingState).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
