import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { LocalDbProvider } from '../local-db-provider.js';

const { external } = vi.hoisted(() => ({
  external: { onChange: null as ((db: unknown) => void) | null },
}));

vi.mock('../../lib/local-db.js', () => ({
  getLocalDb: async () => ({ id: 'fake-db' }),
  resetLocalDb: vi.fn<() => void>(),
  flushLocalDb: vi.fn<() => Promise<void>>(async () => {}),
  setPersistenceErrorHandler: vi.fn<(handler: unknown) => void>(),
  watchLocalDbForExternalChanges: (onChange: (db: unknown) => void) => {
    external.onChange = onChange;
    return () => {};
  },
}));

vi.mock('../../lib/first-party-providers.js', () => ({
  installFirstPartyProviders: vi.fn<() => Promise<void>>(async () => {}),
}));

const fetches = { local: 0, provider: 0 };

function Probe() {
  useQuery({
    queryKey: ['local-read'],
    queryFn: async () => {
      fetches.local += 1;
      return 1;
    },
  });
  useQuery({
    queryKey: ['provider-read'],
    queryFn: async () => {
      fetches.provider += 1;
      return 1;
    },
    meta: { providerNetwork: true },
  });
  return null;
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('LocalDbProvider change invalidation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    external.onChange = null;
    fetches.local = 0;
    fetches.provider = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('Given a local change, When the handle is swapped, Then database reads refetch and provider-network reads do not', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <LocalDbProvider>
            <Probe />
          </LocalDbProvider>
        </QueryClientProvider>,
      );
    });
    await flush();
    await expect.poll(() => fetches.provider).toBe(1);
    await expect.poll(() => typeof external.onChange, { timeout: 5_000 }).toBe('function');
    expect(fetches.local).toBe(1);

    await act(async () => {
      external.onChange?.({ id: 'fake-db' });
    });
    await flush();

    // The local read converges against the changed database; the provider call does
    // not, because its own failure would be the change that triggered it (#491).
    expect(fetches.local).toBe(2);
    expect(fetches.provider).toBe(1);
  });
});
