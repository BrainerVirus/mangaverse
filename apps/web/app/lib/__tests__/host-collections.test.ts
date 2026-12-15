// @vitest-environment node
// A host-ordered list over a scripted change feed: which changes reload the list whole and
// which read only the rows they name.
import type { DataHostChangeEvent, RowChange } from '@app/db/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveQueryCollection, eq } from '@tanstack/db';
import {
  createHostListCollection,
  createWindowedCollection,
  type HostListOptions,
} from '../host-collections.js';

interface Row {
  readonly id: string;
  readonly label: string;
}

let ids = 0;

function feed() {
  const listeners = new Set<(event: DataHostChangeEvent) => void>();
  return {
    subscribe: (listener: (event: DataHostChangeEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (...changes: RowChange[]) => {
      for (const listener of listeners) listener({ kind: 'changes', changes });
    },
    emitEvent: (event: DataHostChangeEvent) => {
      for (const listener of listeners) listener(event);
    },
  };
}

async function listOf(
  rows: Row[],
  options: Partial<
    Pick<HostListOptions<Row>, 'refreshRow' | 'rowTable' | 'patchRows' | 'reloadDelayMs'>
  > = {},
) {
  const changes = feed();
  const host = new Map(rows.map((row) => [row.id, row]));
  const load = vi.fn<() => Promise<Row[]>>(async () => [...host.values()]);
  const refreshRow = vi.fn<(key: string) => Promise<Row | undefined>>(async (key) => host.get(key));
  ids += 1;
  const list = createHostListCollection<Row>({
    id: `host-list-${ids}`,
    load,
    keyOf: (row) => row.id,
    tables: ['library_entries', 'manga_identities'],
    subscribe: changes.subscribe,
    rowTable: 'library_entries',
    refreshRow,
    ...options,
  });
  await list.preload();
  load.mockClear();
  return { list, host, load, refreshRow, emit: changes.emit };
}

const rows: Row[] = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
];

describe('host list row refresh', () => {
  it('reads only the changed rows and keeps their place', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows);
    host.set('b', { id: 'b', label: 'Beta 2' });
    host.set('c', { id: 'c', label: 'Gamma 2' });
    emit(
      { table: 'library_entries', key: 'b', op: 'update' },
      { table: 'library_entries', key: 'c', op: 'update' },
      // Outside the list's tables: not a reason to reload.
      { table: 'chapter_read_state', key: 'chapter-1', op: 'update' },
    );
    await vi.waitFor(() => expect(list.get('c')?.value.label).toBe('Gamma 2'));

    expect(load).not.toHaveBeenCalled();
    expect(refreshRow.mock.calls.map(([key]) => key).sort()).toEqual(['b', 'c']);
    expect(list.get('b')).toMatchObject({
      key: 'b',
      position: 1,
      value: { id: 'b', label: 'Beta 2' },
    });
    expect(list.get('c')?.position).toBe(2);
  });

  it('reloads whole for a row that no longer belongs, so a bounded list is refilled', async () => {
    const { list, host, load, emit } = await listOf(rows);
    host.delete('a');
    emit({ table: 'library_entries', key: 'a', op: 'update' });
    await vi.waitFor(() => expect(list.has('a')).toBe(false));
    expect(load).toHaveBeenCalledTimes(1);
    expect([...list.keys()].sort()).toEqual(['b', 'c']);
  });

  it('reloads whole for a row it did not hold that now belongs', async () => {
    const { list, host, load, emit } = await listOf(rows);
    host.set('d', { id: 'd', label: 'Delta' });
    emit({ table: 'library_entries', key: 'd', op: 'insert' });
    await vi.waitFor(() => expect(list.get('d')?.position).toBe(3));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reloads whole for a change to another of its tables', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows);
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(
      { table: 'library_entries', key: 'a', op: 'update' },
      { table: 'manga_identities', key: 'manga-a', op: 'update' },
    );
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
    expect(refreshRow).not.toHaveBeenCalled();
  });

  it('reloads whole when its rows can move', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows, { patchRows: false });
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit({ table: 'library_entries', key: 'a', op: 'update' });
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
    expect(refreshRow).not.toHaveBeenCalled();
  });
});

