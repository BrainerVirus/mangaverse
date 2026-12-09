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
interface ElectronSafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ readonly result: string }>;
}

type JsonStore = Record<string, string>;

const jsonStoreSchema = z.record(z.string(), z.string());

export interface SecureStorageModelDeps {
  readonly safeStorage: ElectronSafeStorageLike;
  readonly storePath: string;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, data: string) => Promise<void>;
}

export function createSecureStorageModel(deps: SecureStorageModelDeps) {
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

  return {
    async get(key: string): Promise<AppResult<string | undefined>> {
      if (!(await deps.safeStorage.isAsyncEncryptionAvailable())) {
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
        const { result } = await deps.safeStorage.decryptStringAsync(Buffer.from(encB64, 'base64'));
        return ok(result);
      } catch {
        return err(platformIoFailed('Could not read secure storage entry.'));
      }
    },

    async set(key: string, value: string): Promise<AppResult<void>> {
      if (!(await deps.safeStorage.isAsyncEncryptionAvailable())) {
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
      if (!(await deps.safeStorage.isAsyncEncryptionAvailable())) {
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
