import { describe, expect, it } from 'vitest';
import { createTransferSecret, formatTransferCode, readTransferCode } from './transfer-code.js';

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

describe('transfer code format', () => {
  it('round-trips a slot UUID and 128-bit secret, ignoring whitespace', () => {
    const slotId = '12345678-9abc-4def-8123-456789abcdef';
    const secret = createTransferSecret();
    const code = formatTransferCode(slotId, secret);
    expect(code).toMatch(/^mv1-[A-Za-z0-9_-]{47}$/);

    const parsed = readTransferCode(`  ${code.slice(0, 12)}\n${code.slice(12)}  `);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.slotId).toBe(slotId);
    expect(Array.from(parsed.secret)).toEqual(Array.from(secret));
  });

  it('catches every single-character edit across interior positions and trailing padding bits', () => {
    const slotId = '12345678-9abc-4def-8123-456789abcdef';
    const secret = new Uint8Array([
      0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32,
      0x10,
    ]);
    const code = formatTransferCode(slotId, secret);
    const body = code.slice(4);

    // Every interior character mutation must fail check (or version on byte 0).
    for (let pos = 0; pos < body.length - 1; pos += 1) {
      const original = body.charAt(pos);
      const nextIndex = (BASE64URL_ALPHABET.indexOf(original) + 1) % BASE64URL_ALPHABET.length;
      const mutated = `mv1-${body.slice(0, pos)}${BASE64URL_ALPHABET.charAt(nextIndex)}${body.slice(pos + 1)}`;
      const parsed = readTransferCode(mutated);
      expect(parsed.ok).toBe(false);
    }

    // Every single one of the 63 non-original substitutions on the final (47th) character,
    // including the 3 substitutions that only flip the 2 trailing padding bits, must fail check.
    const lastOriginal = body.at(-1)!;
    const prefix = code.slice(0, -1);
    for (const candidate of BASE64URL_ALPHABET) {
      if (candidate === lastOriginal) continue;
      expect(readTransferCode(`${prefix}${candidate}`)).toEqual({ ok: false, reason: 'check' });
    }
  });

  it('reports newer version prefixes as version mismatch', () => {
    const code = formatTransferCode(crypto.randomUUID(), createTransferSecret());
    expect(readTransferCode(code.replace('mv1-', 'mv2-'))).toEqual({
      ok: false,
      reason: 'version',
    });
  });

  it('rejects malformed input without throwing', () => {
    expect(readTransferCode('')).toEqual({ ok: false, reason: 'format' });
    expect(readTransferCode('not-a-transfer-code')).toEqual({ ok: false, reason: 'format' });
    expect(readTransferCode('mv1-short')).toEqual({ ok: false, reason: 'format' });
  });

  it('guards against wrong secret length or malformed UUID on format', () => {
    expect(() => formatTransferCode(crypto.randomUUID(), new Uint8Array(8))).toThrow(RangeError);
    expect(() => formatTransferCode('not-a-uuid', createTransferSecret())).toThrow(RangeError);
  });
});