describe('host list reload delay', () => {
  const DELAY = 250;
  const entryChange = (key: string): RowChange => ({
    table: 'library_entries',
    key,
    op: 'update',
  });
  const otherTable: RowChange = { table: 'manga_identities', key: 'manga-a', op: 'update' };

  async function delayed(options: Parameters<typeof listOf>[1] = {}) {
    const result = await listOf(rows, { reloadDelayMs: DELAY, ...options });
    // After the first load, which the helper awaits on the real clock.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    return result;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a burst of change batches with one load after the delay', async () => {
    const { list, host, load, emit } = await delayed();
    host.set('a', { id: 'a', label: 'Alpha 2' });
    for (let burst = 0; burst < 20; burst += 1) emit(otherTable);

    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.get('a')?.value.label).toBe('Alpha 2');

    // The next burst starts its own delay.
    emit(otherTable);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('refetches at once and cancels the reload that was waiting', async () => {
    const { list, host, load, emit } = await delayed();
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);

    await list.utils.refetch();
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.get('a')?.value.label).toBe('Alpha 2');

    await vi.advanceTimersByTimeAsync(DELAY * 4);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('patches rows at once, and schedules the reload a reshape needs', async () => {
    const { list, host, load, refreshRow, emit } = await delayed();
    host.set('b', { id: 'b', label: 'Beta 2' });
    emit(entryChange('b'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list.get('b')?.value.label).toBe('Beta 2');
    expect(refreshRow).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();

    // A row leaves the list: the patch sees it, and the reload waits out the delay.
    host.delete('a');
    emit(entryChange('a'));
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(list.has('a')).toBe(true);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.has('a')).toBe(false);
  });

  it('runs no reload after the collection stops', async () => {
    const { list, load, emit } = await delayed();
    emit(otherTable);
    await list.cleanup();

    await vi.advanceTimersByTimeAsync(DELAY * 4);
    expect(load).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a pending reload when the subscriber leaves, and runs it on return', async () => {
    const { list, host, load, emit } = await delayed();
    const reader = list.subscribeChanges(() => {});
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    reader.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(DELAY * 4);
    expect(load).not.toHaveBeenCalled();

    // A returning reader does not wait out the delay.
    const back = list.subscribeChanges(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.get('a')?.value.label).toBe('Alpha 2');
    back.unsubscribe();
  });

  it('reloads at once without a delay', async () => {
    vi.useRealTimers();
    const { list, host, load, emit } = await listOf(rows);
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('host list without readers', () => {
  const entryChange = (key: string): RowChange => ({
    table: 'library_entries',
    key,
    op: 'update',
  });
  const otherTable: RowChange = { table: 'manga_identities', key: 'manga-a', op: 'update' };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reloads on a change while a subscriber reads it', async () => {
    const { list, host, load, emit } = await listOf(rows);
    const reader = list.subscribeChanges(() => {});
    expect(list.subscriberCount).toBe(1);

    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
    reader.unsubscribe();
  });

  it('reads nothing for a burst while unwatched, and reloads once on return', async () => {
    const { list, host, load, emit } = await listOf(rows);
    list.subscribeChanges(() => {}).unsubscribe();
    expect(list.subscriberCount).toBe(0);

    host.set('a', { id: 'a', label: 'Alpha 2' });
    for (let burst = 0; burst < 20; burst += 1) emit(otherTable);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).not.toHaveBeenCalled();
    expect(list.get('a')?.value.label).toBe('Alpha');

    const back = list.subscribeChanges(() => {});
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
    back.unsubscribe();
  });

  it('starts no timer for a change while unwatched', async () => {
    const { list, load, emit } = await listOf(rows, { reloadDelayMs: 250 });
    list.subscribeChanges(() => {}).unsubscribe();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    emit(otherTable);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).not.toHaveBeenCalled();
  });

  it('marks a row change stale instead of patching it, and the return reload brings it in', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows);
    list.subscribeChanges(() => {}).unsubscribe();

    host.set('b', { id: 'b', label: 'Beta 2' });
    emit(entryChange('b'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(refreshRow).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(list.get('b')?.value.label).toBe('Beta');

    const back = list.subscribeChanges(() => {});
    await vi.waitFor(() => expect(list.get('b')?.value.label).toBe('Beta 2'));
    expect(load).toHaveBeenCalledTimes(1);
    expect(refreshRow).not.toHaveBeenCalled();
    back.unsubscribe();
  });

  it('does not reload on return when nothing changed meanwhile', async () => {
    const { list, load } = await listOf(rows);
    list.subscribeChanges(() => {}).unsubscribe();
    const back = list.subscribeChanges(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).not.toHaveBeenCalled();
    back.unsubscribe();
  });

  it('is not idle before its first subscriber: a preload still loads and reloads', async () => {
    const changes = feed();
    const host = new Map(rows.map((row) => [row.id, row]));
    const load = vi.fn<() => Promise<Row[]>>(async () => [...host.values()]);
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries', 'manga_identities'],
      subscribe: changes.subscribe,
    });
    await list.preload();
    expect(list.subscriberCount).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.size).toBe(3);

    // No reader has come yet: a change in the handoff window is not lost.
    host.set('a', { id: 'a', label: 'Alpha 2' });
    changes.emit({ table: 'manga_identities', key: 'manga-a', op: 'update' });
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('refetches while unwatched, and a change before that read needs no second one', async () => {
    const { list, host, load, emit } = await listOf(rows);
    list.subscribeChanges(() => {}).unsubscribe();

    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    await list.utils.refetch();
    expect(load).toHaveBeenCalledTimes(1);
    expect(list.get('a')?.value.label).toBe('Alpha 2');

    const back = list.subscribeChanges(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).toHaveBeenCalledTimes(1);
    back.unsubscribe();
  });

  it('reads after a change that lands while a reload is running on return', async () => {
    const { list, host, load, emit } = await listOf(rows);
    list.subscribeChanges(() => {}).unsubscribe();
    emit(otherTable);

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    load.mockImplementationOnce(async () => {
      const snapshot = [...host.values()];
      await gate;
      return snapshot;
    });
    const back = list.subscribeChanges(() => {});
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    // The running read took its snapshot before this write; the change is watched, so it reloads.
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    release();
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(2);
    back.unsubscribe();
  });

  it('drops its subscription and timers when it stops', async () => {
    const { list, load, emit } = await listOf(rows, { reloadDelayMs: 250 });
    const reader = list.subscribeChanges(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    emit(otherTable);
    expect(vi.getTimerCount()).toBe(1);

    await list.cleanup();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).not.toHaveBeenCalled();
    reader.unsubscribe();
  });

  it('removes its subscribers listener when it stops', async () => {
    const changes = feed();
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load: async () => rows,
      keyOf: (row) => row.id,
      tables: ['library_entries'],
      subscribe: changes.subscribe,
    });
    const removed = vi.fn<() => void>();
    const on = list.on.bind(list);
    const spy = vi.spyOn(list, 'on').mockImplementation((event, callback) => {
      const off = on(event, callback);
      return () => {
        if (event === 'subscribers:change') removed();
        off();
      };
    });
    await list.preload();
    expect(spy).toHaveBeenCalledWith('subscribers:change', expect.any(Function));
    expect(removed).not.toHaveBeenCalled();

    await list.cleanup();
    expect(removed).toHaveBeenCalledTimes(1);
  });
});

