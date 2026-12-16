// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { usePaletteRecentTargets } from '../usePaletteRecentTargets.js';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready',
  read: vi.fn<() => Promise<readonly { id: string }[]>>(),
  record: vi.fn<(db: unknown, target: { id: string }) => Promise<readonly { id: string }[]>>(),
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../palette-recent-targets.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    readPaletteRecentTargets: mocks.read,
    recordPaletteRecentTarget: mocks.record,
  };
});

import { addRecentPaletteTarget } from '../palette-recent-targets.js';

function setup(enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePaletteRecentTargets(enabled), { wrapper });
}

beforeEach(() => {
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.read.mockReset().mockResolvedValue([]);
  mocks.record.mockReset().mockImplementation(async (_db, target) => [target]);
});

describe('usePaletteRecentTargets', () => {
  it('reads ids while open and records only the target id optimistically', async () => {
    mocks.read.mockResolvedValue([{ id: 'nav-library' }]);
    mocks.record.mockResolvedValue([{ id: 'check-updates' }, { id: 'nav-library' }]);
    const { result } = setup();
    await waitFor(() => expect(result.current.targets).toEqual([{ id: 'nav-library' }]));

    await act(async () => {
      result.current.record({ id: 'check-updates' });
    });
    expect(mocks.record).toHaveBeenCalledWith(mocks.db, { id: 'check-updates' });
    await waitFor(() =>
      expect(result.current.targets).toEqual([{ id: 'check-updates' }, { id: 'nav-library' }]),
    );
    expect(addRecentPaletteTarget(result.current.targets, { id: 'nav-library' })).toEqual([
      { id: 'nav-library' },
      { id: 'check-updates' },
    ]);
  });

  it('does not touch the database while the palette is closed or the db is not ready', async () => {
    const closed = setup(false);
    expect(closed.result.current.targets).toEqual([]);
    expect(mocks.read).not.toHaveBeenCalled();
    closed.unmount();

    mocks.dbStatus = 'loading';
    const loading = setup(true);
    expect(loading.result.current.targets).toEqual([]);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
