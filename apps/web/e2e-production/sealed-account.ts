import type { Page } from '@playwright/test';
import {
  createAccountKey,
  deriveAccountKeys,
} from '../../../packages/db/src/sync/sealed/account-key.js';
import {
  openRow,
  sealRow,
  type RowContent,
  type SealingAccount,
} from '../../../packages/db/src/sync/sealed/sealed-row.js';

interface WireRow {
  readonly tag: string;
  readonly hlc: string;
  readonly device_id: string;
  readonly deleted: boolean;
  readonly body: string;
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));

/** Another device of an encrypted account: it holds the key and speaks the server's format. */
export async function otherDevice(accountId: string) {
  const accountKey = createAccountKey();
  const keys = await deriveAccountKeys(accountKey);
  const account: SealingAccount = { accountId, keyNo: 1, keys };
  return {
    accountKey,
    async seal(deviceId: string, content: RowContent): Promise<WireRow> {
      const hlc = `${String(Date.now()).padStart(16, '0')}-000000`;
      const sealed = await sealRow(account, { hlc, deviceId }, content);
      if (!sealed.ok) throw new Error(sealed.reason);
      const { row } = sealed;
      return {
        tag: base64(row.tag),
        hlc,
        device_id: deviceId,
        deleted: row.deleted,
        body: base64(row.body),
      };
    },
    async open(row: WireRow): Promise<RowContent> {
      const { hlc, deleted, device_id: deviceId } = row;
      const stored = { tag: bytes(row.tag), body: bytes(row.body), hlc, deleted, deviceId };
      const opened = await openRow(account, { ...stored, keyNo: 1 });
      if (!opened.ok) throw new Error(opened.reason);
      return opened.content;
    },
  };
}

/** Puts the key where the app keeps it, as typing the recovery code will (#764, E4). */
export async function holdAccountKey(page: Page, accountId: string, accountKey: Uint8Array) {
  await page.evaluate(
    async ({ id, secret }) => {
      const text = new TextEncoder();
      const base = await crypto.subtle.importKey('raw', new Uint8Array(secret), 'HKDF', false, [
        'deriveBits',
      ]);
      const derive = (label: string) =>
        crypto.subtle.deriveBits(
          {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: new Uint8Array(0),
            info: text.encode(`mangaverse/v1/${label}`),
          },
          base,
          256,
        );
      const records = await crypto.subtle.importKey(
        'raw',
        await derive('records'),
        'AES-GCM',
        false,
        ['encrypt', 'decrypt'],
      );
      const hmac = { name: 'HMAC', hash: 'SHA-256' };
      const tags = await crypto.subtle.importKey('raw', await derive('tags'), hmac, false, [
        'sign',
      ]);
      const keys = { records, tags, writeProof: new Uint8Array(await derive('write')) };
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mv-account-keys', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('keys');
        open.onerror = () => reject(new Error('key storage'));
        open.onsuccess = () => {
          const transaction = open.result.transaction('keys', 'readwrite');
          transaction.objectStore('keys').put({ keyNo: 1, keys }, id);
          transaction.oncomplete = () => resolve();
          open.result.close();
        };
      });
    },
    { id: accountId, secret: [...accountKey] },
  );
}