describe('host list failure and coalescing', () => {
  const entryChange = (key: string): RowChange => ({
    table: 'library_entries',
    key,
    op: 'update',
  });
  const otherTable: RowChange = { table: 'manga_identities', key: 'manga-a', op: 'update' };

  it('refetch before the first sync resolves without loading anything', async () => {
    const changes = feed();
    const load = vi.fn<() => Promise<Row[]>>(async () => rows);
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries'],
      subscribe: changes.subscribe,
    });

    await expect(list.utils.refetch()).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();

    await list.preload();
    expect(list.size).toBe(3);
  });

  it('a failed first load fails the collection, and a later change reloads it whole', async () => {
    const changes = feed();
    const load = vi
      .fn<() => Promise<Row[]>>()
      .mockRejectedValueOnce(new Error('load exploded'))
      .mockResolvedValue(rows);
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries', 'manga_identities'],
      subscribe: changes.subscribe,
    });

    const failure = await list.preload().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(failure).toMatchObject({ message: 'load exploded' });
    expect(list.size).toBe(0);

    changes.emit(otherTable);
    await vi.waitFor(() => expect(list.size).toBe(3));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('a failed reload after ready keeps the rows on screen and the next change recovers', async () => {
    const { list, host, load, emit } = await listOf(rows);
    load.mockRejectedValueOnce(new Error('reload exploded'));
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(list.get('a')?.value.label).toBe('Alpha');
    expect(list.size).toBe(3);

    emit(otherTable);
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
  });

  it('refetch in the same turn as a change returns the already-queued reload instead of loading twice', async () => {
    const { list, host, load, emit } = await listOf(rows);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    load.mockImplementationOnce(async () => {
      const snapshot = [...host.values()];
      await gate;
      return snapshot;
    });
    host.set('a', { id: 'a', label: 'Alpha 2' });
    emit(otherTable);

    // Same turn: the change's reload is queued but has not started, so both
    // refetches coalesce onto it instead of queueing further reads.
    const first = list.utils.refetch();
    const second = list.utils.refetch();
    expect(second).toBe(first);
    release();
    await first;

    expect(load).toHaveBeenCalledTimes(1);
    expect(list.get('a')?.value.label).toBe('Alpha 2');
  });

  it('a patch that resolves after the collection stops writes nothing', async () => {
    const { list, host, refreshRow, emit } = await listOf(rows);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    refreshRow.mockImplementationOnce(async () => {
      await gate;
      return { id: 'b', label: 'Beta 2' };
    });
    host.set('b', { id: 'b', label: 'Beta 2' });
    emit(entryChange('b'));
    await vi.waitFor(() => expect(refreshRow).toHaveBeenCalledTimes(1));

    await list.cleanup();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The stopped patch wrote nothing before teardown emptied the collection.
    expect(list.get('b')?.value.label).not.toBe('Beta 2');
  });

  it('row changes arriving in the same turn batch into one patch read', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows);
    host.set('b', { id: 'b', label: 'Beta 2' });
    host.set('c', { id: 'c', label: 'Gamma 2' });

    emit(entryChange('b'));
    emit(entryChange('c'));

    await vi.waitFor(() => expect(list.get('c')?.value.label).toBe('Gamma 2'));
    expect(refreshRow.mock.calls.map(([key]) => key)).toEqual(['b', 'c']);
    expect(load).not.toHaveBeenCalled();
  });

  it('a change for a row that is neither held nor readable patches nothing and reloads nothing', async () => {
    const { list, load, refreshRow, emit } = await listOf(rows);

    emit(entryChange('ghost'));
    await vi.waitFor(() => expect(refreshRow).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(refreshRow.mock.calls.map(([key]) => key)).toEqual(['ghost']);
    expect(load).not.toHaveBeenCalled();
    expect(list.size).toBe(3);
  });

  it('a change outside the list tables is ignored entirely', async () => {
    const { load, refreshRow, emit } = await listOf(rows);

    emit({ table: 'chapter_read_state', key: 'chapter-1', op: 'update' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(load).not.toHaveBeenCalled();
    expect(refreshRow).not.toHaveBeenCalled();
  });

  it('a resync event reloads the list whole', async () => {
    const changes = feed();
    const host = new Map(rows.map((row) => [row.id, row]));
    const load = vi.fn<() => Promise<Row[]>>(async () => [...host.values()]);
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries', 'manga_identities'],
      subscribe: changes.subscribe,
    });
    await list.preload();
    load.mockClear();

    host.set('a', { id: 'a', label: 'Alpha 2' });
    changes.emitEvent({ kind: 'resync' });

    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
  });
});

