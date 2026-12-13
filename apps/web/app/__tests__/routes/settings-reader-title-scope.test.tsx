// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultReaderSettings } from '@app/shared';
import type * as SettingsModule from '@/features/settings';

const mocks = vi.hoisted(() => ({
  getTitleReaderSettingsLayers: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchReaderSettings: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  writeReaderSettings: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({ id: 'fake-db' }),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => vi.fn<() => void>(),
}));

vi.mock('@app/db', () => ({
  getTitleReaderSettingsLayers: mocks.getTitleReaderSettingsLayers,
}));

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    fetchReaderSettings: mocks.fetchReaderSettings,
    writeReaderSettings: mocks.writeReaderSettings,
  };
});

// The route coalesces writes; run them immediately so the test asserts one save.
vi.mock('../../lib/use-coalesced-settings-write.js', () => ({
  useCoalescedSettingsWrite: <T,>(write: (value: T) => void) => ({
    schedule: write,
    flush: () => {},
    cancel: () => {},
  }),
}));

import { Route } from '../../routes/settings.reader.lazy.js';

async function renderRoute(
  search: { title?: string } = { title: 'manga-1' },
): Promise<{ root: Root; container: HTMLElement }> {
  vi.spyOn(Route, 'useSearch' as never).mockReturnValue(search as never);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Route.options.component />
      </QueryClientProvider>,
    );
  });
  return { root, container };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the UI');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function toggleKeepScreenOn(container: HTMLElement): Promise<void> {
  await waitFor(() => container.querySelector('[aria-label="Keep screen on"]') !== null);
  await act(async () => {
    container.querySelector<HTMLElement>('[aria-label="Keep screen on"]')?.click();
  });
}

describe('/settings/reader?title', () => {
  beforeEach(() => {
    mocks.writeReaderSettings.mockClear();
  });

  it('Given a title page, When a setting changes, Then only the title choices are written', async () => {
    const global = getDefaultReaderSettings();
    mocks.getTitleReaderSettingsLayers.mockResolvedValue({
      global,
      overrides: { readingMode: 'rtl' },
      settings: { ...global, readingMode: 'rtl' },
    });

    const { root, container } = await renderRoute();
    const findReadingMode = () =>
      [...container.querySelectorAll('fieldset')].find(
        (field) => field.querySelector('legend')?.textContent === 'Reading mode values',
      );
    await waitFor(
      () =>
        findReadingMode()?.textContent?.includes('Effective: Right to left (title override)') ===
        true,
    );
    const readingMode = findReadingMode();
    expect(readingMode?.textContent).toContain('Stored global: Auto');
    expect(readingMode?.textContent).toContain('Title override: Right to left');
    await toggleKeepScreenOn(container);

    await waitFor(() => mocks.writeReaderSettings.mock.calls.length > 0);
    expect(mocks.writeReaderSettings).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      scope: 'title',
      mangaId: 'manga-1',
      patch: { keepScreenOn: false },
    });

    act(() => root.unmount());
  });

  it('Given a title save in flight, When the title is reset, Then the reset lands after the save', async () => {
    const global = getDefaultReaderSettings();
    mocks.getTitleReaderSettingsLayers.mockResolvedValue({
      global,
      overrides: {},
      settings: global,
    });
    let release: (() => void) | undefined;
    mocks.writeReaderSettings.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const { root, container } = await renderRoute();
    await toggleKeepScreenOn(container);
    await waitFor(() => mocks.writeReaderSettings.mock.calls.length > 0);

    await act(async () => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('Reset title settings'))
        ?.click();
    });
    expect(mocks.writeReaderSettings).toHaveBeenCalledTimes(1);

    await act(async () => {
      release?.();
      await Promise.resolve();
    });
    await waitFor(() => mocks.writeReaderSettings.mock.calls.length === 2);
    expect(mocks.writeReaderSettings).toHaveBeenNthCalledWith(2, expect.anything(), {
      scope: 'title',
      mangaId: 'manga-1',
      patch: null,
    });

    act(() => root.unmount());
  });

  it('Given the plain page, When edited and then reset, Then only scoped global commands go to the host', async () => {
    mocks.fetchReaderSettings.mockResolvedValue({
      settings: {
        ...getDefaultReaderSettings(),
        readingMode: 'vertical',
      },
    });

    const { root, container } = await renderRoute({});
    await toggleKeepScreenOn(container);

    await waitFor(() => mocks.writeReaderSettings.mock.calls.length > 0);
    expect(mocks.writeReaderSettings).toHaveBeenNthCalledWith(1, expect.anything(), {
      scope: 'global',
      patch: { keepScreenOn: false },
    });
    await act(async () => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('Reset global settings'))
        ?.click();
    });
    await waitFor(() => mocks.writeReaderSettings.mock.calls.length === 2);
    expect(mocks.writeReaderSettings).toHaveBeenNthCalledWith(2, expect.anything(), {
      scope: 'global',
      patch: null,
    });

    act(() => root.unmount());
  });
});
