import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  createSecureStorageModel,
  createSecureStorageProbe,
  type ElectronSafeStorageLike,
} from './secure-storage.js';

/** A key store that encodes `enc:<counter>:<plaintext>`, so a rewrite changes the bytes. */
function fakeSafeStorage(
  overrides: Partial<ElectronSafeStorageLike> = {},
): ElectronSafeStorageLike & { encrypts: () => number } {
  let counter = 0;
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(`enc:${(counter += 1)}:${value}`),
    decryptStringAsync: async (buf: Buffer) => ({
      result: buf.toString('utf8').replace(/^enc:(?:\d+:)?/, ''),
    }),
    encrypts: () => counter,
    ...overrides,
  };
}

/** The error a restricted keychain gives while availability still claims to be true. */
function keychainFailure(): Error {
  return Object.assign(new Error('Keychain lookup failed: errSecItemNotFound (-25320)'), {
    code: 'ERR_OSSL_MACOS_KEYCHAIN_ITEM_NOT_FOUND',
  });
}

/** A keychain-restricted store: availability is optimistic, the first real use fails. */
function restrictedSafeStorage(
  onAvailability: () => void = () => {},
): ElectronSafeStorageLike & { encrypts: () => number } {
  return fakeSafeStorage({
    isAsyncEncryptionAvailable: async () => {
      onAvailability();
      return true;
    },
    encryptStringAsync: async () => {
      throw keychainFailure();
    },
    decryptStringAsync: async () => {
      throw keychainFailure();
    },
  });
}

function memoryStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    storePath: join(tmpdir(), `mv-secure-${Date.now()}-${Math.random()}.json`),
    readFile: async (p: string) => {
      const value = map.get(p);
      if (value === undefined) throw new Error('missing');
      return value;
    },
    writeFile: async (p: string, data: string) => {
      map.set(p, data);
    },
    entries: (p: string): Record<string, string> => JSON.parse(map.get(p) ?? '{}'),
  };
}

function errorCode(result: { ok: boolean; error?: { code?: string } }): string | undefined {
  return result.ok ? undefined : result.error?.code;
}

describe('createSecureStorageProbe', () => {
  it('is false when the keychain is restricted even though availability says true', async () => {
    await expect(createSecureStorageProbe(restrictedSafeStorage())()).resolves.toBe(false);
  });

  it('is true after a real encrypt/decrypt roundtrip and caches the answer', async () => {
    const safeStorage = fakeSafeStorage();
    const isAvailable = createSecureStorageProbe(safeStorage);
    await expect(isAvailable()).resolves.toBe(true);
    const encrypts = safeStorage.encrypts();
    await expect(isAvailable()).resolves.toBe(true);
    expect(safeStorage.encrypts()).toBe(encrypts);
  });
});

