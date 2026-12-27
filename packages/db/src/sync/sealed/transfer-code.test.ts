import { describe, expect, it } from 'vitest';
import { createTransferSecret, formatTransferCode, readTransferCode } from './transfer-code.js';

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

  it('catches a single-character edit via CRC-16', () => {
    const slotId = crypto.randomUUID();
    const code = formatTransferCode(slotId, createTransferSecret());
    const last = code.at(-1) === 'A' ? 'B' : 'A';
    const tampered = `${code.slice(0, -1)}${last}`;
    expect(readTransferCode(tampered)).toEqual({ ok: false, reason: 'check' });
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
