import type { AppDrizzleDb } from './adapter.js';
import type { ProcedureName } from './procedure-names.js';
import type * as procedures from './procedure-sources.js';

type Sources = typeof procedures;

/** Brands a handle so a routed procedure can tell it from a Drizzle database. */
export const DATA_HOST_HANDLE: unique symbol = Symbol.for('mangaverse.data-host-handle');

/**
 * What a window holds as `db` when SQLite lives in the data host (ADR 0001, decision 4).
 * Every repository call made with it runs in the host instead of in this process.
 */
export interface DataHostHandle {
  readonly [DATA_HOST_HANDLE]: true;
  call(method: string, args: readonly unknown[]): Promise<unknown>;
}

/** The `db` a feature passes to a repository: a local Drizzle database or a host handle. */
export type AppDb = AppDrizzleDb | DataHostHandle;

function isDataHostHandle(db: AppDb): db is DataHostHandle {
  return (db as Partial<DataHostHandle>)[DATA_HOST_HANDLE] === true;
}

/** A repository procedure re-typed to accept either kind of `db`. */
export type Routed<F> = F extends (db: AppDrizzleDb, ...args: infer A) => infer R
  ? (db: AppDb, ...args: A) => R
  : never;

let sources: Sources | undefined;
let loading: Promise<Sources> | undefined;

/**
 * Loads the repositories (and Drizzle) for a window that holds its own database. A window on a
 * data host never needs them, so they are a chunk of their own instead of part of the app's entry.
 * Await it before handing out a local database: every call then starts at once, and a missing
 * chunk (offline) fails the open instead of a later save. A failed load is retried.
 */
export function loadLocalProcedures(
  load: () => Promise<Sources> = () => import('./procedure-sources.js'),
): Promise<Sources> {
  loading ??= load().then(
    (loaded) => (sources = loaded),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** Wraps a repository so a host handle sends the call to the host and a database runs it here. */
export function route<K extends ProcedureName>(name: K): Routed<Sources[K]> {
  type Local = (db: AppDrizzleDb, ...args: unknown[]) => Promise<unknown>;
  const routed = (db: AppDb, ...args: unknown[]): Promise<unknown> => {
    if (isDataHostHandle(db)) return db.call(name, args);
    // Calls made before the load share one promise, so they still start in call order.
    return sources === undefined
      ? loadLocalProcedures().then((loaded) => (loaded[name] as unknown as Local)(db, ...args))
      : (sources[name] as unknown as Local)(db, ...args);
  };
  return routed as Routed<Sources[K]>;
}
