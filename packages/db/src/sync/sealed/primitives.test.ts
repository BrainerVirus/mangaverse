import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, encodeFields, hkdf, hmac, sha256 } from './primitives.js';

const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const toHex = (bytes: Uint8Array | undefined) =>
  bytes === undefined ? undefined : Buffer.from(bytes).toString('hex');
const utf8 = (text: string) => new TextEncoder().encode(text);

describe('published vectors', () => {
  it('SHA-256: FIPS 180-4, "abc"', async () => {
    expect(toHex(await sha256(utf8('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('HMAC-SHA-256: RFC 4231, case 2', async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      utf8('Jefe'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    expect(toHex(await hmac(key, utf8('what do ya want for nothing?')))).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });

  it('HKDF-SHA-256: RFC 5869, case 3 (no salt, no info), first 32 bytes', async () => {
    expect(toHex(await hkdf(new Uint8Array(22).fill(0x0b), ''))).toBe(
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d',
    );
  });

  it('AES-256-GCM: McGrew and Viega, case 16', async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      hex('feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308'),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );
    const nonce = hex('cafebabefacedbaddecaf888');
    const context = hex('feedfacedeadbeeffeedfacedeadbeefabaddad2');
    const plaintext = hex(
      'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a72' +
        '1c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39',
    );
    const sealed = hex(
      '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa' +
        '8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662' +
        '76fc6ece0f4e1768cddf8853bb2d551b',
    );
    expect(toHex(await encrypt(key, nonce, context, plaintext))).toBe(toHex(sealed));
    expect(toHex(await decrypt(key, nonce, context, sealed))).toBe(toHex(plaintext));
    expect(await decrypt(key, nonce, hex('00'), sealed)).toBeUndefined();
  });
});

describe('encodeFields', () => {
  it('puts each length in front, in bytes, so no two lists look alike', () => {
    expect(toHex(encodeFields('ab', '', 'é'))).toBe('0000000261620000000000000002c3a9');
    expect(encodeFields('ab', 'c')).not.toEqual(encodeFields('a', 'bc'));
    expect(encodeFields('a')).not.toEqual(encodeFields('a', ''));
  });
});