describe('createSecureStorageModel', () => {
  it('stores and retrieves encrypted values with fake safeStorage', async () => {
    const store = memoryStore();
    const model = createSecureStorageModel({
      safeStorage: fakeSafeStorage(),
      storePath: store.storePath,
      readFile: store.readFile,
      writeFile: store.writeFile,
    });

    const setR = await model.set('token.auth', 'secret-value');
    expect(setR.ok).toBe(true);
    const getR = await model.get('token.auth');
    expect(getR.ok && getR.value).toBe('secret-value');
  });

  it('deletes existing values', async () => {
    const store = memoryStore();
    const model = createSecureStorageModel({
      safeStorage: fakeSafeStorage(),
      storePath: store.storePath,
      readFile: store.readFile,
      writeFile: store.writeFile,
    });
    await model.set('k', 'v');
    await model.delete('k');
    const getR = await model.get('k');
    expect(getR.ok && getR.value).toBeUndefined();
  });

  it.each(['[]', 'null', '{"legacy":1}', 'not json'])(
    'falls back to an empty store for corrupt content %j',
    async (raw) => {
      const model = createSecureStorageModel({
        safeStorage: fakeSafeStorage(),
        storePath: '/tmp/x',
        readFile: async () => raw,
        writeFile: async () => {},
      });

      const result = await model.get('token.auth');
      expect(result.ok && result.value).toBeUndefined();
    },
  );

  it('rejects invalid keys', async () => {
    const model = createSecureStorageModel({
      safeStorage: fakeSafeStorage(),
      storePath: '/tmp/x',
      readFile: async () => '{}',
      writeFile: async () => {},
    });
    const r = await model.get('bad key');
    expect(r.ok).toBe(false);
  });

  it('returns unsupported when encryption is unavailable', async () => {
    const safeStorage = fakeSafeStorage({ isAsyncEncryptionAvailable: async () => false });
    const model = createSecureStorageModel({
      safeStorage,
      storePath: '/tmp/x',
      readFile: async () => '{}',
      writeFile: async () => {},
    });
    const r = await model.set('k', 'v');
    expect(errorCode(r)).toBe('platform.secure-storage-unavailable');
  });

  it('reports a restricted keychain as unavailable, not io-failed, and probes once', async () => {
    let probes = 0;
    const safeStorage = restrictedSafeStorage(() => {
      probes += 1;
    });
    const store = memoryStore();
    const model = createSecureStorageModel({
      safeStorage,
      storePath: store.storePath,
      readFile: store.readFile,
      writeFile: store.writeFile,
    });

    for (const call of [() => model.get('k'), () => model.set('k', 'v'), () => model.delete('k')]) {
      const r = await call();
      expect(errorCode(r)).toBe('platform.secure-storage-unavailable');
    }
    expect(errorCode(await model.get('k'))).not.toBe('platform.io-failed');
    expect(probes).toBe(1);
  });

  it('keeps a later encrypt failure io-failed once the probe succeeded', async () => {
    const safeStorage = fakeSafeStorage({
      encryptStringAsync: async (value: string) => {
        if (value === 'secret-value') throw new Error('SECRET_PAYLOAD');
        return Buffer.from(`enc:${value}`);
      },
    });
    const model = createSecureStorageModel({
      safeStorage,
      storePath: '/tmp/x',
      readFile: async () => '{}',
      writeFile: async () => {},
    });
    const r = await model.set('k', 'secret-value');
    expect(errorCode(r)).toBe('platform.io-failed');
    expect(JSON.stringify(r.ok ? undefined : r.error)).not.toContain('SECRET');
  });

  it('rewrites the entry when the key store asks for re-encryption', async () => {
    const store = memoryStore();
    const safeStorage = fakeSafeStorage({
      decryptStringAsync: async (buf: Buffer) => ({
        result: buf.toString('utf8').replace(/^enc:(?:\d+:)?/, ''),
        shouldReEncrypt: true,
      }),
    });
    const model = createSecureStorageModel({
      safeStorage,
      storePath: store.storePath,
      readFile: store.readFile,
      writeFile: store.writeFile,
    });

    await model.set('k', 'v');
    const before = store.entries(store.storePath).k;
    const r = await model.get('k');
    expect(r.ok && r.value).toBe('v');
    expect(store.entries(store.storePath).k).not.toBe(before);
  });

  it('still returns the plaintext when re-encryption fails', async () => {
    const safeStorage = fakeSafeStorage({
      encryptStringAsync: async (value: string) => {
        if (value === 'v') throw new Error('rotation failed');
        return Buffer.from(`enc:${value}`);
      },
      decryptStringAsync: async (buf: Buffer) => ({
        result: buf.toString('utf8').replace(/^enc:(?:\d+:)?/, ''),
        shouldReEncrypt: true,
      }),
    });
    let writes = 0;
    const model = createSecureStorageModel({
      safeStorage,
      storePath: '/tmp/x',
      readFile: async () => JSON.stringify({ k: Buffer.from('enc:1:v').toString('base64') }),
      writeFile: async () => {
        writes += 1;
      },
    });

    const r = await model.get('k');
    expect(r.ok && r.value).toBe('v');
    expect(writes).toBe(0);
  });
});
