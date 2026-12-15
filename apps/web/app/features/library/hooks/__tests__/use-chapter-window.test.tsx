/**
 * @vitest-environment jsdom
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ChapterCollectionModule from '../../chapter-collection.js';

const mocks = vi.hoisted(() => ({
  useLiveQuery: vi.fn<(...args: any[]) => any>(),
  createChapterWindowCollection: vi.fn<(...args: any[]) => any>(),
  subscribeToLocalChanges: vi.fn<(cb: () => void) => () => void>(() => () => {}),
  live: { data: undefined, status: 'ready', isLoadingError: false } as Record<string, unknown>,
}));

vi.mock('@tanstack/react-db', () => ({ useLiveQuery: mocks.useLiveQuery }));
vi.mock('../../chapter-collection.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ChapterCollectionModule>();
  return { ...actual, createChapterWindowCollection: mocks.createChapterWindowCollection };
});
vi.mock('../../../lib/local-db.js', () => ({
  subscribeToLocalChanges: mocks.subscribeToLocalChanges,
}));

import { useChapterWindow } from '../use-chapter-window.js';

beforeEach(() => {
  mocks.useLiveQuery.mockReset().mockImplementation(() => mocks.live);
  mocks.createChapterWindowCollection.mockReset().mockImplementation((_db, _subscribe, id) => ({
    id,
  }));
  mocks.live = { data: undefined, status: 'pending', isLoadingError: false };
});

describe('useChapterWindow', () => {
  it('returns an empty pending state and skips collections without a database', () => {
    const { result } = renderHook(() =>
      useChapterWindow({
        db: null,
        mangaId: 'm1' as never,
        mappingId: undefined,
        languages: undefined,
      }),
    );
    expect(mocks.createChapterWindowCollection).not.toHaveBeenCalled();
    expect(result.current).toEqual({ rows: [], isLoading: false, isError: false });

    const builder = (mocks.useLiveQuery.mock.calls[0]![0] as { query: (q: unknown) => unknown })
      .query;
    const q = { from: vi.fn<(...args: any[]) => any>() };
    expect(builder(q)).toBeUndefined();
    expect(q.from).not.toHaveBeenCalled();
  });

  it('skips collections and loading when disabled', () => {
    const { result } = renderHook(() =>
      useChapterWindow({
        db: { id: 'db' } as never,
        mangaId: 'm1' as never,
        mappingId: undefined,
        languages: undefined,
        enabled: false,
      }),
    );
    expect(mocks.createChapterWindowCollection).not.toHaveBeenCalled();
    expect(result.current).toEqual({ rows: [], isLoading: false, isError: false });
  });

  it('returns rows and error state from the live query', () => {
    const rows = [{ id: 'c1' }];
    mocks.live = { data: rows, status: 'ready', isLoadingError: false };
    const { result, rerender } = renderHook(() =>
      useChapterWindow({
        db: { id: 'db-rows' } as never,
        mangaId: 'm1' as never,
        mappingId: undefined,
        languages: undefined,
      }),
    );
    expect(result.current).toEqual({ rows, isLoading: false, isError: false });

    mocks.live = { data: rows, status: 'error', isLoadingError: true };
    rerender();
    expect(result.current).toEqual({ rows, isLoading: false, isError: true });

    mocks.live = { data: null, status: 'ready', isLoadingError: false };
    rerender();
    expect(result.current).toEqual({ rows: [], isLoading: false, isError: false });
  });

  it('caches collections per db and key while varying mapping and languages', () => {
    const db = { id: 'db-cache' } as never;
    const call = (overrides: Record<string, unknown> = {}) =>
      renderHook(() =>
        useChapterWindow({
          db,
          mangaId: 'm1' as never,
          mappingId: undefined,
          languages: undefined,
          ...overrides,
        }),
      );

    call();
    call();
    expect(mocks.createChapterWindowCollection).toHaveBeenCalledTimes(1);
    call({ mappingId: 'map-1' });
    call({ mappingId: 'map-1' });
    expect(mocks.createChapterWindowCollection).toHaveBeenCalledTimes(2);
    call({ mappingId: 'map-1', languages: ['en', 'ja'] });
    call({ mappingId: 'map-1', languages: ['en'] });
    expect(mocks.createChapterWindowCollection).toHaveBeenCalledTimes(4);
    call({ languages: ['en'] });
    expect(mocks.createChapterWindowCollection).toHaveBeenCalledTimes(5);

    const options = mocks.createChapterWindowCollection.mock.calls.map((args) => ({
      id: args[2],
      options: args[3],
    }));
    expect(options.find((entry) => entry.id?.includes('"m1","map-1","en,ja"]'))?.options).toEqual({
      mappingId: 'map-1',
      languages: ['en', 'ja'],
    });
    expect(options.find((entry) => entry.id?.includes('"m1","","*"]'))?.options).toEqual({});

    const otherDb = { id: 'db-other' };
    renderHook(() =>
      useChapterWindow({
        db: otherDb as never,
        mangaId: 'm1' as never,
        mappingId: undefined,
        languages: undefined,
      }),
    );
    expect(mocks.createChapterWindowCollection).toHaveBeenCalledTimes(6);
    const lastId = mocks.createChapterWindowCollection.mock.calls[5]![2] as string;
    const firstId = mocks.createChapterWindowCollection.mock.calls[0]![2] as string;
    expect(lastId).not.toBe(firstId);
    expect(lastId).toContain('chapters-window:');
  });

  it('builds the filtered, ordered and limited live query', () => {
    renderHook(() =>
      useChapterWindow({
        db: { id: 'db-query' } as never,
        mangaId: 'm1' as never,
        mappingId: 'map-1' as never,
        languages: ['en'],
      }),
    );
    const builder = (mocks.useLiveQuery.mock.calls[0]![0] as { query: (q: unknown) => unknown })
      .query;
    const limit = vi.fn<(...args: any[]) => any>(() => 'limited');
    const orderBy2 = vi.fn<(...args: any[]) => any>(() => ({ limit }));
    const orderBy1 = vi.fn<(...args: any[]) => any>(() => ({ orderBy: orderBy2 }));
    const where = vi.fn<(...args: any[]) => any>(() => ({ orderBy: orderBy1 }));
    const from = vi.fn<(...args: any[]) => any>(() => ({ where }));
    const built = builder({ from });
    expect(built).toBe('limited');
    expect(from).toHaveBeenCalledWith({
      chapter: { id: expect.stringContaining('chapters-window:') },
    });
    expect(where).toHaveBeenCalledTimes(1);
    const predicate = where.mock.calls[0]![0] as (input: unknown) => unknown;
    expect(typeof predicate).toBe('function');
    expect(predicate({ chapter: { mangaId: 'm1' } })).toBeTruthy();
    expect(orderBy1).toHaveBeenCalledTimes(1);
    expect(orderBy2).toHaveBeenCalledWith(expect.any(Function), 'asc');
    const idSelector = orderBy2.mock.calls[0]![0] as (arg: { chapter: { id: string } }) => string;
    expect(idSelector({ chapter: { id: 'c1' } })).toBe('c1');
    expect(orderBy1.mock.calls[0]![1]).toBe('asc');
    expect(limit).toHaveBeenCalledWith(expect.any(Number));
  });
});
