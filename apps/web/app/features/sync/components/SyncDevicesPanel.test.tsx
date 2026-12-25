/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as ActionsModule from '../actions.js';

const mocks = vi.hoisted(() => ({
  readSyncSessions: vi.fn<(...args: never[]) => Promise<unknown>>(),
  renameCurrentSyncSession: vi.fn<(...args: never[]) => Promise<unknown>>(),
  revokeSyncSession: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('../actions.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ActionsModule>();
  return {
    ...actual,
    readSyncSessions: mocks.readSyncSessions,
    renameCurrentSyncSession: mocks.renameCurrentSyncSession,
    revokeSyncSession: mocks.revokeSyncSession,
  };
});

import { SyncDevicesPanel } from './SyncDevicesPanel.js';

const db = { id: 'db' } as never;
const config = { url: 'https://sync.test', anonKey: 'key' };

function session(overrides: Record<string, unknown> = {}) {
  return {
    sessionRef: 'ref-1',
    deviceId: 'device-1',
    label: null,
    platform: 'Desktop',
    registeredAt: '2026-12-01T00:00:00Z',
    lastSeenAt: '2026-12-15T11:59:30Z',
    status: 'active',
    revokedAt: null,
    current: false,
    ...overrides,
  };
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <SyncDevicesPanel db={db} config={config} />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

async function showDevices() {
  const { invalidate, ...utils } = renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'Show signed-in devices' }));
  return { ...utils, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readSyncSessions.mockResolvedValue({ kind: 'ready', sessions: [] });
  mocks.renameCurrentSyncSession.mockResolvedValue({ kind: 'done' });
  mocks.revokeSyncSession.mockResolvedValue({ kind: 'done' });
});

afterEach(() => {
  cleanup();
});

describe('SyncDevicesPanel', () => {
  it('waits for Show before listing sessions and shows loading then empty states', async () => {
    let resolveSessions!: (value: unknown) => void;
    mocks.readSyncSessions.mockImplementation(
      () => new Promise((resolve) => (resolveSessions = resolve)),
    );
    renderPanel();
    expect(screen.getByRole('heading', { name: 'Signed-in devices' })).toBeInTheDocument();
    expect(mocks.readSyncSessions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Show signed-in devices' }));
    expect(await screen.findByText('Loading signed-in devices…')).toBeInTheDocument();
    expect(mocks.readSyncSessions).toHaveBeenCalledWith(db, config);
    await act(async () => {
      resolveSessions({ kind: 'ready', sessions: [] });
    });
    expect(await screen.findByText(/No registered sessions yet/)).toBeInTheDocument();
  });

  it('shows session errors from the listing query', async () => {
    mocks.readSyncSessions.mockResolvedValue({ kind: 'error', message: 'sessions unavailable' });
    await showDevices();
    expect(await screen.findByRole('alert')).toHaveTextContent('sessions unavailable');
  });

  it('groups sessions by device and renders labels, current, revoked and last seen states', async () => {
    mocks.readSyncSessions.mockResolvedValue({
      kind: 'ready',
      sessions: [
        session({
          sessionRef: 'current',
          deviceId: 'd1',
          current: true,
          label: '',
          platform: 'macos',
        }),
        session({ sessionRef: 'laptop', deviceId: 'd1', label: 'Laptop', status: 'active' }),
        session({
          sessionRef: 'old',
          deviceId: 'd2',
          label: null,
          status: 'revoked',
          platform: 'unknown',
          lastSeenAt: '2026-12-01',
        }),
      ],
    });
    await showDevices();
    expect(await screen.findByText('This device · this session')).toBeInTheDocument();
    expect(screen.getByText(/Laptop/)).toBeInTheDocument();
    expect(screen.getByText(/Unnamed device/)).toBeInTheDocument();
    expect(screen.getAllByText(/Active/)).toHaveLength(2);
    expect(screen.getByText(/^macOS · .* · Active$/)).toBeInTheDocument();
    expect(screen.getByText('Dec 1, 2026 · Revoked')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Sessions on one device')).toHaveLength(2);
    expect(screen.getByLabelText('Name this device')).toHaveValue('');

    // Only non-current active sessions can be revoked.
    expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Save name' })).toBeInTheDocument();
  });

  it('confirms, cancels and completes revoking a session', async () => {
    let resolveRevoke!: (value: unknown) => void;
    mocks.revokeSyncSession.mockImplementation(
      () => new Promise((resolve) => (resolveRevoke = resolve)),
    );
    mocks.readSyncSessions
      .mockResolvedValueOnce({
        kind: 'ready',
        sessions: [
          session({ sessionRef: 'current', current: true }),
          session({ sessionRef: 'other', deviceId: 'd2', label: 'Laptop' }),
        ],
      })
      .mockResolvedValue({
        kind: 'ready',
        sessions: [session({ sessionRef: 'current', current: true })],
      });
    await showDevices();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    expect(screen.getByRole('button', { name: 'Confirm revoke' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Confirm revoke' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(mocks.revokeSyncSession).toHaveBeenCalledWith(db, config, 'other'));
    expect(screen.getByRole('button', { name: 'Confirm revoke' })).toBeDisabled();
    await act(async () => {
      resolveRevoke({ kind: 'done' });
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Confirm revoke' })).toBeNull(),
    );
  });

  it('surfaces revoke errors and refreshes on failure', async () => {
    mocks.revokeSyncSession.mockResolvedValue({ kind: 'error', message: 'cannot revoke' });
    mocks.readSyncSessions.mockResolvedValue({
      kind: 'ready',
      sessions: [
        session({ sessionRef: 'current', current: true }),
        session({ sessionRef: 'other', deviceId: 'd2', label: 'Laptop' }),
      ],
    });
    const { invalidate } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Show signed-in devices' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot revoke');
    expect(invalidate).toHaveBeenCalled();
  });

  it('renames the current device and ignores blank names', async () => {
    mocks.renameCurrentSyncSession.mockResolvedValueOnce({ kind: 'done' });
    mocks.readSyncSessions.mockResolvedValue({
      kind: 'ready',
      sessions: [session({ sessionRef: 'current', current: true, label: 'Old name' })],
    });
    await showDevices();
    const input = await screen.findByLabelText('Name this device');
    expect(input).toHaveValue('Old name');
    const form = input.closest('form')!;

    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(form);
    expect(mocks.renameCurrentSyncSession).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'Studio laptop' } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(mocks.renameCurrentSyncSession).toHaveBeenCalledWith(db, config, 'Studio laptop'),
    );
  });

  it('surfaces rename errors', async () => {
    mocks.renameCurrentSyncSession.mockResolvedValue({ kind: 'error', message: 'rename failed' });
    mocks.readSyncSessions.mockResolvedValue({
      kind: 'ready',
      sessions: [session({ sessionRef: 'current', current: true })],
    });
    await showDevices();
    const input = await screen.findByLabelText('Name this device');
    fireEvent.change(input, { target: { value: 'New' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('rename failed');
  });
});