interface ChapterRow {
  readonly id: string;
  readonly mangaId: string;
  readonly index: number;
  readonly label: string;
}

function windowFeed() {
  const listeners = new Set<(event: DataHostChangeEvent) => void>();
  return {
    subscribe: (listener: (event: DataHostChangeEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (...changes: RowChange[]) => {
      for (const listener of listeners) listener({ kind: 'changes', changes });
    },
    resync: () => {
      for (const listener of listeners) listener({ kind: 'resync' });
    },
  };
}

describe('windowed host collection', () => {
  const chapterRows: ChapterRow[] = [
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `r${index}`,
      mangaId: 'm1',
      index,
      label: `Row ${index}`,
    })),
    { id: 'x0', mangaId: 'm2', index: 0, label: 'Other' },
  ];

  function windowed(rows: ChapterRow[], maxWindow = 3) {
    const changes = windowFeed();
    const host = new Map(rows.map((row) => [row.id, row]));
    const loadWindow = vi.fn<
      (request: {
        parent: string;
        limit: number;
        after?: number;
        exact?: number;
      }) => Promise<unknown>
    >(async (request: { parent: string; limit: number; after?: number; exact?: number }) => {
      const mine = rows
        .filter((row) => row.mangaId === request.parent)
        .filter((row) => host.has(row.id))
        .map((row) => host.get(row.id)!)
        .sort((left, right) => left.index - right.index);
      if (request.exact !== undefined) return mine.filter((row) => row.index === request.exact);
      const after =
        request.after === undefined ? mine : mine.filter((row) => row.index > request.after!);
      return after.slice(0, request.limit);
    });
    const loadKeys = vi.fn<(keys: readonly string[]) => Promise<unknown>>(
      async (keys: readonly string[]) =>
        keys.flatMap((key) => {
          const row = host.get(key);
          return row === undefined ? [] : [row];
        }),
    );
    ids += 1;
    const collection = createWindowedCollection<ChapterRow>({
      id: `host-window-${ids}`,
      orderField: 'index',
      parentField: 'mangaId',
      maxWindow,
      keyOf: (row) => row.id,
      loadWindow,
      loadKeys,
      table: 'chapters',
      subscribe: changes.subscribe,
    });
    return { collection, host, loadWindow, loadKeys, emit: changes.emit, resync: changes.resync };
  }

  function pageOf(collection: ReturnType<typeof createWindowedCollection<ChapterRow>>, limit = 2) {
    return createLiveQueryCollection((q) =>
      q
        .from({ c: collection })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(limit),
    );
  }

  it('loads one bounded window of one parent on demand', async () => {
    const { collection, loadWindow } = windowed(chapterRows);
    const page = pageOf(collection);

    await page.preload();

    expect(page.toArray.map((row) => row.id)).toEqual(['r0', 'r1']);
    expect(loadWindow).toHaveBeenCalledWith({ parent: 'm1', limit: 2 });
    expect(collection.size).toBeLessThanOrEqual(3);
  });

  it('a limit above the window maximum is refused before any load', async () => {
    const { collection, loadWindow } = windowed(chapterRows, 3);
    const page = pageOf(collection, 10);

    const failure = await page.preload().then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(failure).toMatchObject({ code: 'data-host.unbounded_load' });
    expect(loadWindow).not.toHaveBeenCalled();
    expect(collection.size).toBe(0);
  });

  it('a held row update patches in place without reloading the window', async () => {
    const { collection, host, loadWindow, loadKeys, emit } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadWindow.mockClear();

    host.set('r1', { id: 'r1', mangaId: 'm1', index: 1, label: 'Row 1 updated' });
    emit({ table: 'chapters', key: 'r1', op: 'update' });

    await vi.waitFor(() => expect(collection.get('r1')?.label).toBe('Row 1 updated'));
    expect(loadKeys).toHaveBeenCalledWith(['r1']);
    expect(loadWindow).not.toHaveBeenCalled();
  });

  it('deleting a held row removes it and reloads the window edge', async () => {
    const { collection, host, loadWindow, emit } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadWindow.mockClear();

    host.delete('r1');
    emit({ table: 'chapters', key: 'r1', op: 'delete' });

    await vi.waitFor(() => expect(page.toArray.map((row) => row.id)).toEqual(['r0', 'r2']));
    expect(loadWindow).toHaveBeenCalled();
  });

  it('an insert outside the window invalidates the loaded subsets', async () => {
    const { collection, host, loadWindow, loadKeys, emit } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadWindow.mockClear();

    host.set('r9', { id: 'r9', mangaId: 'm1', index: 9, label: 'Row 9' });
    emit({ table: 'chapters', key: 'r9', op: 'insert' });

    await vi.waitFor(() => expect(loadWindow).toHaveBeenCalled());
    expect(loadKeys).toHaveBeenCalledWith([]);
    expect(page.toArray.map((row) => row.id)).toEqual(['r0', 'r1']);
    expect(collection.has('r9')).toBe(false);
  });

  it('a change to another table is ignored', async () => {
    const { collection, loadWindow, loadKeys, emit } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadWindow.mockClear();
    loadKeys.mockClear();

    emit({ table: 'manga_identities', key: 'm1', op: 'update' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(loadKeys).not.toHaveBeenCalled();
    expect(loadWindow).not.toHaveBeenCalled();
  });

  it('a resync invalidates the loaded window so it reloads', async () => {
    const { collection, loadWindow, resync } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadWindow.mockClear();

    resync();

    await vi.waitFor(() => expect(loadWindow).toHaveBeenCalled());
    expect(page.toArray.map((row) => row.id)).toEqual(['r0', 'r1']);
  });

  it('a failed key reload keeps the held row and a later change recovers it', async () => {
    const { collection, host, loadKeys, emit } = windowed(chapterRows);
    const page = pageOf(collection);
    await page.preload();
    loadKeys.mockRejectedValueOnce(new Error('keys exploded'));

    host.set('r1', { id: 'r1', mangaId: 'm1', index: 1, label: 'Row 1 updated' });
    emit({ table: 'chapters', key: 'r1', op: 'update' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(collection.get('r1')?.label).toBe('Row 1');

    emit({ table: 'chapters', key: 'r1', op: 'update' });
    await vi.waitFor(() => expect(collection.get('r1')?.label).toBe('Row 1 updated'));
  });

  it('a window load that finishes after cleanup writes nothing', async () => {
    const { collection, loadWindow } = windowed(chapterRows);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    loadWindow.mockImplementation(async () => {
      await gate;
      return chapterRows.slice(0, 2);
    });
    const page = pageOf(collection);

    const loading = page.preload().catch(() => undefined);
    await vi.waitFor(() => expect(loadWindow).toHaveBeenCalledTimes(1));
    await collection.cleanup();
    release();
    await loading;

    expect(collection.size).toBe(0);
  });
});

describe('host list teardown and patch errors', () => {
  const entryChange = (key: string): RowChange => ({
    table: 'library_entries',
    key,
    op: 'update',
  });

  it('ignores a load that resolves or rejects after cleanup', async () => {
    const changes = feed();
    let resolveLoad!: (value: Row[]) => void;
    const load = vi.fn<() => Promise<Row[]>>(
      () => new Promise((resolve) => (resolveLoad = resolve)),
    );
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries'],
      subscribe: changes.subscribe,
    });
    const preload = list.preload().catch(() => undefined);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await list.cleanup();
    resolveLoad(rows);
    await preload;
    expect(list.size).toBe(0);

    let rejectLoad!: (error: unknown) => void;
    const load2 = vi.fn<() => Promise<Row[]>>(
      () => new Promise((_resolve, reject) => (rejectLoad = reject)),
    );
    ids += 1;
    const list2 = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load: load2,
      keyOf: (row) => row.id,
      tables: ['library_entries'],
      subscribe: changes.subscribe,
    });
    const preload2 = list2.preload().catch(() => undefined);
    await vi.waitFor(() => expect(load2).toHaveBeenCalledTimes(1));
    await list2.cleanup();
    rejectLoad(new Error('late failure'));
    await preload2;
    expect(list2.size).toBe(0);
  });

  it('reports a failed row patch on the ready collection and keeps the rows', async () => {
    const { list, host, load, refreshRow, emit } = await listOf(rows);
    refreshRow.mockRejectedValueOnce(new Error('row refresh failed'));
    host.set('b', { id: 'b', label: 'Beta 2' });
    emit(entryChange('b'));
    await vi.waitFor(() => expect(refreshRow).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(list.get('b')?.value.label).toBe('Beta');
    expect(load).not.toHaveBeenCalled();
  });

  it('handles subscriber counts with overlapping readers and reloads without rowTable', async () => {
    const changes = feed();
    const host = new Map(rows.map((row) => [row.id, row]));
    const load = vi.fn<() => Promise<Row[]>>(async () => [...host.values()]);
    ids += 1;
    const list = createHostListCollection<Row>({
      id: `host-list-${ids}`,
      load,
      keyOf: (row) => row.id,
      tables: ['library_entries', 'manga_identities'],
      subscribe: changes.subscribe,
    });
    await list.preload();
    load.mockClear();
    const first = list.subscribeChanges(() => {});
    const second = list.subscribeChanges(() => {});
    first.unsubscribe();
    expect(list.subscriberCount).toBe(1);
    host.set('a', { id: 'a', label: 'Alpha 2' });
    changes.emit({ table: 'manga_identities', key: 'manga-a', op: 'update' });
    await vi.waitFor(() => expect(list.get('a')?.value.label).toBe('Alpha 2'));
    expect(load).toHaveBeenCalledTimes(1);
    second.unsubscribe();
  });
});

