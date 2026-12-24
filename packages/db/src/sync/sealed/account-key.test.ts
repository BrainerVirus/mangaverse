import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, createHmac, hkdfSync } from 'node:crypto';
import {
  createAccountKey,
  deriveAccountKeys,
  hashWriteProof,
  openKeySlot,
  sealKeySlot,
  type KeySlotAddress,
} from './account-key.js';

const AK = Uint8Array.from({ length: 32 }, (_, index) => index);
const SECRET = Uint8Array.from({ length: 16 }, (_, index) => 0xa0 + index);
const SLOT: KeySlotAddress = {
  accountId: '11111111-1111-4111-8111-111111111111',
  slotId: '33333333-3333-4333-8333-333333333333',
  kind: 'recovery',
  keyNo: 1,
};
const toHex = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString('hex');
const nodeHkdf = (label: string) =>
  Buffer.from(hkdfSync('sha256', AK, new Uint8Array(0), label, 32));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('account key', () => {
  it('is 32 fresh random bytes', () => {
    const first = createAccountKey();
    expect(first).toHaveLength(32);
    expect(createAccountKey()).not.toEqual(first);
  });

  it('gives the tag key and the write proof another implementation gives', async () => {
    const keys = await deriveAccountKeys(AK);
    const tag = await crypto.subtle.sign('HMAC', keys.tags, new TextEncoder().encode('x'));
    expect(toHex(tag)).toBe(
      createHmac('sha256', nodeHkdf('mangaverse/v1/tags')).update('x').digest('hex'),
    );
    expect(toHex(keys.writeProof)).toBe(nodeHkdf('mangaverse/v1/write').toString('hex'));
    expect(toHex(await hashWriteProof(keys.writeProof))).toBe(
      createHash('sha256').update(nodeHkdf('mangaverse/v1/write')).digest('hex'),
    );
  });

  it('keeps the working keys out of reach of scripts, and each to its own use', async () => {
    const { records, tags } = await deriveAccountKeys(AK);
    expect([records.extractable, tags.extractable]).toEqual([false, false]);
    expect([...records.usages].sort()).toEqual(['decrypt', 'encrypt']);
    expect(tags.usages).toEqual(['sign']);
    await expect(crypto.subtle.exportKey('raw', records)).rejects.toThrow('not extractable');
  });

  it('refuses a key of the wrong length', async () => {
    await expect(deriveAccountKeys(AK.slice(1))).rejects.toThrow(RangeError);
  });

  it('gives the same keys at any web address, so moving the site loses nothing', async () => {
    const proofAt = async (address: string) => {
      vi.stubGlobal('location', new URL(address));
      vi.stubGlobal('origin', address);
      return toHex((await deriveAccountKeys(AK)).writeProof);
    };
    expect(await proofAt('https://old.example')).toBe(await proofAt('https://new.example'));
  });
});

describe('key slot', () => {
  it('opens with the secret that sealed it, and never looks the same twice', async () => {
    const first = await sealKeySlot(SLOT, SECRET, AK);
    expect(await openKeySlot(SLOT, SECRET, first)).toEqual(AK);
    expect(await sealKeySlot(SLOT, SECRET, AK)).not.toEqual(first);
    expect(toHex(first)).not.toContain(toHex(AK));
  });

  it('stays closed for another secret', async () => {
    const sealed = await sealKeySlot(SLOT, SECRET, AK);
    expect(
      await openKeySlot(
        SLOT,
        SECRET.map((byte) => byte ^ 1),
        sealed,
      ),
    ).toBeUndefined();
  });

  it.each<[string, Partial<KeySlotAddress>]>([
    ['account', { accountId: '22222222-2222-4222-8222-222222222222' }],
    ['slot', { slotId: '44444444-4444-4444-8444-444444444444' }],
    ['kind', { kind: 'transfer' }],
    ['key number', { keyNo: 2 }],
  ])('stays closed when moved to another %s', async (_what, change) => {
    const sealed = await sealKeySlot(SLOT, SECRET, AK);
    expect(await openKeySlot({ ...SLOT, ...change }, SECRET, sealed)).toBeUndefined();
  });

  it('stays closed when any byte is changed or missing', async () => {
    const sealed = await sealKeySlot(SLOT, SECRET, AK);
    const altered = Array.from(sealed, (_, index) =>
      sealed.map((byte, at) => (at === index ? byte ^ 1 : byte)),
    );
    const opened = await Promise.all(
      [...altered, sealed.slice(0, -1), new Uint8Array(0)].map((bytes) =>
        openKeySlot(SLOT, SECRET, bytes),
      ),
    );
    expect(opened.filter((key) => key !== undefined)).toEqual([]);
  });

  it('refuses a secret short enough to guess', async () => {
    await expect(sealKeySlot(SLOT, SECRET.slice(1), AK)).rejects.toThrow(RangeError);
  });
});
