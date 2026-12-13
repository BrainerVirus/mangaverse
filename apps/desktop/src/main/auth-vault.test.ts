import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { createAuthVault } from './auth-vault.js';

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
  await send('clear');
  expect(await readdir(directory)).toEqual([]);
});
