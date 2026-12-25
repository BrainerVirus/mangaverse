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
const CLOSED = { ok: false, reason: 'not-authentic' };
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
    expect(await openKeySlot(SLOT, SECRET, first)).toEqual({ ok: true, accountKey: AK });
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
    ).toEqual(CLOSED);
  });

  it.each<[string, Partial<KeySlotAddress>]>([
    ['account', { accountId: '22222222-2222-4222-8222-222222222222' }],
    ['slot', { slotId: '44444444-4444-4444-8444-444444444444' }],
    ['kind', { kind: 'transfer' }],
    ['key number', { keyNo: 2 }],
  ])('stays closed when moved to another %s', async (_what, change) => {
    const sealed = await sealKeySlot(SLOT, SECRET, AK);
    expect(await openKeySlot({ ...SLOT, ...change }, SECRET, sealed)).toEqual(CLOSED);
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
    expect(opened).toEqual(opened.map(() => CLOSED));
  });

  it('says when a newer version of the app made it, so a right code is not called wrong', async () => {
    const newer = await sealKeySlot(SLOT, SECRET, AK);
    newer[0] = 2;
    expect(await openKeySlot(SLOT, SECRET, newer)).toEqual({
      ok: false,
      reason: 'unknown-version',
    });
  });

  // Made with Node's own crypto. If these stop opening, so do the slots people already have.
  it.each<[KeySlotAddress['kind'], string]>([
    [
      'recovery',
      '0107070707070707070707070755d0b76d06dd177ca6e2c6d9cd47d943009e0f' +
        '73dd86ae9db73961a8a002528361695207f5fa0715f412757b3ed3d2bb',
    ],
    [
      'transfer',
      '01070707070707070707070707e919babfa63965280c6e04465ebd07eff93988' +
        'ded628d8b2e504c82118af2580294753820673006f8d362cd7689e764a',
    ],
  ])('still opens the %s slot of format 1', async (kind, wrapped) => {
    const slot = new Uint8Array(Buffer.from(wrapped, 'hex'));
    expect(await openKeySlot({ ...SLOT, kind }, SECRET, slot)).toEqual({
      ok: true,
      accountKey: AK,
    });
  });

  it('refuses a secret short enough to guess', async () => {
    await expect(sealKeySlot(SLOT, SECRET.slice(1), AK)).rejects.toThrow(RangeError);
  });
});
