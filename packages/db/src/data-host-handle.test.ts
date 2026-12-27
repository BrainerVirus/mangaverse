import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DATA_HOST_HANDLE, type AppDb, type DataHostHandle } from './data-host-handle.js';

const evaluated = vi.fn<() => void>();
const calls: string[] = [];

function registerProcedureMock(): void {
  vi.doMock('./procedure-sources.js', () => {
    evaluated();
    return {
      getAppSetting: async (_db: unknown, key: string) => {
        calls.push(`get ${key}`);
        return key;
      },
      upsertAppSetting: async (_db: unknown, key: string) => {
        calls.push(`put ${key}`);
      },
    };
  });
}

beforeEach(() => {
  registerProcedureMock();
});

afterEach(() => {
  vi.resetModules();
  evaluated.mockClear();
  calls.length = 0;
});

const localDb = {} as AppDb;

it('Given a host handle, When a procedure runs, Then the repositories are never loaded', async () => {
  const { route } = await import('./data-host-handle.js');
  const call = vi.fn<DataHostHandle['call']>(async () => 'from host');
  const handle: DataHostHandle = { [DATA_HOST_HANDLE]: true, call };
  await expect(route('getAppSetting')(handle, 'theme')).resolves.toBe('from host');
  expect(call).toHaveBeenCalledWith('getAppSetting', ['theme']);
  expect(evaluated).not.toHaveBeenCalled();
});

it('Given a local database, When calls start before the load, Then they run in call order', async () => {
  const { route } = await import('./data-host-handle.js');
  const put = route('upsertAppSetting')(localDb, 'a', 1);
  const get = route('getAppSetting')(localDb, 'b');
  await Promise.all([put, get]);
  expect(calls).toEqual(['put a', 'get b']);
});

it('Given loaded repositories, When a procedure is called, Then it starts at once', async () => {
  const { loadLocalProcedures, route } = await import('./data-host-handle.js');
  await loadLocalProcedures();
  void route('getAppSetting')(localDb, 'now');
  expect(calls).toEqual(['get now']);
});

it('Given a failed repository load, When retried, Then the cleared slot loads and runs procedures', async () => {
  const { loadLocalProcedures, route } = await import('./data-host-handle.js');
  await expect(
    loadLocalProcedures(() => Promise.reject(new Error('chunk load failed'))),
  ).rejects.toThrow('chunk load failed');
  expect(evaluated).not.toHaveBeenCalled();

  await expect(loadLocalProcedures()).resolves.toBeDefined();
  await expect(route('getAppSetting')(localDb, 'retried')).resolves.toBe('retried');
  expect(evaluated).toHaveBeenCalledTimes(1);
  expect(calls).toEqual(['get retried']);
});
