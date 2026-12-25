/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import type * as Extensions from '@app/extensions';
import { createAppError, err, ok } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readRequestLog,
  recordRecipeEvent,
  setRequestRecording,
} from '@/lib/recipe-request-log.js';

import { DeveloperPage } from './DeveloperPage.js';

const mocks = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  isDesktop: false,
  flush: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  prepare: vi.fn<(...args: unknown[]) => unknown>(),
  confirm: vi.fn<(...args: unknown[]) => unknown>(),
}));
vi.mock('@/data/settings-repository', () => ({
  getAppSetting: async (_db: unknown, key: string) => mocks.settings.get(key),
  upsertAppSetting: async (_db: unknown, key: string, value: unknown) => {
    mocks.settings.set(key, value);
  },
}));
vi.mock('@app/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof Extensions>()),
  prepareRecipeInstall: mocks.prepare,
  confirmRecipeInstall: mocks.confirm,
}));
vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => 'ready',
}));
vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => mocks.isDesktop,
}));
vi.mock('@/lib/local-db.js', () => ({ flushLocalDb: mocks.flush }));
vi.mock('@/lib/provider-fetch.js', () => ({ createUserInitiatedFetch: vi.fn<() => void>() }));
vi.mock('@/lib/provider-registry.js', () => ({
  refreshRecipeProviderBindings: vi.fn<() => void>(),
}));
vi.mock('@/lib/provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlistReported: vi.fn<() => void>(),
}));

const REVIEW = {
  state: 'install',
  providerId: 'mine',
  name: 'Mine',
  version: '1.0.0',
  previousVersion: null,
  sourceUrl: 'https://mine.example',
  manifestUrl: null,
  checksum: 'a'.repeat(64),
  domains: ['mine.example'],
  permissions: ['network'],
  languages: ['es'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search'],
  update: null,
  authenticity: { status: 'unverified', reason: 'unsigned-manual' },
};

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeveloperPage />
    </QueryClientProvider>,
  );
}
const theSwitch = () => screen.findByRole('switch', { name: 'Turn on developer mode' });
const choose = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(['{}'], 'mine.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
};

beforeEach(() => {
  mocks.settings.clear();
  mocks.isDesktop = false;
  mocks.flush.mockClear();
  mocks.prepare.mockReset().mockResolvedValue(ok(REVIEW));
  mocks.confirm.mockReset().mockResolvedValue(ok(undefined));
  setRequestRecording(false);
});
afterEach(cleanup);

describe('DeveloperPage', () => {
  it('is off until the reader turns it on, and remembers it on this device', async () => {
    open();
    expect(await theSwitch()).not.toBeChecked();
    expect(screen.queryByRole('heading', { name: 'Requests' })).toBeNull();
    await userEvent.click(await theSwitch());
    expect(await screen.findByRole('heading', { name: 'Requests' })).toBeVisible();
    expect(mocks.settings.get('extensions.developer')).toBe(true);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it('lists what sources ask for while it is on', async () => {
    mocks.settings.set('extensions.developer', true);
    setRequestRecording(true);
    open();
    await screen.findByText(/Nothing yet/);
    act(() => {
      recordRecipeEvent({
        kind: 'request',
        providerId: 'kumo',
        operation: 'search',
        at: 1,
        step: 0,
        method: 'GET',
        url: 'https://kumo.example/find?q=one&token=s3cret',
        status: 403,
        durationMs: 120,
        bytes: 2_048,
        bodyPreview: 'Forbidden here',
        errorCode: 'http_error',
        errorMessage: 'HTTP 403.',
      });
    });
    const row = within(screen.getByRole('listitem'));
    expect(row.getByText('403')).toBeVisible();
    expect(row.getByText('kumo · search · 1')).toBeVisible();
    expect(row.getByText('120 ms · 2 KB')).toBeVisible();
    expect(row.getByText(/find\?q=one/)).toBeVisible();
    expect(document.body).not.toHaveTextContent('s3cret');
    await userEvent.click(row.getByText('Start of the answer'));
    expect(row.getByText('Forbidden here')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(readRequestLog()).toEqual([]);
  });

  it('only checks a recipe on the web', async () => {
    mocks.settings.set('extensions.developer', true);
    open();
    await theSwitch();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    expect(await screen.findByText('The recipe is valid')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what is wrong with a recipe', async () => {
    mocks.settings.set('extensions.developer', true);
    mocks.prepare.mockResolvedValue(
      err(createAppError({ code: 'x', message: 'Map field "title" is missing.' })),
    );
    open();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    expect(await screen.findByText('This recipe has a problem')).toBeVisible();
  });

  it('installs a recipe on desktop only after its review', async () => {
    mocks.isDesktop = true;
    mocks.settings.set('extensions.developer', true);
    open();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('mine.example')).toBeVisible();
    expect(mocks.confirm).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm install' }));
    expect(await screen.findByText('Mine is installed')).toBeVisible();
  });
});
