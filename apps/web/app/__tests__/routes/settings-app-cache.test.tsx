// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createAppError, err, getDefaultAppSettings, ok } from '@app/shared';
import type { fetchAppSettings } from '@/features/settings/fetch-app-settings.js';
import type { saveAppSettings } from '@/features/settings/save-app-settings.js';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetchAppSettings>(),
  save: vi.fn<typeof saveAppSettings>(),
}));
vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => vi.fn<() => void>(),
}));
vi.mock('@app/cache', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getCoverCacheUsage: async () => ({ totalBytes: 0 }),
}));
vi.mock('@/features/settings', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  fetchAppSettings: mocks.fetch,
  saveAppSettings: mocks.save,
}));
import { Route } from '../../routes/settings.app.lazy.js';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const findSpace = () => screen.findByRole('slider', { name: 'Space for covers and pages' });

describe('space for covers', () => {
  it('saves the chosen size and shows it again', async () => {
    let durable = getDefaultAppSettings();
    mocks.fetch.mockImplementation(async () => ({ settings: durable }));
    mocks.save.mockImplementation(async (_db, settings) => {
      durable = settings;
      return ok(undefined);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <Route.options.component />
      </QueryClientProvider>,
    );
    const space = await findSpace();
    expect(space.getAttribute('aria-valuetext')).toBe('500 MB');
    fireEvent.keyDown(space, { key: 'ArrowLeft' });
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.keyUp(space, { key: 'ArrowLeft' });
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(durable.imageCacheLimitBytes).toBe(250 * 1024 * 1024);
    view.unmount();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Route.options.component />
      </QueryClientProvider>,
    );
    expect((await findSpace()).getAttribute('aria-valuetext')).toBe('250 MB');
  });

  it('Given a size that was not saved, When Retry is pressed, Then that size is sent again', async () => {
    const durable = getDefaultAppSettings();
    mocks.fetch.mockResolvedValue({ settings: durable });
    mocks.save.mockResolvedValueOnce(
      err(createAppError({ code: 'storage.error', message: 'storage unavailable' })),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Route.options.component />
      </QueryClientProvider>,
    );
    const space = await findSpace();
    fireEvent.keyDown(space, { key: 'ArrowRight' });
    fireEvent.keyUp(space, { key: 'ArrowRight' });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(durable.imageCacheLimitBytes).toBe(524288000);
    // The saved size is read back after the failure; Retry must not send that one.
    await waitFor(() => expect(mocks.fetch.mock.calls.length).toBeGreaterThan(1));
    mocks.save.mockResolvedValueOnce(ok(undefined));
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    const sent = mocks.save.mock.calls.map(([, settings]) => settings.imageCacheLimitBytes);
    expect(sent[0]).toBeGreaterThan(durable.imageCacheLimitBytes);
    expect(sent[1]).toBe(sent[0]);
  });
});
