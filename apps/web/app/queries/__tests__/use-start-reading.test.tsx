import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDrizzleDb } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { toMangaId, type MangaId } from '@app/shared';

const mocks = vi.hoisted(() => ({
  fetchProviderMangaDetail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock('../provider-query-options.js', () => ({
  fetchProviderMangaDetail: mocks.fetchProviderMangaDetail,
}));

import { warmMangaDetail } from '../manga-detail-refresh.js';
import { useStartReading } from '../use-start-reading.js';

// jsdom makes `@app/db`'s module URL non-file, so point the harness at the migrations on disk.
process.env.MANGAVERSE_MIGRATIONS_FOLDER ??= join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../packages/db/migrations',
);

const FIRST = toMangaId('dev-md-11111111-1111-4111-8111-111111111111');
const SECOND = toMangaId('dev-md-22222222-2222-4222-8222-222222222222');

/** Each request hangs until its signal aborts, like a slow source. */
function hang(...args: unknown[]): Promise<never> {
  const signal = args[4] as AbortSignal;
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

const asked = () => mocks.fetchProviderMangaDetail.mock.calls.map((call) => call[2]);
const aborted = (index: number) =>
  (mocks.fetchProviderMangaDetail.mock.calls[index]![4] as AbortSignal).aborted;

function Discover({ db }: { readonly db: AppDrizzleDb }) {
  const { startingMangaId, startReading } = useStartReading(db);
  return (
    <>
      <output>{startingMangaId ?? 'idle'}</output>
      <button type="button" onClick={() => startReading(FIRST)}>
        first
      </button>
      <button type="button" onClick={() => startReading(SECOND)}>
        second
      </button>
    </>
  );
}

async function openDiscover() {
  const { db } = await createSqlJsHarness();
  const client = new QueryClient();
  const root = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: '/discover',
        component: () => <Discover db={db} />,
      }),
      createRoute({ getParentRoute: () => root, path: '/search', component: () => 'search page' }),
      createRoute({
        getParentRoute: () => root,
        path: '/manga/$id',
        // The title page's own loader takes over a request still on its way.
        loader: ({ params, abortController }) => {
          void warmMangaDetail(client, db, params.id as MangaId, {
            signal: abortController.signal,
          }).catch(() => undefined);
        },
        component: () => 'title page',
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/discover'] }),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  await screen.findByText('idle');
  const go = (path: string) =>
    act(async () => {
      router.history.push(path);
    });
  return { go };
}

describe('"Read ch. 1" on a source that is slow', () => {
  beforeEach(() => {
    mocks.fetchProviderMangaDetail.mockReset().mockImplementation(hang);
  });

  it('When another title is tapped, Then the first request stops and the second title is asked for', async () => {
    await openDiscover();
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    await vi.waitFor(() => expect(asked()).toEqual([FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'second' }));
    await vi.waitFor(() => expect(asked()).toEqual([FIRST, SECOND]));
    expect(aborted(0)).toBe(true);
    expect(aborted(1)).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent(SECOND);
  });

  it('When Discover is left, Then the request stops and another title loads', async () => {
    const { go } = await openDiscover();
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    await vi.waitFor(() => expect(asked()).toEqual([FIRST]));

    await go('/search');
    await screen.findByText('search page');
    expect(aborted(0)).toBe(true);
    await go(`/manga/${SECOND}`);
    await vi.waitFor(() => expect(asked()).toEqual([FIRST, SECOND]));
  });

  it('When Discover is left before the source is asked, Then it is never asked', async () => {
    const { go } = await openDiscover();
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    await go('/search');
    await screen.findByText('search page');
    await go(`/manga/${SECOND}`);
    await vi.waitFor(() => expect(asked()).toEqual([SECOND]));
  });

  it('When its own title page is opened, Then that page takes the request over', async () => {
    const { go } = await openDiscover();
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    await vi.waitFor(() => expect(asked()).toEqual([FIRST]));

    await go(`/manga/${FIRST}`);
    await screen.findByText('title page');
    expect(aborted(0)).toBe(false);
    expect(asked()).toEqual([FIRST]);
  });
});