describe('windowed host collection compound cursor and teardown', () => {
  const rowsWithIds = Array.from({ length: 4 }, (_, index) => ({
    id: `c${index}`,
    mangaId: 'm1',
    index,
    label: `Row ${index}`,
  }));

  function compound(
    loadWindow: (request: {
      parent: string;
      limit: number;
      after?: number;
      afterKey?: string;
      exact?: number;
    }) => Promise<readonly ChapterRow[]>,
    options: { pageSize?: number; maxWindow?: number } = {},
  ) {
    const changes = windowFeed();
    const loadKeys = vi.fn<(keys: readonly string[]) => Promise<readonly ChapterRow[]>>(
      async () => [],
    );
    ids += 1;
    const collection = createWindowedCollection<ChapterRow>({
      id: `host-window-${ids}`,
      orderField: 'index',
      parentField: 'mangaId',
      keyField: 'id',
      maxWindow: options.maxWindow ?? 4,
      keyOf: (row) => row.id,
      loadWindow,
      loadKeys,
      table: 'chapters',
      subscribe: changes.subscribe,
      ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
    });
    return { collection, loadKeys, emit: changes.emit };
  }

  it('walks compound-cursor pages while collecting a prefix window', async () => {
    const loadWindow = vi.fn<(...args: any[]) => any>(
      async (request: {
        parent: string;
        limit: number;
        after?: number;
        afterKey?: string;
      }): Promise<readonly ChapterRow[]> => {
        const after = request.after ?? -1;
        return rowsWithIds
          .filter((row) => row.mangaId === request.parent && row.index > after)
          .slice(0, request.limit);
      },
    );
    const { collection } = compound(loadWindow, { pageSize: 2 });
    const page = createLiveQueryCollection((q) =>
      q
        .from({ c: collection })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(3),
    );
    await page.preload();
    expect(page.toArray.map((row) => row.id)).toEqual(['c0', 'c1', 'c2']);
    expect(loadWindow.mock.calls[0]![0]).toEqual({ parent: 'm1', limit: 2 });
    expect(loadWindow.mock.calls[1]![0]).toEqual({
      parent: 'm1',
      limit: 1,
      after: 1,
      afterKey: 'c1',
    });
  });

  it('stops prefix pagination for rows without an index or with a repeating signature', async () => {
    const badRow = { id: 'bad', mangaId: 'm1', label: 'No index' } as unknown as ChapterRow;
    const badLoad = vi.fn<(...args: any[]) => any>(async () => [badRow]);
    const bad = compound(badLoad, { pageSize: 1 });
    const badPage = createLiveQueryCollection((q) =>
      q
        .from({ c: bad.collection })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(2),
    );
    await badPage.preload().catch(() => undefined);
    expect(badLoad.mock.calls.length).toBeGreaterThanOrEqual(1);

    const same = vi.fn<(...args: any[]) => any>(async () => [rowsWithIds[0]!]);
    const repeating = compound(same, { pageSize: 1 });
    const repeatPage = createLiveQueryCollection((q) =>
      q
        .from({ c: repeating.collection })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(2),
    );
    await repeatPage.preload().catch(() => undefined);
    expect(same.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('ignores key patches that finish or fail after cleanup', async () => {
    let resolveKeys!: (value: readonly ChapterRow[]) => void;
    const loadKeys = vi.fn<(keys: readonly string[]) => Promise<readonly ChapterRow[]>>(
      () => new Promise((resolve) => (resolveKeys = resolve)),
    );
    const changes = windowFeed();
    ids += 1;
    const collection = createWindowedCollection<ChapterRow>({
      id: `host-window-${ids}`,
      orderField: 'index',
      parentField: 'mangaId',
      maxWindow: 4,
      keyOf: (row) => row.id,
      loadWindow: vi.fn<(...args: any[]) => any>(async () => rowsWithIds.slice(0, 2)),
      loadKeys,
      table: 'chapters',
      subscribe: changes.subscribe,
    });
    const page = createLiveQueryCollection((q) =>
      q
        .from({ c: collection })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(2),
    );
    await page.preload();
    changes.emit({ table: 'chapters', key: 'c0', op: 'update' });
    await vi.waitFor(() => expect(loadKeys).toHaveBeenCalledTimes(1));
    await collection.cleanup();
    resolveKeys(rowsWithIds.slice(0, 1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(collection.size).toBe(0);

    let rejectKeys!: (error: unknown) => void;
    const failingKeys = vi.fn<(keys: readonly string[]) => Promise<readonly ChapterRow[]>>(
      () => new Promise((_resolve, reject) => (rejectKeys = reject)),
    );
    const changes2 = windowFeed();
    ids += 1;
    const collection2 = createWindowedCollection<ChapterRow>({
      id: `host-window-${ids}`,
      orderField: 'index',
      parentField: 'mangaId',
      maxWindow: 4,
      keyOf: (row) => row.id,
      loadWindow: vi.fn<(...args: any[]) => any>(async () => rowsWithIds.slice(0, 2)),
      loadKeys: failingKeys,
      table: 'chapters',
      subscribe: changes2.subscribe,
    });
    const page2 = createLiveQueryCollection((q) =>
      q
        .from({ c: collection2 })
        .where(({ c }) => eq(c.mangaId, 'm1'))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(2),
    );
    await page2.preload();
    changes2.emit({ table: 'chapters', key: 'c1', op: 'update' });
    await vi.waitFor(() => expect(failingKeys).toHaveBeenCalledTimes(1));
    await collection2.cleanup();
    rejectKeys(new Error('late keys failure'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(collection2.size).toBe(0);
  });

  it('refuses a where without parent or with non-string parent', async () => {
    const loadWindow = vi.fn<(...args: any[]) => any>(async () => rowsWithIds.slice(0, 1));
    const { collection } = compound(loadWindow);
    const page = createLiveQueryCollection((q) =>
      q
        .from({ c: collection })
        .where(({ c }) => eq(c.mangaId, 42 as never))
        .orderBy(({ c }) => c.index, 'asc')
        .limit(1),
    );
    const failure = await page.preload().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(failure).toMatchObject({ code: 'data-host.unbounded_load' });
    expect(loadWindow).not.toHaveBeenCalled();
  });
});
