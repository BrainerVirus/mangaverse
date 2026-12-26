import type { AccountKeyStore } from '@app/db/browser';

type HeldKey = NonNullable<Awaited<ReturnType<AccountKeyStore['read']>>>;

/** What one account's row holds. No script can read the bytes of any `CryptoKey` in it. */
interface StoredKey extends HeldKey {
  /** Opens `wrapped`, the account key, when the person adds another device. */
  readonly wrapper: CryptoKey;
  readonly nonce: Uint8Array<ArrayBuffer>;
  readonly wrapped: ArrayBuffer;
}

const STORE = 'keys';

/** Its own database: the library's snapshot is exported and copied, and keys must not be. */
function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('mv-account-keys', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(new Error('Could not open key storage.'));
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error('Could not use key storage.'));
      db.close();
    };
  });
}

const load = (accountId: string) =>
  withStore<StoredKey | undefined>('readonly', (store) => store.get(accountId)).catch(
    () => undefined,
  );

/** The keys of this browser's accounts, shared by its tabs and kept when a session ends. */
export function browserKeyStore(): AccountKeyStore {
  return {
    async read(accountId) {
      const stored = await load(accountId);
      return stored && { keyNo: stored.keyNo, keys: stored.keys };
    },
    async readAccountKey(accountId) {
      const stored = await load(accountId);
      if (stored === undefined) return undefined;
      const algorithm = { name: 'AES-GCM', iv: stored.nonce };
      return new Uint8Array(await crypto.subtle.decrypt(algorithm, stored.wrapper, stored.wrapped));
    },
    async save(accountId, { keyNo, keys }, accountKey) {
      const algorithm = { name: 'AES-GCM', length: 256 };
      const wrapper = await crypto.subtle.generateKey(algorithm, false, ['encrypt', 'decrypt']);
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const wrapped = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce },
        wrapper,
        accountKey,
      );
      const row: StoredKey = { keyNo, keys, wrapper, nonce, wrapped };
      return withStore('readwrite', (store) => store.put(row, accountId)).then(
        () => true,
        () => false,
      );
    },
    async clear(accountId) {
      await withStore('readwrite', (store) => store.delete(accountId));
    },
  };
}
