import { createHash } from 'node:crypto';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { createSecureStorageProbe, type ElectronSafeStorageLike } from './secure-storage.js';

const command = z.object({
  type: z.literal('auth-vault'),
  request: z.string(),
  project: z.string(),
  subject: z.string(),
  slot: z.string(),
  action: z.enum(['save', 'read', 'clear']),
  value: z.string().optional(),
});

/** Dedicated files, not the renderer-addressable secure storage map. Serialize
 * across utility restarts, including read-triggered key rotation. */
export function createAuthVault(
  directory: string,
  storage: ElectronSafeStorageLike & { getSelectedStorageBackend(): string },
  platform = process.platform,
) {
  const available = createSecureStorageProbe(storage);
  let tail = Promise.resolve();
  async function execute(input: z.infer<typeof command>) {
    const { project, subject, slot, action, value } = input;
    const key = createHash('sha256')
      .update(JSON.stringify(['mangaverse', project, directory, subject, slot]))
      .digest('hex');
    const path = join(directory, `auth-${key}.sealed`);
    if (action === 'clear') {
      await rm(path, { force: true });
      return 'cleared';
    }
    if (
      !(await available()) ||
      (platform === 'linux' &&
        !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
          storage.getSelectedStorageBackend(),
        ))
    )
      return null;
    const seal = async (secret: string) => {
      const encrypted = await storage.encryptStringAsync(`${key}:${secret}`);
      await writeFile(`${path}.next`, encrypted, { mode: 0o600, flush: true });
      await rename(`${path}.next`, path);
    };
    if (action === 'save') {
      if (!value) return null;
      await seal(value);
    }
    const { result, shouldReEncrypt } = await storage.decryptStringAsync(await readFile(path));
    if (!result.startsWith(`${key}:`)) return null;
    const secret = result.slice(key.length + 1);
    if (shouldReEncrypt) await seal(secret);
    return action === 'save' ? (secret === value ? 'saved' : null) : secret;
  }
  return (message: unknown, reply: (result: unknown) => void) => {
    const parsed = command.safeParse(message);
    if (!parsed.success) return;
    tail = tail
      .then(async () => {
        const value = await execute(parsed.data).catch(() => null);
        reply({ type: 'auth-result', request: parsed.data.request, value });
      })
      .catch(() => undefined);
  };
}
