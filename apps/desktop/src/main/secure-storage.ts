import { err, ok, type AppResult } from '@app/shared';
import {
  isValidSecureStorageKey,
  platformInvalidUrl,
  platformIoFailed,
  platformSecureStorageUnavailable,
} from '@app/platform';
import { z } from 'zod';

// Electron 45 deprecates the synchronous safeStorage calls (removed in 46); the async pair
// uses the same per-platform key stores and can read what the sync calls wrote.
export interface ElectronSafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(
    encrypted: Buffer,
  ): Promise<{ readonly result: string; readonly shouldReEncrypt?: boolean }>;
}

/** A value only this process uses, so a successful roundtrip proves the key store works. */
const PROBE_PLAINTEXT = 'mangaverse-secure-storage-probe';

/**
 * Whether the OS key store can really encrypt and decrypt, remembered for the process.
 *
 * `isAsyncEncryptionAvailable()` is optimistic in Electron 45: with a restricted keychain it
 * still resolves true and the first encrypt or decrypt then fails (`errSecItemNotFound`), so
 * probing availability alone would report a working store and turn every real failure into
 * `platform.io-failed`. One encrypt/decrypt roundtrip of a known value is the actual contract,
 * and it is cached because the async encryptor itself initializes once after ready.
 */
export function createSecureStorageProbe(
  safeStorage: ElectronSafeStorageLike,
): () => Promise<boolean> {
  let cached: Promise<boolean> | undefined;
  // A rejected roundtrip is "unavailable", not an I/O error: this is the availability check.
  const probe = (): Promise<boolean> =>
    safeStorage
      .isAsyncEncryptionAvailable()
      .then((available) => {
        if (!available) return false;
        return safeStorage
          .encryptStringAsync(PROBE_PLAINTEXT)
          .then((encrypted) => safeStorage.decryptStringAsync(encrypted))
          .then(({ result }) => result === PROBE_PLAINTEXT);
      })
      .catch(() => false);
  return () => (cached ??= probe());
}

type JsonStore = Record<string, string>;

const jsonStoreSchema = z.record(z.string(), z.string());

export interface SecureStorageModelDeps {
  readonly safeStorage: ElectronSafeStorageLike;
  /** Defaults to a probe over `safeStorage`; pass the app's probe so capability and model agree. */
  readonly isAvailable?: () => Promise<boolean>;
  readonly storePath: string;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, data: string) => Promise<void>;
}

export function createSecureStorageModel(deps: SecureStorageModelDeps) {
  const isAvailable = deps.isAvailable ?? createSecureStorageProbe(deps.safeStorage);

  async function readStore(): Promise<JsonStore> {
    try {
      const raw = await deps.readFile(deps.storePath);
      const parsed = jsonStoreSchema.safeParse(JSON.parse(raw) as unknown);
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  }

  async function writeStore(store: JsonStore): Promise<void> {
    await deps.writeFile(deps.storePath, JSON.stringify(store));
  }

  /** Rewrites `key` with fresh ciphertext; a failure leaves the old entry to be read again. */
  async function reencrypt(key: string, plaintext: string): Promise<void> {
    // Best effort: the store rotated its key but the read already succeeded, so a later write
    // (or the next read) can rotate the entry again.
    const encrypted = await deps.safeStorage.encryptStringAsync(plaintext).catch(() => null);
    if (encrypted === null) return;
    await readStore()
      .then((store) => {
        store[key] = encrypted.toString('base64');
        return writeStore(store);
      })
      .catch(() => undefined);
  }

  return {
    async get(key: string): Promise<AppResult<string | undefined>> {
      if (!(await isAvailable())) {
        return err(
          platformSecureStorageUnavailable('Secure storage is unavailable on this system.'),
        );
      }
      if (!isValidSecureStorageKey(key)) {
        return err(platformInvalidUrl('Secure storage key is invalid.'));
      }
      const store = await readStore();
      const encB64 = store[key];
      if (encB64 === undefined) {
        return ok(undefined);
      }
      try {
        const { result, shouldReEncrypt } = await deps.safeStorage.decryptStringAsync(
          Buffer.from(encB64, 'base64'),
        );
        if (shouldReEncrypt === true) await reencrypt(key, result);
        return ok(result);
      } catch {
        return err(platformIoFailed('Could not read secure storage entry.'));
      }
    },

    async set(key: string, value: string): Promise<AppResult<void>> {
      if (!(await isAvailable())) {
        return err(
          platformSecureStorageUnavailable('Secure storage is unavailable on this system.'),
        );
      }
      if (!isValidSecureStorageKey(key)) {
        return err(platformInvalidUrl('Secure storage key is invalid.'));
      }
      try {
        const store = await readStore();
        const enc = await deps.safeStorage.encryptStringAsync(value);
        store[key] = enc.toString('base64');
        await writeStore(store);
        return ok(undefined);
      } catch {
        return err(platformIoFailed('Could not write secure storage entry.'));
      }
    },

    async delete(key: string): Promise<AppResult<void>> {
      if (!(await isAvailable())) {
        return err(
          platformSecureStorageUnavailable('Secure storage is unavailable on this system.'),
        );
      }
      if (!isValidSecureStorageKey(key)) {
        return err(platformInvalidUrl('Secure storage key is invalid.'));
      }
      const store = await readStore();
      delete store[key];
      await writeStore(store);
      return ok(undefined);
    },
  };
}
