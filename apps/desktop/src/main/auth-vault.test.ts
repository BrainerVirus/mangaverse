import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { createAuthVault } from './auth-vault.js';
import { createDesktopAuthStore } from './desktop-auth-store.js';

it('separates accounts, survives a restart and refuses weak or locked storage', async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'mv-auth-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  let backend = 'kwallet';
  let locked = false;
  const storage = {
    getSelectedStorageBackend: () => backend,
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => {
      if (locked) throw new Error('locked');
      return Buffer.from(text).reverse();
    },
    decryptStringAsync: async (data: Buffer) => ({ result: data.reverse().toString() }),
  };
  const send = (action: string, subject = 'alice', value?: string) =>
    new Promise<unknown>((resolve) => {
      createAuthVault(
        directory,
        storage,
        'linux',
      )(
        { type: 'auth-vault', request: 'a', project: 'test', subject, slot: 'one', action, value },
        resolve,
      );
    });
  backend = 'basic_text';
  expect(await send('save', 'alice', 'secret')).toMatchObject({ value: null });
  backend = 'kwallet';
  locked = true;
  expect(await send('save', 'alice', 'secret')).toMatchObject({ value: null });
  expect(await readdir(directory)).toEqual([]);
  locked = false;
  expect(await send('save', 'alice', 'secret')).toMatchObject({ value: 'saved' });
  expect(await send('read', 'bob')).toMatchObject({ value: null });
  expect(await send('read')).toMatchObject({ value: 'secret' });
  await send('save', 'alice', 'rotated');
  expect(await send('read')).toMatchObject({ value: 'rotated' });
  for (const name of await readdir(directory))
    expect(await readFile(join(directory, name), 'utf8')).not.toContain('rotated');
  locked = true;
  expect(await send('clear')).toMatchObject({ value: 'cleared' });
  expect(await readdir(directory)).toEqual([]);
});

it('reports null when clear cannot remove the sealed file', async ({ onTestFinished }) => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'mv-auth-fail-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const storage = {
    getSelectedStorageBackend: () => 'kwallet',
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => Buffer.from(text).reverse(),
    decryptStringAsync: async (data: Buffer) => ({ result: data.reverse().toString() }),
  };
  const vault = createAuthVault(directory, storage, 'linux');
  const send = (action: string, value?: string) =>
    new Promise<unknown>((resolve) => {
      vault(
        {
          type: 'auth-vault',
          request: 'a',
          project: 'test',
          subject: 'alice',
          slot: 'one',
          action,
          value,
        },
        resolve,
      );
    });
  expect(await send('save', 'secret')).toMatchObject({ value: 'saved' });
  const [sealedName] = await readdir(directory);
  expect(sealedName).toBeDefined();
  const sealedPath = join(directory, sealedName!);
  await rm(sealedPath);
  await mkdir(sealedPath);
  await writeFile(join(sealedPath, 'blocker'), 'x');

  expect(await send('clear')).toMatchObject({ value: null });
});

it('desktop auth store clears when the vault reports cleared and throws otherwise', async ({
  onTestFinished,
}) => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'mv-auth-store-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const storage = {
    getSelectedStorageBackend: () => 'kwallet',
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => Buffer.from(text).reverse(),
    decryptStringAsync: async (data: Buffer) => ({ result: data.reverse().toString() }),
  };
  const handle = createAuthVault(directory, storage, 'linux');
  const syncService = { url: 'https://sync.example', anonKey: 'anon' };
  const store = createDesktopAuthStore(
    syncService,
    (action, subject, slot, value) =>
      new Promise<string | null>((resolve) => {
        handle(
          {
            type: 'auth-vault',
            request: 'r',
            project: syncService.url,
            subject,
            slot,
            action,
            value,
          },
          (reply) => resolve((reply as { value: string | null }).value),
        );
      }),
  );

  expect(await store.save('alice', 'sess-1', 'refresh-token')).toBe(true);
  await expect(store.clear('alice', 'sess-1')).resolves.toBeUndefined();
  expect(await store.read('alice', 'sess-1')).toBeNull();

  // Block clearing a sealed file with a non-empty directory so rm fails.
  expect(await store.save('alice', 'sess-2', 'refresh-token')).toBe(true);
  const [sealedName] = await readdir(directory);
  const sealedPath = join(directory, sealedName!);
  await rm(sealedPath);
  await mkdir(sealedPath);
  await writeFile(join(sealedPath, 'blocker'), 'x');

  await expect(store.clear('alice', 'sess-2')).rejects.toThrow('Could not clear the saved secret.');

  // Same contract for the account-key slot used by forgetKey.
  const failingKeyStore = createDesktopAuthStore(syncService, async () => null);
  await expect(failingKeyStore.keys!.clear('alice')).rejects.toThrow(
    'Could not clear the saved secret.',
  );
  const succeedingKeyStore = createDesktopAuthStore(syncService, async () => 'cleared');
  await expect(succeedingKeyStore.keys!.clear('alice')).resolves.toBeUndefined();
});
