/**
 * The IndexedDB surface `saved-results` uses, in memory: a store keyed by `key`, one compound
 * index read through a key cursor, and transactions that commit once no request is left.
 * Real engines are covered by `e2e-production/saved-results.spec.ts`.
 */
type Row = Record<string, unknown> & { readonly key: string };
type IndexKey = readonly [string, number, number];

interface FakeRequest {
  result: unknown;
  onsuccess: (() => void) | null;
}

export interface FakeIndexedDb {
  readonly rows: Map<string, Row>;
  /** Makes every open fail (`refuse`) or never answer (`hang`). */
  mode: 'ok' | 'refuse' | 'hang';
  /** Makes every write abort, as a full disk does. */
  full: boolean;
}

const byIndex = (left: IndexKey, right: IndexKey) =>
  left[0].localeCompare(right[0]) || left[1] - right[1] || left[2] - right[2];

export function installFakeIndexedDb(): FakeIndexedDb {
  const fake: FakeIndexedDb = { rows: new Map(), mode: 'ok', full: false };

  const transaction = () => {
    const undo = new Map(fake.rows);
    let open = 0;
    const tx = {
      error: null as Error | null,
      oncomplete: null as (() => void) | null,
      onabort: null as (() => void) | null,
      objectStore: () => store,
    };
    const settle = () => {
      if (open > 0) return;
      open = -1;
      queueMicrotask(() => tx.oncomplete?.());
    };
    const fire = (request: FakeRequest) => {
      open += 1;
      queueMicrotask(() => {
        request.onsuccess?.();
        open -= 1;
        settle();
      });
      return request;
    };
    const answer = (result: unknown) => fire({ result, onsuccess: null });
    const store = {
      get: (key: string) => answer(fake.rows.get(key)),
      put: (row: Row) => {
        if (fake.full) {
          open += 1;
          queueMicrotask(() => {
            fake.rows.clear();
            for (const [key, value] of undo) fake.rows.set(key, value);
            tx.error = new Error('QuotaExceededError');
            tx.onabort?.();
          });
          return;
        }
        fake.rows.set(row.key, row);
        answer(row.key);
      },
      delete: (key: string) => {
        fake.rows.delete(key);
        return answer(undefined);
      },
      clear: () => {
        fake.rows.clear();
        return answer(undefined);
      },
      index: () => ({
        openKeyCursor: (range: { readonly kind: string }, direction?: string) => {
          const found = [...fake.rows.values()]
            .map((row) => ({
              key: [row['kind'], row['savedAt'], row['size']] as unknown as IndexKey,
              primaryKey: row.key,
            }))
            .filter(({ key }) => key[0] === range.kind)
            .sort((left, right) => byIndex(left.key, right.key));
          if (direction === 'prev') found.reverse();
          const request: FakeRequest = { result: null, onsuccess: null };
          const step = (at: number) => {
            const entry = found[at];
            request.result =
              entry === undefined ? null : { ...entry, continue: () => step(at + 1) };
            fire(request);
          };
          step(0);
          return request;
        },
      }),
    };
    return tx;
  };

  const database = { transaction, close: () => undefined };
  Reflect.set(globalThis, 'indexedDB', {
    open: () => {
      const request = {
        result: database,
        error: null as Error | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null,
      };
      if (fake.mode !== 'hang') {
        queueMicrotask(() => {
          if (fake.mode === 'ok') return request.onsuccess?.();
          request.error = new Error('denied');
          return request.onerror?.();
        });
      }
      return request;
    },
  });
  Reflect.set(globalThis, 'IDBKeyRange', {
    bound: ([kind]: readonly [string]) => ({ kind }),
  });
  return fake;
}

export function removeFakeIndexedDb(): void {
  Reflect.deleteProperty(globalThis, 'indexedDB');
  Reflect.deleteProperty(globalThis, 'IDBKeyRange');
}
