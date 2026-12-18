/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  libraryCollections: vi.fn<(...args: never[]) => unknown>(),
  useLiveQuery: vi.fn<(...args: never[]) => unknown>(),
  liveResults: [] as unknown[],
}));

vi.mock('@tanstack/react-db', () => ({
  useLiveQuery: mocks.useLiveQuery,
}));

vi.mock('../../library-collections.js', () => ({
  libraryCollections: mocks.libraryCollections,
}));

import { useLibraryList } from '../use-library-list.js';
import { DEFAULT_LIBRARY_VIEW_STATE } from '../../view-state.js';

const VIEW = DEFAULT_LIBRARY_VIEW_STATE;
const subscribe = vi.fn<() => unknown>(() => () => undefined) as never;
const db = { id: 'fake-db' } as never;

const ready = (data: unknown) => ({ data, status: 'ready', isLoadingError: false });
const pending = () => ({ data: undefined, status: 'pending', isLoadingError: false });
const errored = () => ({ data: undefined, status: 'error', isLoadingError: true });
const row = (value: unknown) => ({ value });

function makeCollections() {
  return {
    items: { id: 'items-collection' },
    total: { id: 'total-collection' },
    categories: { id: 'categories-collection' },
    providers: { id: 'providers-collection' },
    loadMore: vi.fn<() => Promise<unknown>>(async () => undefined),
  };
}

function queueResults(items: unknown, total: unknown, categories: unknown, providers: unknown) {
  mocks.liveResults = [items, total, categories, providers];
}

beforeEach(() => {
  mocks.libraryCollections.mockReset();
  mocks.useLiveQuery.mockReset().mockImplementation(() => mocks.liveResults.shift());
  mocks.liveResults = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useLibraryList without a database', () => {
  it('creates no collections, queries nothing and reports loading with a no-op loadMore', async () => {
    queueResults(pending(), pending(), pending(), pending());
    const { result } = renderHook(() => useLibraryList(null, VIEW, subscribe));

    expect(mocks.libraryCollections).not.toHaveBeenCalled();
    expect(mocks.useLiveQuery).toHaveBeenCalledTimes(4);
    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);
    expect(result.current.items).toBeNull();
    expect(result.current.total).toBe(0);
    expect(result.current.hasMore).toBe(false);
    await expect(result.current.loadMore()).resolves.toBeUndefined();
  });

  it('given collections absent, the ordered builder stays undefined for every query', () => {
    queueResults(pending(), pending(), pending(), pending());
    renderHook(() => useLibraryList(null, VIEW, subscribe));

    for (const call of mocks.useLiveQuery.mock.calls) {
      const builder = (call[0] as { query?: unknown }).query;
      expect(typeof builder).toBe('function');
      const q = { from: vi.fn<(...args: never[]) => unknown>() };
      expect((builder as (arg: unknown) => unknown)(q)).toBeUndefined();
      expect(q.from).not.toHaveBeenCalled();
    }
  });
});

describe('useLibraryList with collections', () => {
  it('orders each collection by position ascending', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    queueResults(pending(), pending(), pending(), pending());
    renderHook(() => useLibraryList(db, VIEW, subscribe));

    const expected = [
      collections.items,
      collections.total,
      collections.categories,
      collections.providers,
    ];
    mocks.useLiveQuery.mock.calls.forEach((call, index) => {
      const builder = (call[0] as { query: (q: never) => unknown }).query;
      const orderBy = vi.fn<(selector: unknown, direction: unknown) => unknown>(
        (selector: unknown, direction: unknown) => ({ selector, direction }),
      );
      const from = vi.fn<() => unknown>(() => ({ orderBy }));
      const built = builder({ from } as never) as { selector: unknown; direction: string };
      expect(from).toHaveBeenCalledWith({ row: expected[index] });
      expect(orderBy).toHaveBeenCalledTimes(1);
      expect(built.direction).toBe('asc');
      expect(typeof built.selector).toBe('function');
    });
  });

  it('Given every query ready, Then it assembles page data with provider ids and reports more pages', async () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    const itemA = { entry: { id: 'e1' } };
    const itemB = { entry: { id: 'e2' } };
    const category = { id: 'cat-1', name: 'Action' };
    queueResults(
      ready([row(itemA), row(itemB)]),
      ready([row({ total: 42 })]),
      ready([row(category)]),
      ready([row({ id: 'prov-a' }), row({ id: 'prov-b' })]),
    );

    const { result } = renderHook(() => useLibraryList(db, VIEW, subscribe));

    expect(mocks.libraryCollections).toHaveBeenCalledWith(db, VIEW, subscribe);
    expect(result.current.data).toEqual({
      items: [itemA, itemB],
      total: 42,
      categories: [category],
      providers: ['prov-a', 'prov-b'],
      viewState: VIEW,
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.items).toBe(collections.items);
    expect(result.current.total).toBe(42);
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(collections.loadMore).toHaveBeenCalledTimes(1);
  });

  it('forwards a smart shelf predicate to the collections', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    queueResults(pending(), pending(), pending(), pending());
    const predicate = {
      version: 2 as const,
      match: 'all' as const,
      rules: [{ field: 'favorite' as const, op: 'is' as const, value: true }],
    };
    renderHook(() => useLibraryList(db, VIEW, subscribe, predicate));

    expect(mocks.libraryCollections).toHaveBeenCalledWith(db, VIEW, subscribe, predicate);
  });

  it('Given one query still loading, Then data stays undefined but the items collection is exposed', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    queueResults(ready([row({})]), pending(), ready([]), ready([]));

    const { result } = renderHook(() => useLibraryList(db, VIEW, subscribe));

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);
    expect(result.current.items).toBe(collections.items);
  });

  it('Given a loading error on any query, Then it reports error instead of loading', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    queueResults(ready([]), errored(), ready([]), ready([]));

    const { result } = renderHook(() => useLibraryList(db, VIEW, subscribe));

    expect(result.current.isError).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it('Given an empty total result, Then total reads zero and hasMore is false', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    queueResults(ready([row({})]), ready([]), ready([]), ready([]));

    const { result } = renderHook(() => useLibraryList(db, VIEW, subscribe));

    expect(result.current.total).toBe(0);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.data?.total).toBe(0);
  });

  it('caps hasMore at the library page maximum', () => {
    const collections = makeCollections();
    mocks.libraryCollections.mockReturnValue(collections);
    const atCap = Array.from({ length: 5000 }, () => row({}));
    queueResults(ready(atCap), ready([row({ total: 6000 })]), ready([]), ready([]));

    const atCapHook = renderHook(() => useLibraryList(db, VIEW, subscribe));
    expect(atCapHook.result.current.hasMore).toBe(false);
    atCapHook.unmount();

    const underCap = Array.from({ length: 4999 }, () => row({}));
    queueResults(ready(underCap), ready([row({ total: 6000 })]), ready([]), ready([]));
    const underHook = renderHook(() => useLibraryList(db, VIEW, subscribe));
    expect(underHook.result.current.hasMore).toBe(true);
  });
});
